//! System monitor: CPU, memory, GPU and network, sampled every second the way
//! Task Manager does (performance counters + `GlobalMemoryStatusEx`), with a
//! minute of history for the panel's charts. When the CPU or the memory stays
//! maxed out, an alert names the app behind it.
//!
//! Samples are always taken (the alerts need them) but only published while
//! the panel is open or the side bubble is on, so the island doesn't redraw
//! every second for nothing.

mod pdh;

use std::collections::{HashMap, VecDeque};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde::Serialize;
use serde_json::Value;
use tauri::{AppHandle, Manager};
use windows::Win32::System::SystemInformation::{
    GetLogicalProcessorInformation, GlobalMemoryStatusEx, MEMORYSTATUSEX, RelationProcessorCore,
    SYSTEM_LOGICAL_PROCESSOR_INFORMATION,
};

use self::pdh::{Counter, Query};
use super::activities::{self, Activity, ORANGE, RED};
use super::{Provider, process};
use crate::hub::Hub;
use crate::i18n;
use crate::settings::Settings;

pub const ID: &str = "monitor";
const ENABLED_KEY: &str = "module.monitor.enabled";
const ALERTS_KEY: &str = "monitor.alerts";
const BUBBLE_KEY: &str = "monitor.showBubble";
const HISTORY: usize = 60;
/// How long a maxed-out CPU or memory lasts before the alert.
const SUSTAINED: Duration = Duration::from_secs(30);
const CPU_HIGH: f64 = 90.0;
const MEMORY_HIGH: f64 = 90.0;
/// At most one alert of each kind this often.
const COOLDOWN: Duration = Duration::from_secs(15 * 60);
const GIB: f64 = 1024.0 * 1024.0 * 1024.0;
/// Adapters that only carry traffic the physical ones already count.
const VIRTUAL_ADAPTERS: &[&str] = &[
    "virtual",
    "vethernet",
    "loopback",
    "isatap",
    "teredo",
    "pseudo",
    "miniport",
    "tap-",
    "wireguard",
    "vpn",
    "bluetooth",
    "kernel debug",
    "wi-fi direct",
    "wfp",
    "qos",
    "filter",
    "npcap",
    "tailscale",
    "zerotier",
    "wsl",
    "docker",
    "vmware",
    "virtualbox",
    "hyper-v",
    "ras async",
];
/// Refresh wildcard PDH queries periodically so newly started GPU processes
/// and hot-plugged network adapters are always discovered.
const REFRESH_EVERY: u32 = 30;
/// Not an app you could close.
const NOT_APPS: &[&str] = &["_total", "idle", "memory compression"];

#[derive(Debug, Clone, Default)]
struct Sample {
    /// Percent.
    cpu: Option<f32>,
    cpu_freq_ghz: Option<f32>,
    gpu: Option<f32>,
    gpu_engine: Option<String>,
    gpu_vram_used: Option<u64>,
    /// Bytes used, total.
    memory: Option<(u64, u64)>,
    /// Bytes per second.
    down: Option<f64>,
    up: Option<f64>,
    disk_read: Option<f64>,
    disk_write: Option<f64>,
    disk_active: Option<f32>,
    processes: Option<u32>,
    uptime_secs: Option<u64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Default)]
#[serde(rename_all = "camelCase")]
struct History {
    cpu: Vec<f32>,
    memory: Vec<f32>,
    gpu: Vec<f32>,
    down: Vec<f64>,
    up: Vec<f64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Default)]
#[serde(rename_all = "camelCase")]
struct MonitorState {
    cpu: Option<f32>,
    cpu_freq_ghz: Option<f32>,
    gpu: Option<f32>,
    gpu_engine: Option<String>,
    gpu_vram_used: Option<u64>,
    memory_used: Option<u64>,
    memory_total: Option<u64>,
    memory_available: Option<u64>,
    down: Option<f64>,
    up: Option<f64>,
    disk_read: Option<f64>,
    disk_write: Option<f64>,
    disk_active: Option<f32>,
    processes: Option<u32>,
    uptime_secs: Option<u64>,
    /// Oldest first, one value per second.
    history: History,
    cores: usize,
    physical_cores: Option<usize>,
}

struct Sampler {
    query: Query,
    cpu: Option<Counter>,
    cpu_base_mhz: Option<Counter>,
    cpu_perf_pct: Option<Counter>,
    gpu: Option<Counter>,
    gpu_vram: Option<Counter>,
    down: Option<Counter>,
    up: Option<Counter>,
    disk_read: Option<Counter>,
    disk_write: Option<Counter>,
    disk_idle: Option<Counter>,
    disk_active: Option<Counter>,
    processes: Option<Counter>,
    uptime: Option<Counter>,
}

impl Sampler {
    fn open() -> Option<Self> {
        let query = Query::open()?;
        // "Utility" is what Task Manager shows; older systems only have "Time".
        let cpu = query
            .add(r"\Processor Information(_Total)\% Processor Utility")
            .or_else(|| query.add(r"\Processor(_Total)\% Processor Time"));
        let cpu_base_mhz = query.add(r"\Processor Information(_Total)\Processor Frequency");
        let cpu_perf_pct = query.add(r"\Processor Information(_Total)\% Processor Performance");
        let gpu = query.add(r"\GPU Engine(*)\Utilization Percentage");
        let gpu_vram = query.add(r"\GPU Adapter Memory(*)\Dedicated Usage");
        let down = query.add(r"\Network Interface(*)\Bytes Received/sec");
        let up = query.add(r"\Network Interface(*)\Bytes Sent/sec");
        let disk_read = query.add(r"\PhysicalDisk(_Total)\Disk Read Bytes/sec");
        let disk_write = query.add(r"\PhysicalDisk(_Total)\Disk Write Bytes/sec");
        let disk_idle = query.add(r"\PhysicalDisk(_Total)\% Idle Time");
        let disk_active = query.add(r"\PhysicalDisk(_Total)\% Disk Time");
        let processes = query.add(r"\System\Processes");
        let uptime = query.add(r"\System\System Up Time");
        query.collect();
        Some(Sampler {
            query,
            cpu,
            cpu_base_mhz,
            cpu_perf_pct,
            gpu,
            gpu_vram,
            down,
            up,
            disk_read,
            disk_write,
            disk_idle,
            disk_active,
            processes,
            uptime,
        })
    }

    fn sample(&self) -> Sample {
        self.query.collect();
        let gpu = self.gpu.as_ref().and_then(|c| gpu_usage(&c.values()));
        let active_luid = gpu.as_ref().and_then(|g| g.luid.as_deref());
        let gpu_vram_used = self
            .gpu_vram
            .as_ref()
            .and_then(|c| vram_for_adapter(&c.values(), active_luid));
        Sample {
            cpu: self
                .cpu
                .as_ref()
                .and_then(Counter::value)
                .map(|v| round(v.clamp(0.0, 100.0))),
            cpu_freq_ghz: cpu_freq_ghz(
                self.cpu_base_mhz.as_ref().and_then(Counter::value),
                self.cpu_perf_pct.as_ref().and_then(Counter::value),
            ),
            gpu: gpu.as_ref().map(|g| round(g.util)),
            gpu_engine: gpu.and_then(|g| g.engine),
            gpu_vram_used,
            memory: memory(),
            down: self.down.as_ref().map(|c| network_total(&c.values())),
            up: self.up.as_ref().map(|c| network_total(&c.values())),
            disk_read: self
                .disk_read
                .as_ref()
                .and_then(Counter::value)
                .map(|v| v.max(0.0)),
            disk_write: self
                .disk_write
                .as_ref()
                .and_then(Counter::value)
                .map(|v| v.max(0.0)),
            disk_active: disk_active_percent(
                self.disk_idle.as_ref().and_then(Counter::value),
                self.disk_active.as_ref().and_then(Counter::value),
            ),
            processes: self
                .processes
                .as_ref()
                .and_then(Counter::value)
                .filter(|v| *v >= 0.0)
                .map(|v| v.round() as u32),
            uptime_secs: self
                .uptime
                .as_ref()
                .and_then(Counter::value)
                .filter(|v| *v >= 0.0)
                .map(|v| v as u64),
        }
    }
}

fn round(v: f64) -> f32 {
    ((v * 10.0).round() / 10.0) as f32
}

fn round2(v: f64) -> f32 {
    ((v * 100.0).round() / 100.0) as f32
}

fn cpu_freq_ghz(base_mhz: Option<f64>, perf_pct: Option<f64>) -> Option<f32> {
    let base = base_mhz.filter(|v| *v > 0.0)?;
    let effective_mhz = match perf_pct.filter(|v| *v > 0.0) {
        Some(perf) => base * (perf / 100.0),
        None => base,
    };
    Some(round2(effective_mhz / 1000.0))
}

fn memory() -> Option<(u64, u64)> {
    let mut status = MEMORYSTATUSEX {
        dwLength: std::mem::size_of::<MEMORYSTATUSEX>() as u32,
        ..Default::default()
    };
    unsafe { GlobalMemoryStatusEx(&mut status) }.ok()?;
    Some((
        status.ullTotalPhys.saturating_sub(status.ullAvailPhys),
        status.ullTotalPhys,
    ))
}

fn physical_cores() -> Option<usize> {
    let mut len = 0u32;
    let _ = unsafe { GetLogicalProcessorInformation(None, &mut len) };
    let item_size = std::mem::size_of::<SYSTEM_LOGICAL_PROCESSOR_INFORMATION>();
    if len == 0 || item_size == 0 {
        return None;
    }
    let count = (len as usize).div_ceil(item_size);
    let mut buf = vec![SYSTEM_LOGICAL_PROCESSOR_INFORMATION::default(); count];
    unsafe { GetLogicalProcessorInformation(Some(buf.as_mut_ptr()), &mut len) }.ok()?;
    let filled = (len as usize) / item_size;
    let physical = buf[..filled]
        .iter()
        .filter(|info| info.Relationship == RelationProcessorCore)
        .count();
    (physical > 0).then_some(physical)
}

#[derive(Debug, PartialEq)]
struct GpuReading {
    util: f64,
    engine: Option<String>,
    luid: Option<String>,
}

fn extract_luid(instance: &str) -> Option<&str> {
    let start = instance.find("luid_")?;
    let rest = &instance[start..];
    let end = rest
        .find("_phys_")
        .or_else(|| rest.find("_eng_"))
        .unwrap_or(rest.len());
    let luid = &rest[..end];
    (!luid.is_empty()).then_some(luid)
}

fn engine_label(engine_key: &str) -> Option<String> {
    let (_, rest) = engine_key.split_once("_engtype_")?;
    let raw = rest.trim();
    if raw.is_empty() {
        return None;
    }
    let label = match raw {
        "VideoDecode" | "VideoProcessing" => "Video",
        "VideoEncode" => "Encode",
        other => other,
    };
    Some(label.to_string())
}

/// Like Task Manager: each engine (3D, copy, video…) sums its processes'
/// share, and the GPU is as busy as its busiest engine.
fn gpu_usage(instances: &[(String, f64)]) -> Option<GpuReading> {
    if instances.is_empty() {
        return None;
    }
    let mut engines: HashMap<&str, f64> = HashMap::new();
    for (name, value) in instances {
        // `pid_1234_luid_0x…_0x…_phys_0_eng_3_engtype_3D` → `luid_0x…_0x…_phys_0_eng_3_engtype_3D`.
        let engine = name.find("luid_").map_or(name.as_str(), |idx| &name[idx..]);
        *engines.entry(engine).or_default() += value.max(0.0);
    }
    let (busiest_key, max_util) = engines
        .into_iter()
        .max_by(|a, b| a.1.total_cmp(&b.1))?;
    let clamped = max_util.clamp(0.0, 100.0);
    let (engine, luid) = if clamped >= 0.5 {
        (
            engine_label(busiest_key),
            extract_luid(busiest_key).map(str::to_string),
        )
    } else {
        (None, None)
    };
    Some(GpuReading {
        util: clamped,
        engine,
        luid,
    })
}

/// Dedicated VRAM for the active GPU adapter (matched by LUID), or the single
/// adapter using the most VRAM when the GPU is idle — avoids double-counting
/// integrated + discrete GPUs on hybrid laptops.
fn vram_for_adapter(instances: &[(String, f64)], active_luid: Option<&str>) -> Option<u64> {
    if instances.is_empty() {
        return None;
    }
    if let Some(target) = active_luid {
        let mut matched = false;
        let mut total = 0.0;
        for (name, v) in instances {
            if extract_luid(name) == Some(target) {
                matched = true;
                total += v.max(0.0);
            }
        }
        if matched {
            return Some(total.round() as u64);
        }
    }
    let mut per_adapter: HashMap<&str, f64> = HashMap::new();
    for (name, v) in instances {
        let key = extract_luid(name).unwrap_or(name.as_str());
        *per_adapter.entry(key).or_default() += v.max(0.0);
    }
    per_adapter
        .into_values()
        .max_by(f64::total_cmp)
        .map(|v| v.round() as u64)
}

fn disk_active_percent(idle_pct: Option<f64>, disk_time_pct: Option<f64>) -> Option<f32> {
    if let Some(idle) = idle_pct {
        return Some(round((100.0 - idle).clamp(0.0, 100.0)));
    }
    disk_time_pct.map(|v| round(v.clamp(0.0, 100.0)))
}

fn poll_interval_ms(raw: Option<u64>) -> u64 {
    match raw {
        None => 1000,
        // Settings stores seconds (`1`, `2`, `3`, `5`), while legacy values may be milliseconds.
        Some(v) if v <= 30 => v.saturating_mul(1000).clamp(500, 5000),
        Some(v) => v.clamp(500, 5000),
    }
}

fn network_total(instances: &[(String, f64)]) -> f64 {
    instances
        .iter()
        .filter(|(name, _)| {
            let name = name.to_lowercase();
            !VIRTUAL_ADAPTERS.iter().any(|v| name.contains(v))
        })
        .map(|(_, v)| v.max(0.0))
        .sum()
}

/// Instances grouped by app (`chrome`, `chrome#1`… are all Chrome): the
/// heaviest app, its total and its biggest instance (to find its exe).
fn heaviest(instances: &[(String, f64)]) -> Option<(String, f64, String)> {
    let mut apps: HashMap<String, (f64, &str, f64)> = HashMap::new();
    for (instance, value) in instances {
        let base = instance
            .split('#')
            .next()
            .unwrap_or(instance)
            .to_lowercase();
        if NOT_APPS.contains(&base.as_str()) {
            continue;
        }
        let app = apps.entry(base).or_insert((0.0, instance, f64::MIN));
        app.0 += value;
        if *value > app.2 {
            app.1 = instance;
            app.2 = *value;
        }
    }
    apps.into_iter()
        .max_by(|a, b| a.1.0.total_cmp(&b.1.0))
        .map(|(name, (total, instance, _))| (name, total, instance.to_string()))
}

/// The app using the most CPU (percent of the whole machine) or memory (bytes).
fn top_app(memory: bool, cores: usize) -> Option<(String, f64)> {
    let query = Query::open()?;
    let counter = query.add(if memory {
        r"\Process(*)\Working Set - Private"
    } else {
        r"\Process(*)\% Processor Time"
    })?;
    let pids = query.add(r"\Process(*)\ID Process")?;
    // Rates need two samples.
    query.collect();
    std::thread::sleep(Duration::from_secs(1));
    query.collect();
    let (name, total, instance) = heaviest(&counter.values())?;
    let pid = pids
        .values()
        .into_iter()
        .find(|(n, _)| *n == instance)
        .map(|(_, p)| p as u32);
    let name = pid
        .and_then(process::exe_path)
        .map(|p| process::app_name(&p))
        .unwrap_or(name);
    Some((
        name,
        if memory {
            total
        } else {
            total / cores.max(1) as f64
        },
    ))
}

/// Fires once a value has stayed high for `SUSTAINED`; again only after it
/// went back under the reset level and the cooldown passed.
#[derive(Default)]
struct Watch {
    high_since: Option<Instant>,
    fired: bool,
    last: Option<Instant>,
}

impl Watch {
    fn update(&mut self, value: f64, high: f64, reset: f64, now: Instant) -> bool {
        if value < reset {
            self.fired = false;
        }
        if value < high {
            self.high_since = None;
            return false;
        }
        let since = *self.high_since.get_or_insert(now);
        if self.fired
            || now.duration_since(since) < SUSTAINED
            || self.last.is_some_and(|t| now.duration_since(t) < COOLDOWN)
        {
            return false;
        }
        self.fired = true;
        self.last = Some(now);
        true
    }
}

fn gb(app: &AppHandle, bytes: f64) -> String {
    let v = bytes / GIB;
    let n = if v >= 10.0 {
        format!("{v:.0}")
    } else {
        format!("{v:.1}").replace('.', &i18n::t(app, "system.decimal"))
    };
    format!("{n} GB")
}

fn alert(id: &str, title: String, subtitle: String, level: f64) {
    let Some(activities) = activities::handle() else {
        return;
    };
    let mut alert = Activity::alert(format!("system.monitor.{id}"), ID, Duration::from_secs(8));
    alert.title = title;
    alert.subtitle = Some(subtitle);
    alert.icon = Some("warning".into());
    alert.color = Some(if level >= 0.98 { RED } else { ORANGE }.into());
    alert.progress = Some(level.min(1.0));
    alert.priority = 75;
    alert.expand = true;
    activities.upsert(alert);
}

fn alert_cpu(app: &AppHandle, cpu: f64, cores: usize) {
    let subtitle = match top_app(false, cores) {
        Some((name, share)) => i18n::t(app, "system.cpu.top")
            .replace("{app}", &name)
            .replace("{n}", &format!("{share:.0}")),
        None => i18n::t(app, "system.cpu.detail").replace("{n}", &format!("{cpu:.0}")),
    };
    alert(
        "cpu",
        i18n::t(app, "system.cpu.high"),
        subtitle,
        cpu / 100.0,
    );
}

fn alert_memory(app: &AppHandle, used: u64, total: u64) {
    let subtitle = match top_app(true, 1) {
        Some((name, bytes)) => i18n::t(app, "system.memory.top")
            .replace("{app}", &name)
            .replace("{size}", &gb(app, bytes)),
        None => i18n::t(app, "system.memory.detail")
            .replace("{used}", &gb(app, used as f64))
            .replace("{total}", &gb(app, total as f64)),
    };
    alert(
        "memory",
        i18n::t(app, "system.memory.high"),
        subtitle,
        used as f64 / total.max(1) as f64,
    );
}

struct Ctx {
    hub: Arc<Hub>,
    state: Mutex<MonitorState>,
    watching: AtomicBool,
}

impl Ctx {
    fn setting(&self, key: &str, default: bool) -> bool {
        self.hub
            .app()
            .state::<Settings>()
            .get(key)
            .and_then(|v| v.as_bool())
            .unwrap_or(default)
    }

    fn publish(&self) {
        let state = self.state.lock().unwrap().clone();
        self.hub.publish(ID, &state);
    }
}

fn snapshot(history: &VecDeque<Sample>, cores: usize, physical_cores: Option<usize>) -> MonitorState {
    let last = history.back().cloned().unwrap_or_default();
    let percent = |(used, total): (u64, u64)| round(used as f64 * 100.0 / total.max(1) as f64);
    MonitorState {
        cpu: last.cpu,
        cpu_freq_ghz: last.cpu_freq_ghz,
        gpu: last.gpu,
        gpu_engine: last.gpu_engine,
        gpu_vram_used: last.gpu_vram_used,
        memory_used: last.memory.map(|m| m.0),
        memory_total: last.memory.map(|m| m.1),
        memory_available: last.memory.map(|(used, total)| total.saturating_sub(used)),
        down: last.down,
        up: last.up,
        disk_read: last.disk_read,
        disk_write: last.disk_write,
        disk_active: last.disk_active,
        processes: last.processes,
        uptime_secs: last.uptime_secs,
        history: History {
            cpu: history.iter().map(|s| s.cpu.unwrap_or(0.0)).collect(),
            memory: history
                .iter()
                .map(|s| s.memory.map_or(0.0, percent))
                .collect(),
            gpu: history.iter().map(|s| s.gpu.unwrap_or(0.0)).collect(),
            down: history.iter().map(|s| s.down.unwrap_or(0.0)).collect(),
            up: history.iter().map(|s| s.up.unwrap_or(0.0)).collect(),
        },
        cores,
        physical_cores,
    }
}

fn run(ctx: Arc<Ctx>) {
    let cores = std::thread::available_parallelism()
        .map(|n| n.get())
        .unwrap_or(1);
    let phys_cores = physical_cores();
    let mut sampler: Option<Sampler> = None;
    let mut standby: Option<Sampler> = None;
    let mut ticks: u32 = 0;
    let mut history: VecDeque<Sample> = VecDeque::with_capacity(HISTORY);
    let (mut cpu_watch, mut memory_watch) = (Watch::default(), Watch::default());
    loop {
        let raw_poll = ctx
            .hub
            .app()
            .try_state::<Settings>()
            .and_then(|s| s.get("monitor.pollRate"))
            .and_then(|v| v.as_u64());
        let poll_ms = poll_interval_ms(raw_poll);
        std::thread::sleep(Duration::from_millis(poll_ms));
        if !ctx.setting(ENABLED_KEY, true) {
            sampler = None;
            standby = None;
            ticks = 0;
            history.clear();
            continue;
        }
        if sampler.is_none() {
            sampler = Sampler::open();
            ticks = 0;
        }
        // Swap to the warmed-up standby query every REFRESH_EVERY ticks so newly
        // started GPU processes and network adapters are discovered with zero gaps.
        if ticks >= REFRESH_EVERY
            && let Some(fresh) = standby.take()
        {
            sampler = Some(fresh);
            ticks = 0;
        }
        let Some(s) = sampler.as_ref() else { continue };
        let sample = s.sample();
        let (cpu_sample, memory_sample) = (sample.cpu, sample.memory);
        ticks = ticks.saturating_add(1);
        if ticks + 1 >= REFRESH_EVERY && standby.is_none() {
            standby = Sampler::open();
        }
        if history.len() == HISTORY {
            history.pop_front();
        }
        history.push_back(sample);

        if ctx.setting(ALERTS_KEY, true) {
            let now = Instant::now();
            let app = ctx.hub.app();
            let settings = app.try_state::<Settings>();
            let cpu_high = settings
                .as_ref()
                .and_then(|s| s.get("monitor.cpuThreshold"))
                .and_then(|v| v.as_f64())
                .unwrap_or(CPU_HIGH)
                .clamp(50.0, 100.0);
            let mem_high = settings
                .as_ref()
                .and_then(|s| s.get("monitor.ramThreshold"))
                .and_then(|v| v.as_f64())
                .unwrap_or(MEMORY_HIGH)
                .clamp(50.0, 100.0);
            if let Some(cpu) = cpu_sample
                && cpu_watch.update(cpu as f64, cpu_high, (cpu_high - 20.0).max(30.0), now)
            {
                alert_cpu(app, cpu as f64, cores);
            }
            if let Some((used, total)) = memory_sample
                && memory_watch.update(
                    used as f64 * 100.0 / total.max(1) as f64,
                    mem_high,
                    (mem_high - 10.0).max(40.0),
                    now,
                )
            {
                alert_memory(app, used, total);
            }
        }

        *ctx.state.lock().unwrap() = snapshot(&history, cores, phys_cores);
        if ctx.watching.load(Ordering::Relaxed) || ctx.setting(BUBBLE_KEY, false) {
            ctx.publish();
        }
    }
}

#[derive(Default)]
pub struct MonitorProvider {
    ctx: Mutex<Option<Arc<Ctx>>>,
}

impl Provider for MonitorProvider {
    fn id(&self) -> &'static str {
        ID
    }

    fn start(self: Arc<Self>, hub: Arc<Hub>) {
        let ctx = Arc::new(Ctx {
            hub,
            state: Mutex::default(),
            watching: AtomicBool::new(false),
        });
        *self.ctx.lock().unwrap() = Some(ctx.clone());
        ctx.publish();
        std::thread::spawn(move || run(ctx));
    }

    fn action(&self, action: &str, payload: Value) -> Result<Value, String> {
        let ctx = self
            .ctx
            .lock()
            .unwrap()
            .clone()
            .ok_or("monitor not started")?;
        match action {
            // The panel is on screen: publish every sample (and the history now).
            "watch" => {
                let on = payload.as_bool().unwrap_or(false);
                ctx.watching.store(on, Ordering::Relaxed);
                if on {
                    ctx.publish();
                }
            }
            _ => return Err(format!("{ID}: unknown action '{action}'")),
        }
        Ok(Value::Null)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn named(list: &[(&str, f64)]) -> Vec<(String, f64)> {
        list.iter().map(|(n, v)| (n.to_string(), *v)).collect()
    }

    #[test]
    fn gpu_is_its_busiest_engine() {
        let engines = named(&[
            ("pid_10_luid_0x0_0x1_phys_0_eng_0_engtype_3D", 30.0),
            ("pid_22_luid_0x0_0x1_phys_0_eng_0_engtype_3D", 25.0),
            (
                "pid_10_luid_0x0_0x1_phys_0_eng_3_engtype_VideoDecode",
                40.0,
            ),
        ]);
        assert_eq!(
            gpu_usage(&engines),
            Some(GpuReading {
                util: 55.0,
                engine: Some("3D".to_string()),
                luid: Some("luid_0x0_0x1".to_string()),
            })
        );
        assert_eq!(gpu_usage(&[]), None);
        assert_eq!(
            gpu_usage(&named(&[
                ("pid_1_luid_a_eng_0_engtype_VideoDecode", 70.0),
                ("pid_2_luid_a_eng_0_engtype_VideoDecode", 60.0)
            ])),
            Some(GpuReading {
                util: 100.0,
                engine: Some("Video".to_string()),
                luid: Some("luid_a".to_string()),
            })
        );
        assert_eq!(
            gpu_usage(&named(&[("pid_1_luid_a_eng_0_engtype_3D", 0.1)])),
            Some(GpuReading {
                util: 0.1,
                engine: None,
                luid: None,
            })
        );
    }

    #[test]
    fn network_skips_virtual_adapters() {
        let adapters = named(&[
            ("Realtek PCIe GbE Family Controller", 1000.0),
            ("Intel[R] Wi-Fi 6 AX201 160MHz", 500.0),
            ("Hyper-V Virtual Ethernet Adapter", 9999.0),
            ("WAN Miniport [IP]", 9999.0),
            ("Tailscale Tunnel", 9999.0),
            ("Microsoft Wi-Fi Direct Virtual Adapter", 9999.0),
            ("vEthernet (WSL)", 9999.0),
        ]);
        assert_eq!(network_total(&adapters), 1500.0);
    }

    #[test]
    fn poll_interval_accepts_seconds_and_legacy_ms() {
        assert_eq!(poll_interval_ms(None), 1000);
        assert_eq!(poll_interval_ms(Some(1)), 1000);
        assert_eq!(poll_interval_ms(Some(2)), 2000);
        assert_eq!(poll_interval_ms(Some(5)), 5000);
        assert_eq!(poll_interval_ms(Some(10)), 5000);
        assert_eq!(poll_interval_ms(Some(500)), 500);
        assert_eq!(poll_interval_ms(Some(1500)), 1500);
    }

    #[test]
    fn cpu_frequency_combines_base_and_performance() {
        assert_eq!(cpu_freq_ghz(Some(3200.0), Some(125.0)), Some(4.0));
        assert_eq!(cpu_freq_ghz(Some(2400.0), None), Some(2.4));
        assert_eq!(cpu_freq_ghz(Some(0.0), Some(100.0)), None);
        assert_eq!(cpu_freq_ghz(None, Some(100.0)), None);
    }

    #[test]
    fn vram_matches_active_adapter_or_picks_largest() {
        assert_eq!(vram_for_adapter(&[], None), None);
        let adapters = named(&[
            ("luid_0x0_0x1_phys_0", 3_200_000_000.0),
            ("luid_0x0_0x2_phys_0", 400_000_000.0),
        ]);
        assert_eq!(
            vram_for_adapter(&adapters, Some("luid_0x0_0x2")),
            Some(400_000_000)
        );
        assert_eq!(vram_for_adapter(&adapters, None), Some(3_200_000_000));
        assert_eq!(
            extract_luid("pid_99_luid_0x0_0x1_phys_0_eng_0_engtype_3D"),
            Some("luid_0x0_0x1")
        );
    }

    #[test]
    fn heaviest_groups_instances() {
        let processes = named(&[
            ("_Total", 400.0),
            ("Idle", 300.0),
            ("chrome", 20.0),
            ("chrome#1", 35.0),
            ("chrome#2", 10.0),
            ("code", 50.0),
        ]);
        assert_eq!(
            heaviest(&processes),
            Some(("chrome".to_string(), 65.0, "chrome#1".to_string()))
        );
        assert_eq!(heaviest(&named(&[("_Total", 1.0)])), None);
    }

    #[test]
    fn watch_needs_a_sustained_high() {
        let start = Instant::now();
        let at = |s: u64| start + Duration::from_secs(s);
        let mut w = Watch::default();
        assert!(!w.update(95.0, 90.0, 70.0, at(0)));
        assert!(!w.update(95.0, 90.0, 70.0, at(29)));
        assert!(w.update(95.0, 90.0, 70.0, at(30)));
        // Still high: no repeat.
        assert!(!w.update(95.0, 90.0, 70.0, at(120)));
        // A dip under the high mark that doesn't reach the reset level restarts the clock only.
        assert!(!w.update(85.0, 90.0, 70.0, at(121)));
        // Reset, high again for long enough, but inside the cooldown.
        assert!(!w.update(50.0, 90.0, 70.0, at(200)));
        assert!(!w.update(95.0, 90.0, 70.0, at(201)));
        assert!(!w.update(95.0, 90.0, 70.0, at(240)));
        // After the cooldown.
        assert!(!w.update(50.0, 90.0, 70.0, at(1000)));
        assert!(!w.update(95.0, 90.0, 70.0, at(1001)));
        assert!(w.update(95.0, 90.0, 70.0, at(1031)));
    }

    #[test]
    fn a_brief_dip_restarts_the_clock() {
        let start = Instant::now();
        let at = |s: u64| start + Duration::from_secs(s);
        let mut w = Watch::default();
        assert!(!w.update(95.0, 90.0, 70.0, at(0)));
        assert!(!w.update(80.0, 90.0, 70.0, at(20)));
        assert!(!w.update(95.0, 90.0, 70.0, at(21)));
        assert!(!w.update(95.0, 90.0, 70.0, at(40)));
        assert!(w.update(95.0, 90.0, 70.0, at(51)));
    }

    #[test]
    fn disk_active_inverts_idle_time() {
        assert_eq!(disk_active_percent(Some(92.0), Some(140.0)), Some(8.0));
        assert_eq!(disk_active_percent(Some(105.0), None), Some(0.0));
        assert_eq!(disk_active_percent(Some(-5.0), None), Some(100.0));
        assert_eq!(disk_active_percent(None, Some(42.5)), Some(42.5));
        assert_eq!(disk_active_percent(None, None), None);
    }
}

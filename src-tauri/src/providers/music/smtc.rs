//! Now-playing metadata and transport controls through SMTC.

use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use base64::Engine;
use serde_json::Value;
use tauri::Manager;
use windows::Media::Control::{
    GlobalSystemMediaTransportControlsSession as Session,
    GlobalSystemMediaTransportControlsSessionManager as SessionManager,
    GlobalSystemMediaTransportControlsSessionPlaybackStatus as Status,
};
use windows::Storage::Streams::DataReader;
use windows::core::Result;

use super::spotify::{self, Spotify};
use super::{ID, MusicState};
use crate::hub::Hub;
use crate::providers::{now_ms, process};
use crate::settings::Settings;

/// Off by default: the YouTube lookup is a search request per browser track.
const VIDEO_KEY: &str = "music.video.label";

/// 100ns ticks between 1601-01-01 and 1970-01-01.
const EPOCH_DIFF_TICKS: i64 = 116_444_736_000_000_000;

pub fn poll_loop(hub: Arc<Hub>, playing_flag: Arc<AtomicBool>, spotify: Arc<Spotify>) {
    let mut manager: Option<SessionManager> = None;
    let mut track_key = String::new();
    let mut thumbnail: Option<String> = None;
    let mut thumb_attempts = 0u8;
    let mut timeline_anchor: Option<(u64, u64)> = None;
    let mut was_playing = false;
    let mut cached_apps = super::volume::all_apps();
    let mut cached_devices = super::volume::active_devices();
    let mut mixer_tick = 0u8;
    let youtube = super::youtube::Resolver::default();

    loop {
        if manager.is_none() {
            manager = SessionManager::RequestAsync().and_then(|op| op.join()).ok();
        }
        let now = now_ms();
        let state = match manager.as_ref().map(read_state) {
            Some(Ok(Some((mut state, session, updated_ms)))) => {
                let key = format!(
                    "{}|{}|{}|{}",
                    state.app_id, state.title, state.artist, state.album
                );
                let session_changed = key != track_key || state.playing != was_playing;
                if key != track_key {
                    track_key = key;
                    thumbnail = None;
                    thumb_attempts = 0;
                    timeline_anchor = None;
                }
                if state.playing != was_playing {
                    was_playing = state.playing;
                    timeline_anchor = None;
                }
                let (pos_ms, pos_at) = stable_timeline(
                    state.playing,
                    state.position_ms,
                    state.duration_ms,
                    updated_ms,
                    timeline_anchor,
                    now,
                );
                state.position_ms = pos_ms;
                state.position_at = pos_at;
                timeline_anchor = if state.playing && updated_ms.is_none() {
                    Some((pos_ms, pos_at))
                } else {
                    None
                };

                // Players often publish artwork a moment after the metadata.
                if thumbnail.is_none() && thumb_attempts < 6 {
                    thumb_attempts += 1;
                    thumbnail = read_thumbnail(&session).ok().flatten();
                }
                state.thumbnail = thumbnail.clone();
                let video = hub
                    .app()
                    .state::<Settings>()
                    .get(VIDEO_KEY)
                    .and_then(|v| v.as_bool())
                    .unwrap_or(false);
                if video {
                    state.youtube_id = youtube.video_id(&state);
                }
                // Enumerating every COM audio session and process icon is expensive;
                // refresh mixer lists every 4 ticks or when the session changes.
                if session_changed || mixer_tick.is_multiple_of(4) {
                    cached_apps = super::volume::all_apps();
                    cached_devices = super::volume::active_devices();
                }
                mixer_tick = mixer_tick.wrapping_add(1);
                state.volume = super::volume::system();
                state.apps = cached_apps.clone();
                state.devices = cached_devices.clone();
                let local = super::volume::app(&state.app_id);
                spotify.set_wanted(local.is_none() && spotify::is_spotify(&state.app_id));
                if let Some((volume, exe)) = local {
                    state.app_volume = Some(volume);
                    state.app_icon = process::app_icon(&exe);
                } else if spotify::is_spotify(&state.app_id)
                    && let Some((volume, device)) = spotify.volume()
                {
                    state.app_volume = Some(volume);
                    state.app_device = Some(device);
                    // The desktop app still runs here, just silent: its icon.
                    state.app_icon =
                        process::find_exe("spotify").and_then(|exe| process::app_icon(&exe));
                }
                state
            }
            Some(Ok(None)) => {
                let had_track = !track_key.is_empty();
                track_key.clear();
                thumbnail = None;
                thumb_attempts = 0;
                timeline_anchor = None;
                was_playing = false;
                spotify.set_wanted(false);
                if had_track || mixer_tick.is_multiple_of(4) {
                    cached_apps = super::volume::all_apps();
                    cached_devices = super::volume::active_devices();
                }
                mixer_tick = mixer_tick.wrapping_add(1);
                MusicState {
                    volume: super::volume::system(),
                    apps: cached_apps.clone(),
                    devices: cached_devices.clone(),
                    ..Default::default()
                }
            }
            Some(Err(_)) | None => {
                let had_track = !track_key.is_empty();
                track_key.clear();
                thumbnail = None;
                thumb_attempts = 0;
                timeline_anchor = None;
                was_playing = false;
                manager = None;
                if had_track || mixer_tick.is_multiple_of(4) {
                    cached_apps = super::volume::all_apps();
                    cached_devices = super::volume::active_devices();
                }
                mixer_tick = mixer_tick.wrapping_add(1);
                MusicState {
                    volume: super::volume::system(),
                    apps: cached_apps.clone(),
                    devices: cached_devices.clone(),
                    ..Default::default()
                }
            }
        };
        playing_flag.store(state.playing, Ordering::Relaxed);
        hub.publish(ID, &state);
        std::thread::sleep(Duration::from_millis(if state.playing {
            500
        } else {
            1000
        }));
    }
}

pub fn control(action: &str, payload: Value) -> Result<()> {
    let manager = SessionManager::RequestAsync()?.join()?;
    let Some(session) = pick_session(&manager)? else {
        return Ok(());
    };
    match action {
        "toggle" => session.TryTogglePlayPauseAsync()?.join()?,
        "play" => session.TryPlayAsync()?.join()?,
        "pause" => session.TryPauseAsync()?.join()?,
        "next" => session.TrySkipNextAsync()?.join()?,
        "previous" => session.TrySkipPreviousAsync()?.join()?,
        "focus" => {
            let title = session
                .TryGetMediaPropertiesAsync()?
                .join()?
                .Title()?
                .to_string();
            super::focus::focus(&session.SourceAppUserModelId()?.to_string(), &title);
            true
        }
        "seek" => {
            let ms = payload
                .as_u64()
                .or_else(|| payload.as_f64().map(|v| v.max(0.0).round() as u64))
                .unwrap_or(0) as i64;
            session
                .TryChangePlaybackPositionAsync(ms * 10_000)?
                .join()?
        }
        _ => false,
    };
    Ok(())
}

/// Prefer a session that is actively playing; fall back to the system's current one.
fn pick_session(manager: &SessionManager) -> Result<Option<Session>> {
    let sessions = manager.GetSessions()?;
    for session in &sessions {
        if session.GetPlaybackInfo()?.PlaybackStatus()? == Status::Playing {
            return Ok(Some(session));
        }
    }
    Ok(manager.GetCurrentSession().ok())
}

/// Keeps `(position_ms, position_at)` constant between SMTC timeline updates
/// so `Hub::publish` deduplication stops redundant 500ms IPC broadcasts while
/// `useLivePosition` extrapolates smoothly in the frontend.
fn stable_timeline(
    playing: bool,
    raw_pos_ms: u64,
    duration_ms: u64,
    updated_ms: Option<u64>,
    fallback_anchor: Option<(u64, u64)>,
    now: u64,
) -> (u64, u64) {
    let pos = if duration_ms > 0 {
        raw_pos_ms.min(duration_ms)
    } else {
        raw_pos_ms
    };
    if !playing {
        return (pos, 0);
    }
    if let Some(updated) = updated_ms
        && updated > 0
        && updated <= now
    {
        return (pos, updated);
    }
    if let Some((prev_pos, prev_at)) = fallback_anchor {
        let projected = prev_pos.saturating_add(now.saturating_sub(prev_at));
        if projected.abs_diff(pos) <= 1500 {
            return (prev_pos, prev_at);
        }
    }
    (pos, now)
}

fn read_state(manager: &SessionManager) -> Result<Option<(MusicState, Session, Option<u64>)>> {
    let Some(session) = pick_session(manager)? else {
        return Ok(None);
    };
    let props = session.TryGetMediaPropertiesAsync()?.join()?;
    let info = session.GetPlaybackInfo()?;
    let controls = info.Controls()?;
    let timeline = session.GetTimelineProperties()?;

    let title = props.Title()?.to_string();
    if title.is_empty() {
        return Ok(None);
    }

    let playing = info.PlaybackStatus()? == Status::Playing;
    let duration_ms = (timeline
        .EndTime()?
        .Duration
        .saturating_sub(timeline.StartTime()?.Duration))
    .max(0) as u64
        / 10_000;
    let position_ms = timeline.Position()?.Duration.max(0) as u64 / 10_000;
    let updated_ticks = (timeline.LastUpdatedTime()?.UniversalTime - EPOCH_DIFF_TICKS) / 10_000;
    let updated_ms = (updated_ticks > 0).then_some(updated_ticks as u64);

    let app_id = session.SourceAppUserModelId()?.to_string();
    let state = MusicState {
        available: true,
        playing,
        title,
        artist: props.Artist()?.to_string(),
        album: props.AlbumTitle()?.to_string(),
        app_name: friendly_app_name(&app_id),
        app_id,
        position_ms,
        position_at: 0,
        duration_ms,
        thumbnail: None,
        can_next: controls.IsNextEnabled()?,
        can_previous: controls.IsPreviousEnabled()?,
        youtube_id: None,
        volume: None,
        app_volume: None,
        app_icon: None,
        app_device: None,
        apps: Vec::new(),
        devices: Vec::new(),
    };
    Ok(Some((state, session, updated_ms)))
}

fn read_thumbnail(session: &Session) -> Result<Option<String>> {
    const MAX_THUMBNAIL_BYTES: u64 = 4 * 1024 * 1024;
    let props = session.TryGetMediaPropertiesAsync()?.join()?;
    let Ok(reference) = props.Thumbnail() else {
        return Ok(None);
    };
    let stream = reference.OpenReadAsync()?.join()?;
    let raw_size = stream.Size()?;
    if raw_size == 0 || raw_size > MAX_THUMBNAIL_BYTES {
        return Ok(None);
    }
    let size = raw_size as u32;
    let mime = stream
        .ContentType()
        .map(|s| s.to_string())
        .unwrap_or_default();
    let reader = DataReader::CreateDataReader(&stream.GetInputStreamAt(0)?)?;
    reader.LoadAsync(size)?.join()?;
    let mut buf = vec![0u8; size as usize];
    reader.ReadBytes(&mut buf)?;
    let mime = if mime.is_empty() {
        "image/png".into()
    } else {
        mime
    };
    let b64 = base64::engine::general_purpose::STANDARD.encode(&buf);
    Ok(Some(format!("data:{mime};base64,{b64}")))
}

fn friendly_app_name(app_id: &str) -> String {
    let lower = app_id.to_lowercase();
    let known = [
        ("spotify", "Spotify"),
        ("chrome", "Chrome"),
        ("msedge", "Edge"),
        ("firefox", "Firefox"),
        ("308046b0af4a39cb", "Firefox"),
        ("opera", "Opera"),
        ("brave", "Brave"),
        ("zunemusic", "Media Player"),
        ("applemusic", "Apple Music"),
        ("vlc", "VLC"),
        ("deezer", "Deezer"),
        ("tidal", "TIDAL"),
        ("youtube", "YouTube Music"),
    ];
    if let Some((_, name)) = known.iter().find(|(k, _)| lower.contains(k)) {
        return name.to_string();
    }
    app_id
        .rsplit(['\\', '!'])
        .next()
        .unwrap_or(app_id)
        .trim_end_matches(".exe")
        .to_string()
}

#[cfg(test)]
mod tests {
    use super::stable_timeline;

    #[test]
    fn stable_timeline_keeps_constant_anchor_while_playing() {
        // With a valid SMTC LastUpdatedTime, position_ms and position_at stay identical across polls.
        assert_eq!(
            stable_timeline(true, 12_000, 180_000, Some(50_000), None, 55_000),
            (12_000, 50_000)
        );
        assert_eq!(
            stable_timeline(true, 12_000, 180_000, Some(50_000), None, 55_500),
            (12_000, 50_000)
        );
    }

    #[test]
    fn stable_timeline_zeroes_position_at_when_paused() {
        assert_eq!(
            stable_timeline(false, 250_000, 180_000, Some(50_000), None, 55_000),
            (180_000, 0)
        );
    }

    #[test]
    fn stable_timeline_holds_fallback_anchor_and_reanchors_on_seek() {
        let anchor = Some((10_000, 100_000));
        // Small drift within 1500ms keeps the existing anchor so Hub::publish deduplicates.
        assert_eq!(
            stable_timeline(true, 11_200, 180_000, None, anchor, 101_000),
            (10_000, 100_000)
        );
        // Large seek (>1500ms) re-anchors to the new position and timestamp.
        assert_eq!(
            stable_timeline(true, 60_000, 180_000, None, anchor, 101_000),
            (60_000, 101_000)
        );
    }
}

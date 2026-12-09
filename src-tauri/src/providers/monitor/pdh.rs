//! Performance counters (PDH): the numbers Task Manager shows. Counters are
//! added by their English path, which works on any Windows display language.

use windows::Win32::System::Performance::{
    PDH_FMT, PDH_FMT_COUNTERVALUE, PDH_FMT_COUNTERVALUE_ITEM_W, PDH_FMT_DOUBLE, PDH_HCOUNTER,
    PDH_HQUERY, PdhAddEnglishCounterW, PdhCloseQuery, PdhCollectQueryData,
    PdhGetFormattedCounterArrayW, PdhGetFormattedCounterValue, PdhOpenQueryW,
};
use windows::core::{HSTRING, PCWSTR};

const PDH_MORE_DATA: u32 = 0x8000_07D2;
const OK: u32 = 0;
const PDH_CSTATUS_VALID_DATA: u32 = 0;
const PDH_CSTATUS_NEW_DATA: u32 = 1;
const PDH_FMT_NOCAP100: u32 = 0x8000;
/// Doubles, and percentages over 100 kept (CPU utility goes above it with turbo).
const FORMAT: PDH_FMT = PDH_FMT(PDH_FMT_DOUBLE.0 | PDH_FMT_NOCAP100);

fn is_valid_cstatus(status: u32) -> bool {
    status == PDH_CSTATUS_VALID_DATA || status == PDH_CSTATUS_NEW_DATA
}

pub struct Query(PDH_HQUERY);

// The handle is only touched by the thread that owns the query.
unsafe impl Send for Query {}

impl Query {
    pub fn open() -> Option<Self> {
        let mut handle = PDH_HQUERY::default();
        (unsafe { PdhOpenQueryW(PCWSTR::null(), 0, &mut handle) } == OK).then_some(Query(handle))
    }

    pub fn add(&self, path: &str) -> Option<Counter> {
        let mut counter = PDH_HCOUNTER::default();
        (unsafe { PdhAddEnglishCounterW(self.0, &HSTRING::from(path), 0, &mut counter) } == OK)
            .then_some(Counter(counter))
    }

    /// Takes a sample. Rates (`/sec`, `%`) need two of them.
    pub fn collect(&self) -> bool {
        unsafe { PdhCollectQueryData(self.0) == OK }
    }
}

impl Drop for Query {
    fn drop(&mut self) {
        unsafe {
            PdhCloseQuery(self.0);
        }
    }
}

pub struct Counter(PDH_HCOUNTER);

impl Counter {
    pub fn value(&self) -> Option<f64> {
        let mut value = PDH_FMT_COUNTERVALUE::default();
        let status = unsafe { PdhGetFormattedCounterValue(self.0, FORMAT, None, &mut value) };
        if status != OK || !is_valid_cstatus(value.CStatus) {
            return None;
        }
        let v = unsafe { value.Anonymous.doubleValue };
        v.is_finite().then_some(v)
    }

    /// Every instance of a wildcard counter (`\Process(*)\…`), by name.
    pub fn values(&self) -> Vec<(String, f64)> {
        let format = FORMAT;
        let (mut size, mut count) = (0u32, 0u32);
        let status =
            unsafe { PdhGetFormattedCounterArrayW(self.0, format, &mut size, &mut count, None) };
        if status != PDH_MORE_DATA || size == 0 {
            return Vec::new();
        }
        // u64 storage keeps the items aligned.
        let mut buf = vec![0u64; (size as usize).div_ceil(8)];
        let items = buf.as_mut_ptr() as *mut PDH_FMT_COUNTERVALUE_ITEM_W;
        let status = unsafe {
            PdhGetFormattedCounterArrayW(self.0, format, &mut size, &mut count, Some(items))
        };
        if status != OK {
            return Vec::new();
        }
        let items = unsafe { std::slice::from_raw_parts(items, count as usize) };
        items
            .iter()
            .filter(|i| is_valid_cstatus(i.FmtValue.CStatus))
            .filter_map(|i| {
                let v = unsafe { i.FmtValue.Anonymous.doubleValue };
                if !v.is_finite() {
                    return None;
                }
                let name = unsafe { i.szName.to_string() }.ok()?;
                Some((name, v))
            })
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::is_valid_cstatus;

    #[test]
    fn accepts_valid_and_new_data_cstatus() {
        assert!(is_valid_cstatus(0));
        assert!(is_valid_cstatus(1));
        assert!(!is_valid_cstatus(0x8000_07D5));
    }
}

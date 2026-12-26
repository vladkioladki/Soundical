use std::fs::{self, OpenOptions};
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::Instant;

const MAX_LOG_BYTES: u64 = 512 * 1024; // 512 KB strict cap so logs never fill disk
const KEEP_TAIL_BYTES: u64 = 128 * 1024; // 128 KB retained on trim

static LOG_PATH: OnceLock<Mutex<Option<PathBuf>>> = OnceLock::new();
static LOGGING_ENABLED: AtomicBool = AtomicBool::new(true);
static WRITE_COUNTER: AtomicUsize = AtomicUsize::new(0);

fn path_slot() -> &'static Mutex<Option<PathBuf>> {
    LOG_PATH.get_or_init(|| Mutex::new(None))
}

pub fn set_enabled(enabled: bool) {
    LOGGING_ENABLED.store(enabled, Ordering::Release);
}

pub fn is_enabled() -> bool {
    LOGGING_ENABLED.load(Ordering::Acquire)
}

pub fn clear_logs() {
    if let Some(path) = path_slot().lock().ok().and_then(|g| g.clone()) {
        let _ = fs::write(&path, b"");
    }
}

fn trim_if_oversized(path: &Path) {
    if let Ok(meta) = fs::metadata(path) {
        if meta.len() > MAX_LOG_BYTES {
            let mut tail = Vec::new();
            if let Ok(mut f) = fs::File::open(path) {
                let start = meta.len().saturating_sub(KEEP_TAIL_BYTES);
                if f.seek(SeekFrom::Start(start)).is_ok() {
                    let _ = f.read_to_end(&mut tail);
                }
            }
            if let Ok(mut nf) = fs::File::create(path) {
                let _ = nf.write_all(b"... [auto-trimmed to protect disk] ...\n");
                let _ = nf.write_all(&tail);
            }
        }
    }
}

pub fn init(app_data_dir: &Path) {
    let _ = fs::create_dir_all(app_data_dir);
    let path = app_data_dir.join("soundical.log");
    trim_if_oversized(&path);
    if let Ok(mut slot) = path_slot().lock() {
        *slot = Some(path.clone());
    }
    if is_enabled() {
        log_line(
            "INFO",
            "app",
            &format!("Soundical started (log: {})", path.display()),
        );
    }
}

pub fn log_line(level: &str, module: &str, msg: &str) {
    if !is_enabled() {
        return;
    }
    let ts = chrono::Local::now().format("%H:%M:%S%.3f");
    let clean_msg = msg.replace('\r', " ").replace('\n', " | ");
    let line = format!("[{ts}] [{level}] [{module}] {clean_msg}");
    eprintln!("{line}");

    let path_opt = path_slot().lock().ok().and_then(|g| g.clone());
    if let Some(path) = path_opt {
        let n = WRITE_COUNTER.fetch_add(1, Ordering::Relaxed);
        if n % 128 == 0 {
            trim_if_oversized(&path);
        }
        if let Ok(mut file) = OpenOptions::new().create(true).append(true).open(&path) {
            let _ = writeln!(file, "{line}");
        }
    }
}

pub fn log_path_string() -> String {
    path_slot()
        .lock()
        .ok()
        .and_then(|g| g.clone())
        .map(|p| p.to_string_lossy().to_string())
        .unwrap_or_default()
}

pub fn read_recent_logs(max_lines: usize) -> String {
    let limit = max_lines.clamp(1, 500);
    let Some(path) = path_slot().lock().ok().and_then(|g| g.clone()) else {
        return String::new();
    };
    let Ok(mut file) = fs::File::open(&path) else {
        return String::new();
    };
    let len = file.metadata().map(|m| m.len()).unwrap_or(0);
    let start = len.saturating_sub(128 * 1024);
    let _ = file.seek(SeekFrom::Start(start));
    let mut buf = Vec::new();
    if file.read_to_end(&mut buf).is_err() {
        return String::new();
    }
    let text = String::from_utf8_lossy(&buf);
    let lines: Vec<&str> = text.lines().collect();
    let from = lines.len().saturating_sub(limit);
    lines[from..].join("\n")
}

pub struct ScopedTimer {
    label: &'static str,
    warn_ms: u128,
    start: Instant,
}

impl ScopedTimer {
    pub fn new(label: &'static str, warn_ms: u128) -> Self {
        Self {
            label,
            warn_ms,
            start: Instant::now(),
        }
    }
}

impl Drop for ScopedTimer {
    fn drop(&mut self) {
        if !is_enabled() {
            return;
        }
        let ms = self.start.elapsed().as_millis();
        if ms >= self.warn_ms {
            log_line("WARN", "perf", &format!("{} took {}ms", self.label, ms));
        }
    }
}

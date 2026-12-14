//! Ayar dosyası koruması (issue #165): izlenen ayar dosyalarının SHA-256 hash'i
//! `settings-hashes.txt` içinde (`<dosyaadı>\t<hex>` satırları), son geçerli kopya
//! `last-good/<dosyaadı>` altında tutulur. AppHandle'sız, klasör yolu parametreli.
//!
//! Public API:
//! - [`TRACKED`]: izlenen dosya listesi (yeni dosya = tek satır).
//! - [`guarded_write`]: kilit altında tmp+rename ile yazar, hash + last-good günceller.
//! - [`check`]: [`CheckResult::Match`] | `Changed{..}` | `Untracked`. Saklı hash yoksa
//!   mevcut içerik güvenilir sayılır ([`trust_first_sight`]), soru açılmaz.
//! - [`accept`]: mevcut içeriği kabul eder. [`reject`]: last-good'u geri yazar.
//!
//! Komut/olay sözleşmesi (sonraki iş): olay `settings-external-change` `{file}`,
//! komutlar `settings_guard_pending`, `settings_guard_resolve(file, accept)`.

use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::fs;
use std::io;
use std::path::Path;
use std::sync::Mutex;

pub const HASH_FILE: &str = "settings-hashes.txt";
pub const LAST_GOOD_DIR: &str = "last-good";
/// İzlenen ayar dosyaları.
pub const TRACKED: &[&str] = &["agents.toml", "app-panel-apps.json"];

static GUARD: Mutex<()> = Mutex::new(());

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum CheckResult {
    Match,
    Changed { stored: String, current: String },
    Untracked,
}

fn lock() -> std::sync::MutexGuard<'static, ()> {
    GUARD.lock().unwrap_or_else(|e| e.into_inner())
}

fn hex(bytes: &[u8]) -> String {
    let mut h = Sha256::new();
    h.update(bytes);
    h.finalize().iter().map(|b| format!("{b:02x}")).collect()
}

fn is_hex_hash(s: &str) -> bool {
    s.len() == 64 && s.bytes().all(|b| b.is_ascii_hexdigit())
}

fn read_hashes(dir: &Path) -> HashMap<String, String> {
    let mut map = HashMap::new();
    let Ok(raw) = fs::read(dir.join(HASH_FILE)) else {
        return map;
    };
    for line in String::from_utf8_lossy(&raw).lines() {
        if let Some((name, h)) = line.split_once('\t') {
            let (name, h) = (name.trim(), h.trim());
            if !name.is_empty() && is_hex_hash(h) {
                map.insert(name.to_string(), h.to_ascii_lowercase());
            }
        }
    }
    map
}

fn write_atomic(path: &Path, bytes: &[u8]) -> io::Result<()> {
    if let Some(p) = path.parent() {
        fs::create_dir_all(p)?;
    }
    let mut tmp = path.as_os_str().to_owned();
    tmp.push(".tmp");
    fs::write(&tmp, bytes)?;
    fs::rename(&tmp, path)
}

fn set_hash(dir: &Path, file: &str, hash: &str) -> io::Result<()> {
    let mut map = read_hashes(dir);
    map.insert(file.to_string(), hash.to_string());
    let mut names: Vec<_> = map.keys().cloned().collect();
    names.sort();
    let out: String = names.iter().map(|n| format!("{n}\t{}\n", map[n])).collect();
    write_atomic(&dir.join(HASH_FILE), out.as_bytes())
}

fn remove_hash(dir: &Path, file: &str) -> io::Result<()> {
    let mut map = read_hashes(dir);
    if map.remove(file).is_none() {
        return Ok(());
    }
    let mut names: Vec<_> = map.keys().cloned().collect();
    names.sort();
    let out: String = names.iter().map(|n| format!("{n}\t{}\n", map[n])).collect();
    write_atomic(&dir.join(HASH_FILE), out.as_bytes())
}

/// Dosya adı izlenen kümede mi (kapsam dışı yollar korumasız yazılır).
pub fn is_tracked(file: &str) -> bool {
    TRACKED.contains(&file)
}

/// Changed ise son geçerli içerik (silinme dahil); değilse `None`.
pub fn last_good_if_changed(dir: &Path, file: &str) -> Option<Vec<u8>> {
    match check(dir, file) {
        CheckResult::Changed { .. } => fs::read(dir.join(LAST_GOOD_DIR).join(file)).ok(),
        _ => None,
    }
}

fn record(dir: &Path, file: &str, bytes: &[u8]) -> io::Result<()> {
    write_atomic(&dir.join(LAST_GOOD_DIR).join(file), bytes)?;
    set_hash(dir, file, &hex(bytes))
}

/// İlk görüş kararı: saklı hash yokken mevcut içerik güvenilir sayılır. Politika
/// değişirse yalnız bu fonksiyon değişir.
fn trust_first_sight(dir: &Path, file: &str, bytes: &[u8]) -> io::Result<()> {
    record(dir, file, bytes)
}

pub fn guarded_write(dir: &Path, file: &str, bytes: &[u8]) -> io::Result<()> {
    if matches!(check(dir, file), CheckResult::Changed { .. }) {
        eprintln!("[settings-guard] warning: overwriting pending external change in {file}");
    }
    let _g = lock();
    write_atomic(&dir.join(file), bytes)?;
    record(dir, file, bytes)
}

pub fn check(dir: &Path, file: &str) -> CheckResult {
    let _g = lock();
    if !TRACKED.contains(&file) && !read_hashes(dir).contains_key(file) {
        return CheckResult::Untracked;
    }
    let Ok(bytes) = fs::read(dir.join(file)) else {
        // Saklı hash varken dosya yok: silinme de dış değişikliktir (current boş).
        return match read_hashes(dir).get(file) {
            Some(s) => CheckResult::Changed { stored: s.clone(), current: String::new() },
            None => CheckResult::Untracked,
        };
    };
    let current = hex(&bytes);
    match read_hashes(dir).get(file) {
        None => {
            let _ = trust_first_sight(dir, file, &bytes);
            CheckResult::Match
        }
        Some(s) if *s == current => CheckResult::Match,
        Some(s) => CheckResult::Changed { stored: s.clone(), current },
    }
}

pub fn accept(dir: &Path, file: &str) -> io::Result<()> {
    let _g = lock();
    match fs::read(dir.join(file)) {
        Ok(bytes) => record(dir, file, &bytes),
        // Silinme kabul edildi: hash ve last-good kalkar.
        Err(e) if e.kind() == io::ErrorKind::NotFound => {
            let _ = fs::remove_file(dir.join(LAST_GOOD_DIR).join(file));
            remove_hash(dir, file)
        }
        Err(e) => Err(e),
    }
}

pub fn reject(dir: &Path, file: &str) -> io::Result<()> {
    let _g = lock();
    let good = fs::read(dir.join(LAST_GOOD_DIR).join(file))?;
    write_atomic(&dir.join(file), &good)
}

pub mod watch;
#[cfg(test)]
mod tests;

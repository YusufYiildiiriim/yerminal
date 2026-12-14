use super::*;
use std::fs;
use tempfile::tempdir;

const F: &str = "agents.toml";

#[test]
fn own_write_matches() {
    let d = tempdir().unwrap();
    guarded_write(d.path(), F, b"a = 1").unwrap();
    assert_eq!(check(d.path(), F), CheckResult::Match);
}

#[test]
fn external_change_detected() {
    let d = tempdir().unwrap();
    guarded_write(d.path(), F, b"a = 1").unwrap();
    fs::write(d.path().join(F), b"a = 2").unwrap();
    match check(d.path(), F) {
        CheckResult::Changed { .. } => {}
        other => panic!("beklenmeyen: {other:?}"),
    }
}

#[test]
fn accept_updates_hash_and_last_good() {
    let d = tempdir().unwrap();
    guarded_write(d.path(), F, b"a = 1").unwrap();
    fs::write(d.path().join(F), b"a = 2").unwrap();
    accept(d.path(), F).unwrap();
    assert_eq!(check(d.path(), F), CheckResult::Match);
    assert_eq!(fs::read(d.path().join("last-good").join(F)).unwrap(), b"a = 2");
}

#[test]
fn reject_restores_last_good() {
    let d = tempdir().unwrap();
    guarded_write(d.path(), F, b"a = 1").unwrap();
    fs::write(d.path().join(F), b"evil").unwrap();
    reject(d.path(), F).unwrap();
    assert_eq!(fs::read(d.path().join(F)).unwrap(), b"a = 1");
    assert_eq!(check(d.path(), F), CheckResult::Match);
}

#[test]
fn first_sight_is_trusted_silently() {
    let d = tempdir().unwrap();
    fs::write(d.path().join(F), b"a = 1").unwrap();
    assert_eq!(check(d.path(), F), CheckResult::Match);
    assert_eq!(fs::read(d.path().join("last-good").join(F)).unwrap(), b"a = 1");
    fs::write(d.path().join(F), b"a = 2").unwrap();
    assert!(matches!(check(d.path(), F), CheckResult::Changed { .. }));
}

#[test]
fn corrupt_hash_file_does_not_panic() {
    let d = tempdir().unwrap();
    fs::write(d.path().join(F), b"a = 1").unwrap();
    fs::write(d.path().join(HASH_FILE), b"\xff\xfe garbage\nagents.toml\n\t\nagents.toml\tzz\n").unwrap();
    // saklı hash geçersiz => ilk görüş gibi davranır, panik yok
    let _ = check(d.path(), F);
}

#[test]
fn untracked_file() {
    let d = tempdir().unwrap();
    fs::write(d.path().join("other.txt"), b"x").unwrap();
    assert_eq!(check(d.path(), "other.txt"), CheckResult::Untracked);
}

#[test]
fn deleted_file_is_changed_reject_restores() {
    let d = tempdir().unwrap();
    guarded_write(d.path(), F, b"a = 1").unwrap();
    fs::remove_file(d.path().join(F)).unwrap();
    assert!(matches!(check(d.path(), F), CheckResult::Changed { .. }));
    assert_eq!(last_good_if_changed(d.path(), F).unwrap(), b"a = 1");
    reject(d.path(), F).unwrap();
    assert_eq!(fs::read(d.path().join(F)).unwrap(), b"a = 1");
    assert_eq!(check(d.path(), F), CheckResult::Match);
}

#[test]
fn deleted_file_accept_forgets_it() {
    let d = tempdir().unwrap();
    guarded_write(d.path(), F, b"a = 1").unwrap();
    fs::remove_file(d.path().join(F)).unwrap();
    accept(d.path(), F).unwrap();
    assert_eq!(check(d.path(), F), CheckResult::Untracked);
    assert!(!d.path().join("last-good").join(F).exists());
    assert!(!fs::read_to_string(d.path().join(HASH_FILE)).unwrap().contains(F));
}

#[test]
fn scan_reports_cleared_when_app_saves_over_pending_change() {
    let d = tempdir().unwrap();
    let q = Mutex::new(Vec::new());
    guarded_write(d.path(), F, b"a = 1").unwrap();
    fs::write(d.path().join(F), b"evil").unwrap();
    let (added, cleared) = watch::scan_dir_diff(d.path(), &[F], &q);
    assert_eq!(added, vec![F.to_owned()]);
    assert!(cleared.is_empty());
    guarded_write(d.path(), F, b"a = 2").unwrap();
    let (added, cleared) = watch::scan_dir_diff(d.path(), &[F], &q);
    assert!(added.is_empty());
    assert_eq!(cleared, vec![F.to_owned()]);
    assert!(q.lock().unwrap().is_empty());
    assert!(watch::scan_dir_diff(d.path(), &[F], &q).1.is_empty());
}

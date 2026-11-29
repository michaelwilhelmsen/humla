//! The macOS Keychain or the Windows Credential Manager: Humla's one service,
//! and the cache in front of it.
//!
//! Every secret Humla keeps — each provider's API key, the webhook endpoint
//! (#213), the cloud credentials — is an account under [`SERVICE`]. Reads go
//! through [`Cache`] so a session prompts the Keychain at most once per
//! account: without it, a signed build whose ACL the user hasn't trusted yet
//! would prompt on every read.
//!
//! Keyed by Keychain account rather than by whatever names the secret, so two
//! callers can't cache one account under two keys and disagree after a write.

use keyring_core::{Entry, Error};
use parking_lot::Mutex;
use std::collections::HashMap;
use std::sync::{Arc, LazyLock};

pub const SERVICE: &str = "no.humla.app";

/// What this session has read or written, per account. `None` is a cached
/// absence: a missing entry stays missing until this session writes one.
pub type Cache = Arc<Mutex<HashMap<&'static str, Option<String>>>>;

pub fn new_cache() -> Cache {
    Arc::new(Mutex::new(HashMap::new()))
}

/// keyring-core reads and writes through a process-wide store that has to be
/// set before the first entry is made. Elsewhere (Linux builds and tests) an
/// in-memory store stands in.
static STORE: LazyLock<Result<(), String>> = LazyLock::new(|| {
    #[cfg(target_os = "macos")]
    let store = apple_native_keyring_store::keychain::Store::new();
    #[cfg(windows)]
    let store = windows_native_keyring_store::Store::new();
    #[cfg(not(any(target_os = "macos", windows)))]
    let store = keyring_core::mock::Store::new();
    keyring_core::set_default_store(store.map_err(|e| format!("keychain store: {e}"))?);
    Ok(())
});

pub fn entry(account: &str) -> Result<Entry, String> {
    STORE.clone()?;
    Entry::new(SERVICE, account).map_err(|e| format!("keychain entry: {e}"))
}

/// Read `account`, from the cache when this session already has. A missing or
/// blank entry reads as `None`.
pub fn read(cache: &Cache, account: &'static str) -> Result<Option<String>, String> {
    read_or(cache, account, |_| Ok(None))
}

/// [`read`], with `on_missing` deciding what an absent entry means on a cache
/// miss — the OpenAI key's migration out of its pre-Keychain SQLite row is the
/// one caller that needs it. Its answer is cached like any other.
pub fn read_or(
    cache: &Cache,
    account: &'static str,
    on_missing: impl FnOnce(&Entry) -> Result<Option<String>, String>,
) -> Result<Option<String>, String> {
    if let Some(cached) = cache.lock().get(account).cloned() {
        return Ok(cached);
    }
    let entry = entry(account)?;
    let value = match get(&entry, account) {
        Ok(s) => non_blank(&s),
        Err(Error::NoEntry) => on_missing(&entry)?,
        Err(e) => return Err(format!("keychain read: {e}")),
    };
    cache.lock().insert(account, value.clone());
    Ok(value)
}

/// Store `value` under `account`, or delete the entry when it is `None` or
/// blank. The cache follows, so the next read returns it without a prompt.
pub fn write(cache: &Cache, account: &'static str, value: Option<&str>) -> Result<(), String> {
    let value = value.and_then(non_blank);
    let entry = entry(account)?;
    match &value {
        Some(v) => set(&entry, account, v)?,
        None => delete(&entry, account)?,
    }
    cache.lock().insert(account, value);
    Ok(())
}

/// The Windows Credential Manager holds at most 2560 bytes of UTF-16 per
/// entry, so a longer secret is split across `<account>.part<gen>.<i>` entries
/// and the account itself names the generation and how many there are. A write
/// lands a new generation before the account points at it, so a failure part
/// way leaves the old secret readable.
const PART_UNITS: Option<usize> = if cfg!(windows) { Some(1200) } else { None };
const PARTS_MARK: &str = "\u{1}humla-parts:";

fn part_account(account: &str, generation: u32, i: usize) -> String {
    format!("{account}.part{generation}.{i}")
}

fn parts_mark(generation: u32, count: usize) -> String {
    format!("{PARTS_MARK}{generation}:{count}")
}

/// `value` cut into pieces of at most `units` UTF-16 code units each.
fn split_units(value: &str, units: usize) -> Vec<String> {
    let mut parts = vec![String::new()];
    let mut len = 0;
    for c in value.chars() {
        if len + c.len_utf16() > units {
            parts.push(String::new());
            len = 0;
        }
        len += c.len_utf16();
        parts.last_mut().unwrap().push(c);
    }
    parts
}

/// The generation and part count an account's mark names.
fn parts_of(stored: &str) -> Option<(u32, usize)> {
    let (generation, count) = stored.strip_prefix(PARTS_MARK)?.split_once(':')?;
    Some((generation.parse().ok()?, count.parse().ok()?))
}

/// Makes the entry for an account; the store's own in production.
type MakeEntry<'a> = &'a dyn Fn(&str) -> Result<Entry, Error>;

fn store_entry(account: &str) -> Result<Entry, Error> {
    Entry::new(SERVICE, account)
}

fn get(entry: &Entry, account: &str) -> Result<String, Error> {
    get_with(entry, account, &store_entry)
}

fn set(entry: &Entry, account: &str, value: &str) -> Result<(), String> {
    set_with(entry, account, value, &store_entry, PART_UNITS)
}

fn delete(entry: &Entry, account: &str) -> Result<(), String> {
    let old = current_parts(entry, PART_UNITS);
    match entry.delete_credential() {
        Ok(()) | Err(Error::NoEntry) => {}
        Err(e) => return Err(format!("keychain delete: {e}")),
    }
    if let Some((generation, n)) = old {
        delete_parts(account, generation, n, &store_entry);
    }
    Ok(())
}

fn get_with(entry: &Entry, account: &str, make: MakeEntry) -> Result<String, Error> {
    let stored = entry.get_password()?;
    let Some((generation, n)) = parts_of(&stored) else { return Ok(stored) };
    let mut value = String::new();
    for i in 0..n {
        value.push_str(&make(&part_account(account, generation, i))?.get_password()?);
    }
    Ok(value)
}

/// The parts the account points at now. Never read where secrets aren't split,
/// so macOS asks the Keychain nothing extra.
fn current_parts(entry: &Entry, units: Option<usize>) -> Option<(u32, usize)> {
    units?;
    entry.get_password().ok().as_deref().and_then(parts_of)
}

fn set_with(
    entry: &Entry,
    account: &str,
    value: &str,
    make: MakeEntry,
    units: Option<usize>,
) -> Result<(), String> {
    let fail = |e: Error| format!("keychain write: {e}");
    let old = current_parts(entry, units);
    match units.filter(|units| value.encode_utf16().count() > *units) {
        None => entry.set_password(value).map_err(fail)?,
        Some(units) => {
            let generation = old.map_or(0, |(g, _)| g.wrapping_add(1));
            let parts = split_units(value, units);
            for (i, part) in parts.iter().enumerate() {
                let written = make(&part_account(account, generation, i)).and_then(|e| e.set_password(part));
                if let Err(e) = written {
                    delete_parts(account, generation, i, make);
                    return Err(fail(e));
                }
            }
            if let Err(e) = entry.set_password(&parts_mark(generation, parts.len())) {
                delete_parts(account, generation, parts.len(), make);
                return Err(fail(e));
            }
        }
    }
    if let Some((generation, n)) = old {
        delete_parts(account, generation, n, make);
    }
    Ok(())
}

/// Best effort: a part left behind is unreachable, never read.
fn delete_parts(account: &str, generation: u32, count: usize, make: MakeEntry) {
    for i in 0..count {
        if let Ok(e) = make(&part_account(account, generation, i)) {
            let _ = e.delete_credential();
        }
    }
}

fn non_blank(s: &str) -> Option<String> {
    let t = s.trim();
    (!t.is_empty()).then(|| t.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_split_secret_joins_back_and_no_part_is_too_long() {
        let value = "é😀".repeat(700) + "tail";
        let parts = split_units(&value, 1200);
        assert!(parts.len() > 1);
        assert!(parts.iter().all(|p| p.encode_utf16().count() <= 1200));
        assert_eq!(parts.concat(), value);
    }

    #[test]
    fn only_the_mark_names_parts() {
        assert_eq!(parts_of(&parts_mark(4, 3)), Some((4, 3)));
        assert_eq!(parts_of("sk-humla-parts:4:3"), None);
        assert_eq!(parts_of(&format!("{PARTS_MARK}3")), None);
    }

    /// The split path, against an in-memory store of the test's own.
    #[test]
    fn a_long_secret_survives_rewrites_and_its_old_parts_go() {
        use keyring_core::api::CredentialStoreApi;
        let store = keyring_core::mock::Store::new().unwrap();
        let make = |a: &str| store.build(SERVICE, a, None);
        let account = "split-test";
        let entry = make(account).unwrap();
        let long = "x".repeat(3000);
        let longer = "y".repeat(2500);
        set_with(&entry, account, &long, &make, Some(1200)).unwrap();
        assert_eq!(get_with(&entry, account, &make).unwrap(), long);
        set_with(&entry, account, &longer, &make, Some(1200)).unwrap();
        assert_eq!(get_with(&entry, account, &make).unwrap(), longer);
        assert!(make(&part_account(account, 0, 0)).unwrap().get_password().is_err(), "generation 0 is gone");
        set_with(&entry, account, "short", &make, Some(1200)).unwrap();
        assert_eq!(get_with(&entry, account, &make).unwrap(), "short");
        assert!(make(&part_account(account, 1, 0)).unwrap().get_password().is_err(), "generation 1 is gone");
    }
}

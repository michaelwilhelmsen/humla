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
/// entry, so a longer secret is split across `<account>.partN` entries and the
/// account itself names how many there are.
const PART_UNITS: Option<usize> = if cfg!(windows) { Some(1200) } else { None };
const PARTS_MARK: &str = "\u{1}humla-parts:";

fn part_account(account: &str, i: usize) -> String {
    format!("{account}.part{i}")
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

fn parts_count(stored: &str) -> Option<usize> {
    stored.strip_prefix(PARTS_MARK)?.parse().ok()
}

fn get(entry: &Entry, account: &str) -> Result<String, Error> {
    let stored = entry.get_password()?;
    let Some(n) = parts_count(&stored) else { return Ok(stored) };
    let mut value = String::new();
    for i in 0..n {
        value.push_str(&Entry::new(SERVICE, &part_account(account, i))?.get_password()?);
    }
    Ok(value)
}

fn set(entry: &Entry, account: &str, value: &str) -> Result<(), String> {
    let fail = |e: Error| format!("keychain write: {e}");
    delete_parts(entry, account)?;
    match PART_UNITS.filter(|units| value.encode_utf16().count() > *units) {
        None => entry.set_password(value).map_err(fail),
        Some(units) => {
            let parts = split_units(value, units);
            for (i, part) in parts.iter().enumerate() {
                Entry::new(SERVICE, &part_account(account, i))
                    .and_then(|e| e.set_password(part))
                    .map_err(fail)?;
            }
            entry.set_password(&format!("{PARTS_MARK}{}", parts.len())).map_err(fail)
        }
    }
}

fn delete(entry: &Entry, account: &str) -> Result<(), String> {
    delete_parts(entry, account)?;
    match entry.delete_credential() {
        Ok(()) | Err(Error::NoEntry) => Ok(()),
        Err(e) => Err(format!("keychain delete: {e}")),
    }
}

fn delete_parts(entry: &Entry, account: &str) -> Result<(), String> {
    if PART_UNITS.is_none() {
        return Ok(());
    }
    let Some(n) = entry.get_password().ok().as_deref().and_then(parts_count) else { return Ok(()) };
    for i in 0..n {
        match Entry::new(SERVICE, &part_account(account, i)).and_then(|e| e.delete_credential()) {
            Ok(()) | Err(Error::NoEntry) => {}
            Err(e) => return Err(format!("keychain delete: {e}")),
        }
    }
    Ok(())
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
    fn only_the_mark_names_a_part_count() {
        assert_eq!(parts_count(&format!("{PARTS_MARK}3")), Some(3));
        assert_eq!(parts_count("sk-humla-parts:3"), None);
    }
}

//! API keys in the operating system's keychain (Windows Credential Manager, macOS Keychain,
//! Secret Service on Linux) under service `org.edudesk.desktop`, account `ai:<profile id>`.
//! Keys are write-only from the window: it can only learn whether one is set and its last four
//! characters. Where no keychain works, a key is kept in memory for this session only and the
//! teacher is told; a key is never written to a plain file.

use std::collections::HashMap;
use std::sync::{Mutex, MutexGuard};

use serde::Serialize;

const SERVICE: &str = "org.edudesk.desktop";

static SESSION: Mutex<Option<HashMap<String, String>>> = Mutex::new(None);

fn session() -> MutexGuard<'static, Option<HashMap<String, String>>> {
    SESSION.lock().unwrap_or_else(|p| p.into_inner())
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Storage {
    Keychain,
    /// Kept in memory until EduDesk closes (no keychain available).
    Session,
}

fn account(profile_id: &str) -> String {
    format!("ai:{profile_id}")
}

/// Tests and CI machines without a keychain service set `EDUDESK_KEYCHAIN=off`.
fn keychain_enabled() -> bool {
    std::env::var("EDUDESK_KEYCHAIN").map_or(true, |v| v != "off") && !cfg!(test)
}

fn entry(profile_id: &str) -> keyring::Result<keyring::Entry> {
    keyring::Entry::new(SERVICE, &account(profile_id))
}

/// Last four characters, for recognising a key.
pub fn hint(key: &str) -> String {
    let chars: Vec<char> = key.chars().collect();
    chars[chars.len().saturating_sub(4)..].iter().collect()
}

/// Store a key. Returns where it went.
pub fn set(profile_id: &str, key: &str) -> Storage {
    session()
        .get_or_insert_with(HashMap::new)
        .remove(profile_id);
    if keychain_enabled() {
        match entry(profile_id).and_then(|e| e.set_password(key)) {
            Ok(()) => return Storage::Keychain,
            Err(e) => {
                log::warn!("keychain unavailable, keeping the key for this session only: {e}")
            }
        }
    }
    session()
        .get_or_insert_with(HashMap::new)
        .insert(profile_id.to_string(), key.to_string());
    Storage::Session
}

pub fn get(profile_id: &str) -> Option<String> {
    if let Some(k) = session().as_ref().and_then(|m| m.get(profile_id)) {
        return Some(k.clone());
    }
    if !keychain_enabled() {
        return None;
    }
    match entry(profile_id).and_then(|e| e.get_password()) {
        Ok(k) => Some(k),
        Err(keyring::Error::NoEntry) => None,
        Err(e) => {
            log::warn!("could not read a key from the keychain: {e}");
            None
        }
    }
}

/// Where the key of a profile is, if it has one in memory (keychain lookups are left to `get`).
pub fn session_storage(profile_id: &str) -> Option<Storage> {
    session()
        .as_ref()
        .filter(|m| m.contains_key(profile_id))
        .map(|_| Storage::Session)
}

pub fn clear(profile_id: &str) {
    session()
        .get_or_insert_with(HashMap::new)
        .remove(profile_id);
    if keychain_enabled() {
        match entry(profile_id).and_then(|e| e.delete_credential()) {
            Ok(()) | Err(keyring::Error::NoEntry) => {}
            Err(e) => log::warn!("could not remove a key from the keychain: {e}"),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn session_keys_round_trip_and_hint() {
        assert_eq!(set("p_test_keys", "sk-abc-1234"), Storage::Session);
        assert_eq!(get("p_test_keys").as_deref(), Some("sk-abc-1234"));
        assert_eq!(hint("sk-abc-1234"), "1234");
        assert_eq!(hint("ab"), "ab");
        clear("p_test_keys");
        assert_eq!(get("p_test_keys"), None);
    }
}

//! The privacy lock: a passphrase that must be entered before student records can be read.
//!
//! Only Argon2id hashes of the passphrase and of a one-time recovery code are stored, in
//! `app_meta` (which the window cannot write). While locked, every student command is refused in
//! Rust, whatever the window does. The lock does not encrypt the database file; full-disk
//! encryption (BitLocker, FileVault, LUKS) protects the file itself (docs/adr/0007).

use argon2::password_hash::SaltString;
use argon2::{Argon2, PasswordHash, PasswordHasher, PasswordVerifier};
use rusqlite::Connection;
use serde::{Deserialize, Serialize};

use crate::error::{AppError, AppResult, invalid};
use crate::repo::{get_meta, set_meta};

const KEY: &str = "privacy_lock";
pub const MIN_PASSPHRASE: usize = 6;
/// Letters and digits that are hard to confuse with each other when copied by hand.
const RECOVERY_ALPHABET: &[u8] = b"ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

#[derive(Debug, Clone, Serialize, Deserialize)]
struct Stored {
    hash: String,
    recovery: String,
    idle_minutes: u32,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    pub enabled: bool,
    pub locked: bool,
    /// Lock again after this many minutes without use (0 = only at start and by hand).
    pub idle_minutes: u32,
}

fn random(n: usize) -> AppResult<Vec<u8>> {
    let mut b = vec![0u8; n];
    getrandom::fill(&mut b).map_err(|e| AppError::Unavailable(format!("no random source: {e}")))?;
    Ok(b)
}

fn hash(secret: &str) -> AppResult<String> {
    let salt = SaltString::encode_b64(&random(16)?)
        .map_err(|e| AppError::Unavailable(format!("could not make a salt: {e}")))?;
    Argon2::default()
        .hash_password(secret.as_bytes(), &salt)
        .map(|h| h.to_string())
        .map_err(|e| AppError::Unavailable(format!("could not hash the passphrase: {e}")))
}

fn matches(secret: &str, stored: &str) -> bool {
    PasswordHash::new(stored).is_ok_and(|h| {
        Argon2::default()
            .verify_password(secret.as_bytes(), &h)
            .is_ok()
    })
}

/// "ABCD-EFGH-JKLM-NPQR" → "ABCDEFGHJKLMNPQR"; case and separators do not matter.
fn normalise_code(s: &str) -> String {
    s.chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .map(|c| c.to_ascii_uppercase())
        .collect()
}

fn load(conn: &Connection) -> AppResult<Option<Stored>> {
    Ok(match get_meta(conn, KEY)? {
        Some(raw) => serde_json::from_str(&raw).ok(),
        None => None,
    })
}

pub fn enabled(conn: &Connection) -> AppResult<bool> {
    Ok(load(conn)?.is_some())
}

pub fn status(conn: &Connection, locked: bool) -> AppResult<Status> {
    let s = load(conn)?;
    Ok(Status {
        enabled: s.is_some(),
        locked: s.is_some() && locked,
        idle_minutes: s.map(|s| s.idle_minutes).unwrap_or(0),
    })
}

/// Turn the lock on (or change the passphrase). Returns the new recovery code, shown once.
pub fn enable(conn: &Connection, passphrase: &str, idle_minutes: u32) -> AppResult<String> {
    if passphrase.chars().count() < MIN_PASSPHRASE {
        return invalid(format!(
            "Use at least {MIN_PASSPHRASE} characters for the passphrase."
        ));
    }
    if idle_minutes > 240 {
        return invalid("Lock after at most 240 minutes without use.");
    }
    let code: String = random(16)?
        .iter()
        .map(|b| RECOVERY_ALPHABET[*b as usize % RECOVERY_ALPHABET.len()] as char)
        .collect();
    let stored = Stored {
        hash: hash(passphrase)?,
        recovery: hash(&code)?,
        idle_minutes,
    };
    set_meta(conn, KEY, &serde_json::to_string(&stored)?)?;
    Ok(code
        .as_bytes()
        .chunks(4)
        .map(|c| String::from_utf8_lossy(c).into_owned())
        .collect::<Vec<_>>()
        .join("-"))
}

pub fn disable(conn: &Connection) -> AppResult<()> {
    conn.execute("DELETE FROM app_meta WHERE key = ?1", [KEY])?;
    Ok(())
}

pub fn set_idle(conn: &Connection, idle_minutes: u32) -> AppResult<()> {
    let Some(mut s) = load(conn)? else {
        return invalid("The privacy lock is off.");
    };
    if idle_minutes > 240 {
        return invalid("Lock after at most 240 minutes without use.");
    }
    s.idle_minutes = idle_minutes;
    set_meta(conn, KEY, &serde_json::to_string(&s)?)
}

/// Whether `secret` is the passphrase or the recovery code. A used recovery code is spent: the
/// lock is turned off so the teacher sets a new passphrase.
pub fn check(conn: &Connection, secret: &str) -> AppResult<bool> {
    let Some(s) = load(conn)? else {
        return Ok(true);
    };
    if matches(secret, &s.hash) {
        return Ok(true);
    }
    let code = normalise_code(secret);
    if code.len() == 16 && matches(&code, &s.recovery) {
        disable(conn)?;
        log::warn!("privacy lock opened with the recovery code; the lock is now off");
        return Ok(true);
    }
    Ok(false)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn db() -> Connection {
        crate::ai::test_db()
    }

    #[test]
    fn passphrase_and_recovery_code_open_the_lock() {
        let c = db();
        assert!(!enabled(&c).unwrap());
        assert!(enable(&c, "short", 10).is_err());
        let code = enable(&c, "correct horse", 10).unwrap();
        assert_eq!(code.len(), 19);
        assert!(enabled(&c).unwrap());
        // Only hashes are stored.
        let raw = get_meta(&c, KEY).unwrap().unwrap();
        assert!(!raw.contains("correct horse") && !raw.contains(&code));
        assert!(!check(&c, "wrong").unwrap());
        assert!(check(&c, "correct horse").unwrap());
        assert!(enabled(&c).unwrap());
        // The recovery code works in any case and spacing, once, and turns the lock off.
        assert!(check(&c, &code.to_lowercase().replace('-', " ")).unwrap());
        assert!(!enabled(&c).unwrap());
    }

    #[test]
    fn status_and_idle_time() {
        let c = db();
        assert_eq!(
            status(&c, true).unwrap(),
            Status {
                enabled: false,
                locked: false,
                idle_minutes: 0
            }
        );
        enable(&c, "passphrase", 15).unwrap();
        set_idle(&c, 5).unwrap();
        assert!(set_idle(&c, 999).is_err());
        let s = status(&c, true).unwrap();
        assert!(s.enabled && s.locked && s.idle_minutes == 5);
        disable(&c).unwrap();
        assert!(!status(&c, true).unwrap().enabled);
    }
}

//! Building and signing a library, for whoever hosts one: `cargo run --example edlibrary` (see
//! docs/community-library.md). The same checks as EduDesk's run before anything is written.

use std::path::Path;

use base64::Engine;
use base64::engine::general_purpose::STANDARD as B64;
use ed25519_dalek::{Signer, SigningKey};
use serde_json::Value;
use sha2::{Digest, Sha256};

use super::{
    FORMAT, FORMAT_VERSION, INDEX_FILE, SIGNATURE_SUFFIX, SIGNED_PREFIX, SignatureFile,
    parse_index, verify_index,
};
use crate::archive::hex;

/// The file a library's author writes: `index.json` without sizes, hashes or the time.
pub const SOURCE_FILE: &str = "library.json";

fn signing_key(secret_b64: &str) -> Result<SigningKey, String> {
    let seed: [u8; 32] = B64
        .decode(secret_b64.trim())
        .ok()
        .and_then(|k| k.try_into().ok())
        .ok_or("the secret key is not a base64 ed25519 key")?;
    Ok(SigningKey::from_bytes(&seed))
}

/// `index.json.sig` for these exact index bytes.
pub fn sign_index(index: &[u8], secret_b64: &str) -> Result<Vec<u8>, String> {
    let key = signing_key(secret_b64)?;
    let mut message = SIGNED_PREFIX.to_vec();
    message.extend_from_slice(index);
    let file = SignatureFile {
        algorithm: "ed25519".into(),
        public_key: B64.encode(key.verifying_key().to_bytes()),
        signature: B64.encode(key.sign(&message).to_bytes()),
    };
    serde_json::to_vec_pretty(&file).map_err(|e| e.to_string())
}

/// Read `<dir>/library.json`, fill in each local file's size and SHA-256 and the time, check the
/// result as EduDesk would, then write `index.json` and `index.json.sig` beside it.
/// Entries whose `file` is an `https://` address must give `size` and `sha256` themselves.
pub fn build(dir: &Path, secret_b64: &str, now: &str) -> Result<String, String> {
    let src = dir.join(SOURCE_FILE);
    let raw = std::fs::read(&src).map_err(|e| format!("could not read {}: {e}", src.display()))?;
    let mut v: Value =
        serde_json::from_slice(&raw).map_err(|e| format!("{SOURCE_FILE} is not JSON: {e}"))?;
    let obj = v
        .as_object_mut()
        .ok_or(format!("{SOURCE_FILE} must hold a JSON object"))?;
    obj.insert("format".into(), FORMAT.into());
    obj.insert("formatVersion".into(), FORMAT_VERSION.into());
    obj.insert("updated".into(), now.into());
    let entries = obj
        .get_mut("entries")
        .and_then(Value::as_array_mut)
        .ok_or(format!("{SOURCE_FILE} has no \"entries\" list"))?;
    for e in entries.iter_mut() {
        let id = e
            .get("id")
            .and_then(Value::as_str)
            .unwrap_or("?")
            .to_string();
        let file = e
            .get("file")
            .and_then(Value::as_str)
            .ok_or(format!("entry {id} has no \"file\""))?
            .to_string();
        if file.contains("://") {
            continue;
        }
        if file.starts_with('/') || file.split('/').any(|p| p == ".." || p.is_empty()) {
            return Err(format!(
                "entry {id}: \"file\" must be a path inside the library folder, like files/x.edupkg"
            ));
        }
        let path = dir.join(&file);
        let bytes = std::fs::read(&path)
            .map_err(|err| format!("entry {id}: could not read {file}: {err}"))?;
        let m = e
            .as_object_mut()
            .ok_or(format!("entry {id} is not an object"))?;
        m.insert("size".into(), (bytes.len() as u64).into());
        m.insert("sha256".into(), hex(&Sha256::digest(&bytes)).into());
    }
    let mut index = serde_json::to_vec_pretty(&v).map_err(|e| e.to_string())?;
    index.push(b'\n');
    let parsed = parse_index(&index).map_err(|e| e.to_string())?;
    let sig = sign_index(&index, secret_b64)?;
    let key = verify_index(&index, &sig).map_err(|e| e.to_string())?;
    std::fs::write(dir.join(INDEX_FILE), &index).map_err(|e| e.to_string())?;
    std::fs::write(dir.join(format!("{INDEX_FILE}{SIGNATURE_SUFFIX}")), &sig)
        .map_err(|e| e.to_string())?;
    let count = |k: &str| parsed.entries.iter().filter(|e| e.kind == k).count();
    Ok(format!(
        "{}: {} package(s), {} plugin(s), signed, key fingerprint {}",
        parsed.name,
        count("package"),
        count("plugin"),
        crate::plugins::fingerprint(&key)
    ))
}

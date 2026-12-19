//! Packing and signing plugins, for plugin authors: `cargo run --example edplugin` (see
//! docs/plugins.md). The same checks as installing run before a file is written.

use std::collections::BTreeMap;
use std::io::Write;
use std::path::Path;

use base64::Engine;
use base64::engine::general_purpose::STANDARD as B64;
use ed25519_dalek::{Signer, SigningKey};

use super::{SIGNATURE, SignatureFile, check_bundle, fingerprint, read_folder, signed_message};

/// A new signing key: (secret, public), both base64. Keep the secret one private.
pub fn keygen() -> Result<(String, String), String> {
    let mut seed = [0u8; 32];
    getrandom::fill(&mut seed).map_err(|e| format!("no random numbers available: {e}"))?;
    let key = SigningKey::from_bytes(&seed);
    Ok((B64.encode(seed), B64.encode(key.verifying_key().to_bytes())))
}

/// The readable fingerprint of a public key, as EduDesk shows it.
pub fn key_fingerprint(public_b64: &str) -> String {
    fingerprint(public_b64)
}

/// Sign `files` (any old signature is dropped first) with the base64 secret key.
pub fn sign(files: &mut BTreeMap<String, Vec<u8>>, secret_b64: &str) -> Result<String, String> {
    files.remove(SIGNATURE);
    let seed: [u8; 32] = B64
        .decode(secret_b64.trim())
        .ok()
        .and_then(|k| k.try_into().ok())
        .ok_or("the secret key is not a base64 ed25519 key")?;
    let key = SigningKey::from_bytes(&seed);
    let sig = key.sign(&signed_message(files));
    let public = B64.encode(key.verifying_key().to_bytes());
    let file = SignatureFile {
        algorithm: "ed25519".into(),
        public_key: public.clone(),
        signature: B64.encode(sig.to_bytes()),
    };
    files.insert(
        SIGNATURE.into(),
        serde_json::to_vec_pretty(&file).map_err(|e| e.to_string())?,
    );
    Ok(public)
}

/// Pack the plugin folder `dir` into `out` (a `.edplugin` file), signed when a key is given.
/// Returns a one-line summary.
pub fn pack(dir: &Path, out: &Path, secret_b64: Option<&str>) -> Result<String, String> {
    let mut bundle = read_folder(dir).map_err(|e| e.to_string())?;
    bundle.files.remove(SIGNATURE);
    if let Some(k) = secret_b64 {
        sign(&mut bundle.files, k)?;
    }
    let skipped = bundle.skipped.clone();
    let checked = check_bundle(bundle).map_err(|e| e.to_string())?;
    let opts = zip::write::SimpleFileOptions::default()
        .compression_method(zip::CompressionMethod::Deflated);
    let mut w = zip::ZipWriter::new(std::fs::File::create(out).map_err(|e| e.to_string())?);
    for (path, bytes) in &checked.bundle.files {
        w.start_file(path.as_str(), opts)
            .map_err(|e| e.to_string())?;
        w.write_all(bytes).map_err(|e| e.to_string())?;
    }
    w.finish().map_err(|e| e.to_string())?;
    let m = &checked.manifest;
    let mut summary = format!(
        "{} {} ({}): {} file(s), {}",
        m.name,
        m.version,
        m.id,
        checked.bundle.files.len(),
        match &checked.trust.key {
            Some(k) => format!("signed, key fingerprint {}", fingerprint(k)),
            None => "not signed".into(),
        }
    );
    if !skipped.is_empty() {
        summary.push_str(&format!("; left out: {}", skipped.join(", ")));
    }
    Ok(summary)
}

//! Build and sign an EduDesk community library (docs/community-library.md).
//!
//!   cargo run --example edlibrary -- keygen <secret-key-file>
//!   cargo run --example edlibrary -- build <library-folder> --key <secret-key-file>

use std::path::PathBuf;
use std::process::ExitCode;

use edudesk_lib::{library_tool, plugin_tool};

fn usage() -> ExitCode {
    eprintln!(
        "usage:\n  edlibrary keygen <secret-key-file>\n  edlibrary build <library-folder> --key <secret-key-file>"
    );
    ExitCode::from(2)
}

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    match args
        .iter()
        .map(String::as_str)
        .collect::<Vec<_>>()
        .as_slice()
    {
        ["keygen", file] => {
            let path = PathBuf::from(file);
            if path.exists() {
                eprintln!(
                    "{file} already exists; choose another name (a key is never overwritten)"
                );
                return ExitCode::FAILURE;
            }
            match plugin_tool::keygen() {
                Ok((secret, public)) => {
                    if let Err(e) = std::fs::write(&path, format!("{secret}\n")) {
                        eprintln!("could not write {file}: {e}");
                        return ExitCode::FAILURE;
                    }
                    println!("secret key written to {file}: keep it private and backed up");
                    println!("public key:  {public}");
                    println!("fingerprint: {}", plugin_tool::key_fingerprint(&public));
                    ExitCode::SUCCESS
                }
                Err(e) => {
                    eprintln!("{e}");
                    ExitCode::FAILURE
                }
            }
        }
        ["build", dir, "--key", file] => {
            let key = match std::fs::read_to_string(file) {
                Ok(k) => k,
                Err(e) => {
                    eprintln!("could not read {file}: {e}");
                    return ExitCode::FAILURE;
                }
            };
            let now = chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, true);
            match library_tool::build(&PathBuf::from(dir), &key, &now) {
                Ok(summary) => {
                    println!("{summary}");
                    println!("upload index.json, index.json.sig and the files to the same folder");
                    ExitCode::SUCCESS
                }
                Err(e) => {
                    eprintln!("{e}");
                    ExitCode::FAILURE
                }
            }
        }
        _ => usage(),
    }
}

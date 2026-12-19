//! Pack and sign EduDesk plugins (docs/plugins.md).
//!
//!   cargo run --example edplugin -- keygen <secret-key-file>
//!   cargo run --example edplugin -- pack <plugin-folder> <out.edplugin> [--key <secret-key-file>]

use std::path::PathBuf;
use std::process::ExitCode;

use edudesk_lib::plugin_tool;

fn usage() -> ExitCode {
    eprintln!(
        "usage:\n  edplugin keygen <secret-key-file>\n  edplugin pack <plugin-folder> <out.edplugin> [--key <secret-key-file>]"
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
        ["pack", dir, out, rest @ ..] => {
            let key = match rest {
                [] => None,
                ["--key", file] => match std::fs::read_to_string(file) {
                    Ok(k) => Some(k),
                    Err(e) => {
                        eprintln!("could not read {file}: {e}");
                        return ExitCode::FAILURE;
                    }
                },
                _ => return usage(),
            };
            match plugin_tool::pack(&PathBuf::from(dir), &PathBuf::from(out), key.as_deref()) {
                Ok(summary) => {
                    println!("{out}: {summary}");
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

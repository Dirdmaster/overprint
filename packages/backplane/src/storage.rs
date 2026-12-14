//! Confined PCB/sidecar persistence. The host resolves canonical hardware roots first.
use crate::storage::platform::OpenOptionsExt;
use crate::{Failure, Result, BAD, CONFLICT, FORBIDDEN, LARGE, MISSING};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    fs::{self, OpenOptions},
    io::{self, Read, Write},
    path::{Path, PathBuf},
};
pub const PCB_LIMIT: u64 = 25 << 20;
pub const ART_LIMIT: u64 = 20 << 20;
const SCAN_LIMIT: usize = 10_000;
pub fn io_error(error: io::Error) -> Failure {
    match error.kind() {
        io::ErrorKind::NotFound => Failure(MISSING, "The board or artwork file is missing."),
        io::ErrorKind::PermissionDenied => Failure(FORBIDDEN, "The hub cannot access this file."),
        _ => Failure(
            "500 Internal Server Error",
            "The hub could not read or write the artwork files.",
        ),
    }
}
pub fn key(namespace: &Path, root: &Path, rel: &str) -> Result<String> {
    let root = platform::canonicalize(root).map_err(io_error)?;
    let path = checked_file(&root, rel, false)?;
    if !rel.ends_with(".kicad_pcb") {
        return Err(Failure(BAD, "Choose a KiCad PCB."));
    }
    Ok(format!("{}:{}", namespace.display(), path.display()))
}
fn plain_name(n: &str) -> bool {
    !n.is_empty()
        && n != "."
        && n != ".."
        && !n.starts_with('.')
        && !n.contains(['/', '\\', '\0', '\n', '\t', '\r'])
        && n.len() <= 255
}
const ZIP_RULES: &[&str] = &[
    "*.pem",
    "*.key",
    "=id_rsa",
    "=id_ed25519",
    "=.git-credentials",
    "=.netrc",
    "=.npmrc",
    "=.ssh",
    "=.aws",
    "=.gnupg",
    "=.config",
    "=.codex",
    "=.claude",
    "=.backplane-bend",
    "=secrets",
    "=vault",
    "=credentials",
    "=auth.json",
    "=token",
    "=.git",
    "=node_modules",
    "=.ds_store",
    "=__pycache__",
    "=.env",
    "^.env.",
    "*-backups",
    "*.lck",
    "^_autosave-",
    "/.backplane/history.git",
    "/.backplane/worktrees",
];
fn zip_skip(p: &str) -> bool {
    let l = p.to_lowercase();
    let last = l.rsplit('/').next().unwrap_or("");
    ZIP_RULES.iter().any(|r| {
        let (k, t) = r.split_at(1);
        match k {
            "=" => last == t,
            "*" => last.ends_with(t),
            "^" => last.starts_with(t),
            _ => l == t,
        }
    })
}
pub fn digest(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

fn visible(name: &str) -> bool {
    plain_name(name)
        && !name.chars().any(|c| c.is_control() || c == ':')
        && !name.ends_with([' ', '.'])
        && !zip_skip(name)
}

pub fn checked_file(root: &Path, rel: &str, missing: bool) -> Result<PathBuf> {
    let mut path = root.to_path_buf();
    let mut parts = rel.split('/').peekable();
    while let Some(part) = parts.next() {
        if !visible(part) {
            return Err(Failure(FORBIDDEN, "Invalid board path."));
        }
        path.push(part);
        let leaf = parts.peek().is_none();
        match fs::symlink_metadata(&path) {
            Ok(m) if (leaf && m.is_file()) || (!leaf && m.is_dir()) => {
                let resolved = platform::canonicalize(&path).map_err(io_error)?;
                if !resolved.starts_with(root) {
                    return Err(Failure(FORBIDDEN, "The path leaves this thread's folder."));
                }
            }
            Ok(_) => {
                return Err(Failure(
                    FORBIDDEN,
                    "Overprint opens regular files and folders only.",
                ))
            }
            Err(e) if leaf && missing && e.kind() == io::ErrorKind::NotFound => {}
            Err(e) => return Err(io_error(e)),
        }
    }
    Ok(path)
}

pub fn read(path: &Path, limit: u64, missing: bool) -> Result<Option<Vec<u8>>> {
    let file = OpenOptions::new()
        .read(true)
        .custom_flags(platform::O_NOFOLLOW | platform::O_NONBLOCK)
        .open(path);
    let file = match file {
        Ok(file) => file,
        Err(e) if missing && e.kind() == io::ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(io_error(e)),
    };
    let meta = file.metadata().map_err(io_error)?;
    if !meta.is_file() {
        return Err(Failure(FORBIDDEN, "Overprint opens regular files only."));
    }
    if meta.len() > limit {
        return Err(Failure(LARGE, "This file exceeds the supported size."));
    }
    let mut bytes = Vec::new();
    file.take(limit + 1)
        .read_to_end(&mut bytes)
        .map_err(io_error)?;
    if bytes.len() as u64 > limit {
        return Err(Failure(LARGE, "This file exceeds the supported size."));
    }
    Ok(Some(bytes))
}

fn scan(
    dir: &Path,
    prefix: &str,
    depth: usize,
    remaining: &mut usize,
    boards: &mut Vec<String>,
) -> io::Result<()> {
    for entry in fs::read_dir(dir)? {
        if *remaining == 0 {
            break;
        }
        *remaining -= 1;
        let entry = entry?;
        let name = entry.file_name();
        let Some(name) = name.to_str().filter(|n| visible(n)) else {
            continue;
        };
        let Ok(ty) = entry.file_type() else { continue };
        let rel = format!("{prefix}{name}");
        if ty.is_file() && name.ends_with(".kicad_pcb") {
            boards.push(rel);
        } else if ty.is_dir() && depth < 8 && !matches!(name, "dist" | "build" | "target") {
            let _ = scan(
                &entry.path(),
                &format!("{rel}/"),
                depth + 1,
                remaining,
                boards,
            );
        }
    }
    Ok(())
}

struct SaveLock(PathBuf);
impl Drop for SaveLock {
    fn drop(&mut self) {
        let _ = fs::remove_file(self.0.join("artwork"));
        let _ = fs::remove_dir(&self.0);
    }
}

pub fn operation(root: &Path, input: &Value) -> Result<Value> {
    let root = platform::canonicalize(root).map_err(io_error)?;
    let op = input["op"].as_str().unwrap_or("");
    if op == "list" {
        let mut boards = Vec::new();
        let mut remaining = SCAN_LIMIT;
        scan(&root, "", 0, &mut remaining, &mut boards).map_err(io_error)?;
        boards.sort();
        return Ok(json!({"ok":true,"boards":boards,"truncated":remaining==0}));
    }
    if !matches!(op, "open" | "save") {
        return Err(Failure(BAD, "Unknown Overprint operation."));
    }
    let rel = input["path"].as_str().unwrap_or("");
    let stem = rel
        .strip_suffix(".kicad_pcb")
        .ok_or(Failure(BAD, "Choose a KiCad PCB."))?;
    let sidecar = format!("{stem}.overprint");
    let pcb = checked_file(&root, rel, false)?;
    let art = checked_file(&root, &sidecar, true)?;
    let source = || {
        read(&checked_file(&root, rel, false)?, PCB_LIMIT, false)?
            .ok_or(Failure(MISSING, "The PCB is missing."))
    };
    let saved = || read(&checked_file(&root, &sidecar, true)?, ART_LIMIT, true);
    if op == "open" {
        let bytes = source()?;
        let hash = digest(&bytes);
        let source =
            String::from_utf8(bytes).map_err(|_| Failure(BAD, "The PCB is not UTF-8 text."))?;
        let previous = saved()?;
        let revision = previous.as_deref().map(digest);
        let document = previous
            .as_deref()
            .map(serde_json::from_slice::<Value>)
            .transpose()
            .map_err(|_| Failure(BAD, "The saved Overprint document is not valid JSON."))?;
        return Ok(
            json!({"ok":true,"path":rel,"file":sidecar,"source":source,"sourceHash":hash,"revision":revision,"document":document}),
        );
    }
    let doc = &input["document"];
    if doc["version"].as_u64() != Some(1)
        || !doc["board"].is_object()
        || !doc["artwork"].is_array()
        || !matches!(doc["side"].as_str(), Some("front" | "back"))
    {
        return Err(Failure(BAD, "Invalid Overprint document."));
    }
    let bytes = serde_json::to_vec(doc).map_err(|_| Failure(BAD, "Invalid Overprint document."))?;
    if bytes.len() as u64 > ART_LIMIT {
        return Err(Failure(LARGE, "Artwork documents are limited to 20 MB."));
    }

    let parent = pcb.parent().expect("validated project file");
    let lock = parent.join(format!(
        "{}.lock",
        art.file_name().unwrap().to_string_lossy()
    ));
    fs::create_dir(&lock).map_err(|e| {
        if e.kind() == io::ErrorKind::AlreadyExists {
            Failure(CONFLICT, "Another save is in progress. Retry shortly.")
        } else {
            io_error(e)
        }
    })?;
    let lock = SaveLock(lock);
    let temporary = lock.0.join("artwork");
    let mut file = OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(0o600)
        .open(&temporary)
        .map_err(io_error)?;
    file.write_all(&bytes)
        .and_then(|_| file.sync_all())
        .map_err(io_error)?;
    drop(file);
    // Both preconditions are checked under the same lock used by Bend, immediately before replacement.
    if input["sourceHash"].as_str() != Some(digest(&source()?).as_str()) {
        return Err(Failure(
            CONFLICT,
            "The PCB changed. Refresh the board before saving.",
        ));
    }
    let revision = saved()?.as_deref().map(digest);
    if input.get("revision") != Some(&json!(revision)) {
        return Err(Failure(
            CONFLICT,
            "Artwork changed in another session. Download your edits before reopening.",
        ));
    }
    platform::rename(&temporary, &checked_file(&root, &sidecar, true)?).map_err(io_error)?;
    // The rename has committed. Don't report a failed write if this platform cannot flush directories.
    let _ = platform::sync_dir(parent);
    Ok(json!({"ok":true,"file":sidecar,"revision":digest(&bytes)}))
}

mod platform;

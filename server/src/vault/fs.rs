use std::fs;
use std::io;
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

use serde::Serialize;
use sha2::{Digest, Sha256};

use super::path_guard::{
    ensure_inside, is_canvas_path, resolve_dir, resolve_existing_note_or_canvas,
    resolve_note_or_canvas_for_write, validate_relative, PathError,
};

static TMP_COUNTER: AtomicU64 = AtomicU64::new(0);

#[derive(Debug, Clone, Serialize)]
pub struct FileEntry {
    pub name: String,
    pub path: String,
    pub kind: FileKind,
}

#[derive(Debug, Clone, Copy, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum FileKind {
    Folder,
    Note,
    Attachment,
    Canvas,
}

/// Strict MIME mapping for the image types Topaz can safely serve inline.
pub fn image_mime(path: &str) -> Option<&'static str> {
    let extension = Path::new(path)
        .extension()
        .and_then(|ext| ext.to_str())?
        .to_ascii_lowercase();
    match extension.as_str() {
        "png" => Some("image/png"),
        "jpg" | "jpeg" => Some("image/jpeg"),
        "gif" => Some("image/gif"),
        "webp" => Some("image/webp"),
        "avif" => Some("image/avif"),
        _ => None,
    }
}

pub fn list_children(root: &Path, rel: &str) -> Result<Vec<FileEntry>, PathError> {
    let dir = resolve_dir(root, rel)?;
    let mut entries = Vec::new();
    for entry in fs::read_dir(&dir)? {
        let entry = entry?;
        let name = entry.file_name().to_string_lossy().into_owned();
        if name.starts_with('.') {
            continue;
        }
        let file_type = entry.file_type()?;
        if file_type.is_symlink() {
            continue;
        }
        let child_rel = if rel.is_empty() {
            name.clone()
        } else {
            format!("{}/{}", rel.trim_end_matches('/'), name)
        };
        if file_type.is_dir() {
            entries.push(FileEntry {
                name,
                path: child_rel,
                kind: FileKind::Folder,
            });
        } else if file_type.is_file() && is_markdown(&name) {
            entries.push(FileEntry {
                name,
                path: child_rel,
                kind: FileKind::Note,
            });
        } else if file_type.is_file() && is_canvas(&name) {
            entries.push(FileEntry {
                name,
                path: child_rel,
                kind: FileKind::Canvas,
            });
        } else if file_type.is_file() && image_mime(&name).is_some() {
            entries.push(FileEntry {
                name,
                path: child_rel,
                kind: FileKind::Attachment,
            });
        }
    }
    entries.sort_by(|a, b| {
        let rank = |kind: FileKind| match kind {
            FileKind::Folder => 0,
            FileKind::Note | FileKind::Attachment | FileKind::Canvas => 1,
        };
        rank(a.kind)
            .cmp(&rank(b.kind))
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });
    Ok(entries)
}

pub fn is_markdown(name: &str) -> bool {
    Path::new(name)
        .extension()
        .and_then(|ext| ext.to_str())
        .is_some_and(|ext| ext.eq_ignore_ascii_case("md"))
}

pub fn is_canvas(name: &str) -> bool {
    Path::new(name)
        .extension()
        .and_then(|ext| ext.to_str())
        .is_some_and(|ext| ext.eq_ignore_ascii_case("canvas"))
}

pub fn content_hash(bytes: &[u8]) -> String {
    hex::encode(Sha256::digest(bytes))
}

pub fn mtime_millis(meta: &fs::Metadata) -> i64 {
    meta.modified()
        .ok()
        .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
        .map(|dur| dur.as_millis() as i64)
        .unwrap_or(0)
}

/// Write atomically via a temp file in the same directory, then rename.
pub fn atomic_write(path: &Path, content: &[u8]) -> io::Result<()> {
    let dir = path.parent().ok_or_else(|| {
        io::Error::new(io::ErrorKind::InvalidInput, "note has no parent directory")
    })?;
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|dur| dur.as_nanos())
        .unwrap_or(0);
    let counter = TMP_COUNTER.fetch_add(1, Ordering::Relaxed);
    let tmp = dir.join(format!(
        ".topaz-tmp-{}-{nanos}-{counter}",
        std::process::id()
    ));
    let write_result = fs::write(&tmp, content).and_then(|_| fs::rename(&tmp, path));
    if write_result.is_err() {
        let _ = fs::remove_file(&tmp);
    }
    write_result
}

fn validate_folder_relative(rel: &str) -> Result<PathBuf, PathError> {
    let relative = validate_relative(rel)?;
    for component in relative.components() {
        let Component::Normal(part) = component else {
            return Err(PathError::InvalidPath);
        };
        let Some(name) = part.to_str() else {
            return Err(PathError::InvalidPath);
        };
        if name.starts_with('.') || name.ends_with('.') {
            return Err(PathError::InvalidPath);
        }
        if name
            .chars()
            .any(|c| c.is_control() || matches!(c, '<' | '>' | ':' | '"' | '|' | '?' | '*'))
        {
            return Err(PathError::InvalidPath);
        }
    }
    Ok(relative)
}

/// Collect every file path inside `rel_dir` recursively (dot entries and
/// symlinks skipped, unix-style relative paths).
pub fn collect_file_paths(root: &Path, rel_dir: &str) -> Result<Vec<String>, PathError> {
    fn walk(dir: &Path, prefix: &str, out: &mut Vec<String>) {
        let Ok(entries) = fs::read_dir(dir) else {
            return;
        };
        let mut items: Vec<_> = entries.flatten().collect();
        items.sort_by_key(|entry| entry.file_name());
        for entry in items {
            let name = entry.file_name().to_string_lossy().into_owned();
            if name.starts_with('.') {
                continue;
            }
            let Ok(file_type) = entry.file_type() else {
                continue;
            };
            if file_type.is_symlink() {
                continue;
            }
            let rel = if prefix.is_empty() {
                name.clone()
            } else {
                format!("{prefix}/{name}")
            };
            if file_type.is_dir() {
                walk(&entry.path(), &rel, out);
            } else if file_type.is_file() {
                out.push(rel);
            }
        }
    }

    let dir = resolve_dir(root, rel_dir)?;
    let base = rel_dir.trim_matches('/');
    let mut out = Vec::new();
    walk(&dir, base, &mut out);
    out.sort();
    Ok(out)
}

/// Rename a folder in place (same parent directory), atomically inside the vault.
pub fn rename_folder(root: &Path, from: &str, to: &str) -> Result<String, PathError> {
    let from_rel = validate_folder_relative(from)?;
    let to_rel = validate_folder_relative(to)?;
    // Renames stay in the same parent so a folder can never be moved into itself.
    if from_rel.parent() != to_rel.parent() || from_rel == to_rel {
        return Err(PathError::InvalidPath);
    }
    let canonical_root = fs::canonicalize(root)?;
    let from_candidate = canonical_root.join(&from_rel);
    let meta = match fs::symlink_metadata(&from_candidate) {
        Ok(meta) => meta,
        Err(err) if err.kind() == io::ErrorKind::NotFound => return Err(PathError::NotFound),
        Err(err) => return Err(err.into()),
    };
    if meta.file_type().is_symlink() {
        return Err(PathError::NotDirectory);
    }
    if !meta.is_dir() {
        return Err(PathError::NotDirectory);
    }
    let from_canonical = ensure_inside(&canonical_root, &from_candidate)?;
    let target_name = to_rel.file_name().ok_or(PathError::InvalidPath)?;
    let parent = from_canonical.parent().ok_or(PathError::InvalidPath)?;
    let to_target = parent.join(target_name);
    match fs::symlink_metadata(&to_target) {
        Ok(_) => return Err(PathError::AlreadyExists),
        Err(err) if err.kind() == io::ErrorKind::NotFound => {}
        Err(err) => return Err(err.into()),
    }
    fs::rename(&from_canonical, &to_target)?;
    Ok(to_rel.to_string_lossy().replace('\\', "/"))
}

/// Create a folder (and any missing parent folders) inside the vault.
pub fn create_folder(root: &Path, rel: &str) -> Result<String, PathError> {
    let relative = validate_folder_relative(rel)?;
    let canonical_root = fs::canonicalize(root)?;
    let components: Vec<_> = relative.components().collect();
    let (last, parents) = components.split_last().ok_or(PathError::Empty)?;

    let mut current = canonical_root.clone();
    for dir in parents {
        let Component::Normal(name) = dir else {
            return Err(PathError::InvalidPath);
        };
        let next = current.join(name);
        match fs::symlink_metadata(&next) {
            Ok(_) => {
                let canonical = ensure_inside(&canonical_root, &fs::canonicalize(&next)?)?;
                if !canonical.is_dir() {
                    return Err(PathError::NotDirectory);
                }
                current = canonical;
            }
            Err(err) if err.kind() == io::ErrorKind::NotFound => {
                match fs::create_dir(&next) {
                    Ok(()) => {}
                    Err(create_err) if create_err.kind() == io::ErrorKind::AlreadyExists => {}
                    Err(create_err) => return Err(create_err.into()),
                }
                let canonical = ensure_inside(&canonical_root, &fs::canonicalize(&next)?)?;
                if !canonical.is_dir() {
                    return Err(PathError::NotDirectory);
                }
                current = canonical;
            }
            Err(err) => return Err(err.into()),
        }
    }

    let Component::Normal(name) = last else {
        return Err(PathError::InvalidPath);
    };
    let target = current.join(name);
    match fs::symlink_metadata(&target) {
        Ok(_) => return Err(PathError::AlreadyExists),
        Err(err) if err.kind() == io::ErrorKind::NotFound => {}
        Err(err) => return Err(err.into()),
    }
    match fs::create_dir(&target) {
        Ok(()) => {}
        Err(err) if err.kind() == io::ErrorKind::AlreadyExists => {
            return Err(PathError::AlreadyExists);
        }
        Err(err) => return Err(err.into()),
    }
    let canonical = ensure_inside(&canonical_root, &fs::canonicalize(&target)?)?;
    if !canonical.is_dir() {
        return Err(PathError::NotDirectory);
    }
    Ok(relative.to_string_lossy().replace('\\', "/"))
}

fn same_file_kind(from: &Path, to: &Path) -> bool {
    is_canvas_path(from) == is_canvas_path(to)
}

/// Move or rename a note or canvas atomically inside the vault.
pub fn move_note(root: &Path, from: &str, to: &str) -> Result<String, PathError> {
    let (from_rel, from_canonical) = resolve_existing_note_or_canvas(root, from)?;
    let (to_rel, to_target) = resolve_note_or_canvas_for_write(root, to)?;
    if !same_file_kind(&from_rel, &to_rel) {
        return Err(PathError::TypeMismatch);
    }
    if from_rel == to_rel {
        return Err(PathError::InvalidPath);
    }
    match fs::symlink_metadata(&to_target) {
        Ok(_) => return Err(PathError::AlreadyExists),
        Err(err) if err.kind() == io::ErrorKind::NotFound => {}
        Err(err) => return Err(err.into()),
    }
    fs::rename(&from_canonical, &to_target)?;
    Ok(to_rel.to_string_lossy().replace('\\', "/"))
}

/// Copy a note or canvas's bytes atomically into a new target inside the vault.
pub fn copy_note(root: &Path, from: &str, to: &str) -> Result<String, PathError> {
    let (from_rel, from_canonical) = resolve_existing_note_or_canvas(root, from)?;
    let (to_rel, to_target) = resolve_note_or_canvas_for_write(root, to)?;
    if !same_file_kind(&from_rel, &to_rel) {
        return Err(PathError::TypeMismatch);
    }
    match fs::symlink_metadata(&to_target) {
        Ok(_) => return Err(PathError::AlreadyExists),
        Err(err) if err.kind() == io::ErrorKind::NotFound => {}
        Err(err) => return Err(err.into()),
    }
    let bytes = fs::read(&from_canonical)?;
    atomic_write(&to_target, &bytes)?;
    Ok(to_rel.to_string_lossy().replace('\\', "/"))
}

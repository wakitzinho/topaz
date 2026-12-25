use std::fs;
use std::io;
use std::path::{Component, Path, PathBuf};

/// Errors produced while validating or resolving vault-relative paths.
#[derive(Debug, thiserror::Error)]
pub enum PathError {
    #[error("path is empty")]
    Empty,
    #[error("path must be relative and unix-style")]
    InvalidPath,
    #[error("path contains a parent segment")]
    ParentSegment,
    #[error("path contains a NUL byte")]
    NulByte,
    #[error("path escapes the vault")]
    OutsideVault,
    #[error("note paths must end with .md")]
    NotMarkdown,
    #[error("canvas paths must end with .canvas")]
    NotCanvas,
    #[error("cannot change a note into a canvas or vice versa")]
    TypeMismatch,
    #[error("target is not a directory")]
    NotDirectory,
    #[error("target is a directory")]
    IsDirectory,
    #[error("target already exists")]
    AlreadyExists,
    #[error("not found")]
    NotFound,
    #[error("path is not valid UTF-8")]
    NotUtf8,
    #[error(transparent)]
    Io(#[from] io::Error),
}

/// Validate a vault-relative path string without touching the filesystem.
pub fn validate_relative(path: &str) -> Result<PathBuf, PathError> {
    if path.is_empty() {
        return Err(PathError::Empty);
    }
    if path.contains('\0') {
        return Err(PathError::NulByte);
    }
    if path.starts_with('/') || path.contains('\\') {
        return Err(PathError::InvalidPath);
    }

    let mut result = PathBuf::new();
    for segment in path.split('/') {
        if segment.is_empty() || segment == "." {
            return Err(PathError::InvalidPath);
        }
        if segment == ".." {
            return Err(PathError::ParentSegment);
        }
        let mut components = Path::new(segment).components();
        match (components.next(), components.next()) {
            (Some(Component::Normal(part)), None) if part == segment => {
                result.push(part);
            }
            _ => return Err(PathError::InvalidPath),
        }
    }
    Ok(result)
}

pub fn ensure_markdown(rel: &Path) -> Result<(), PathError> {
    let is_md = rel
        .extension()
        .and_then(|ext| ext.to_str())
        .is_some_and(|ext| ext.eq_ignore_ascii_case("md"));
    if !is_md {
        return Err(PathError::NotMarkdown);
    }
    Ok(())
}

pub fn ensure_canvas(rel: &Path) -> Result<(), PathError> {
    let is_canvas = rel
        .extension()
        .and_then(|ext| ext.to_str())
        .is_some_and(|ext| ext.eq_ignore_ascii_case("canvas"));
    if !is_canvas {
        return Err(PathError::NotCanvas);
    }
    Ok(())
}

/// Whether a path carries either extension accepted by the generic file
/// operations (move / copy / delete): markdown notes and canvases.
pub fn ensure_note_or_canvas(rel: &Path) -> Result<(), PathError> {
    if ensure_markdown(rel).is_ok() || ensure_canvas(rel).is_ok() {
        Ok(())
    } else {
        Err(PathError::NotMarkdown)
    }
}

pub fn is_canvas_path(rel: &Path) -> bool {
    ensure_canvas(rel).is_ok()
}

pub(super) fn ensure_inside(canonical_root: &Path, candidate: &Path) -> Result<PathBuf, PathError> {
    let canonical = fs::canonicalize(candidate)?;
    if !canonical.starts_with(canonical_root) {
        return Err(PathError::OutsideVault);
    }
    Ok(canonical)
}

/// Resolve an existing directory (empty path means the vault root).
pub fn resolve_dir(root: &Path, rel: &str) -> Result<PathBuf, PathError> {
    let canonical_root = fs::canonicalize(root)?;
    if rel.is_empty() {
        return Ok(canonical_root);
    }
    let relative = validate_relative(rel)?;
    let candidate = canonical_root.join(relative);
    let canonical = match fs::canonicalize(&candidate) {
        Ok(path) => ensure_inside(&canonical_root, &path)?,
        Err(err) if err.kind() == io::ErrorKind::NotFound => return Err(PathError::NotFound),
        Err(err) => return Err(PathError::Io(err)),
    };
    if !canonical.is_dir() {
        return Err(PathError::NotDirectory);
    }
    Ok(canonical)
}

fn resolve_existing(root: &Path, relative: &Path) -> Result<(PathBuf, PathBuf), PathError> {
    let canonical_root = fs::canonicalize(root)?;
    let candidate = canonical_root.join(relative);
    let canonical = match fs::canonicalize(&candidate) {
        Ok(path) => ensure_inside(&canonical_root, &path)?,
        Err(err) if err.kind() == io::ErrorKind::NotFound => return Err(PathError::NotFound),
        Err(err) => return Err(PathError::Io(err)),
    };
    if canonical.is_dir() {
        return Err(PathError::IsDirectory);
    }
    Ok((relative.to_path_buf(), canonical))
}

/// Resolve an existing markdown note, following symlinks only inside the vault.
pub fn resolve_existing_note(root: &Path, rel: &str) -> Result<(PathBuf, PathBuf), PathError> {
    let relative = validate_relative(rel)?;
    ensure_markdown(&relative)?;
    resolve_existing(root, &relative)
}

/// Resolve an existing `.canvas` file, following symlinks only inside the vault.
pub fn resolve_existing_canvas(root: &Path, rel: &str) -> Result<(PathBuf, PathBuf), PathError> {
    let relative = validate_relative(rel)?;
    ensure_canvas(&relative)?;
    resolve_existing(root, &relative)
}

/// Resolve an existing markdown note or `.canvas` file (for move/copy/delete).
pub fn resolve_existing_note_or_canvas(
    root: &Path,
    rel: &str,
) -> Result<(PathBuf, PathBuf), PathError> {
    let relative = validate_relative(rel)?;
    ensure_note_or_canvas(&relative)?;
    resolve_existing(root, &relative)
}

/// Resolve any existing file inside the vault.
pub fn resolve_existing_file(root: &Path, rel: &str) -> Result<(PathBuf, PathBuf), PathError> {
    let relative = validate_relative(rel)?;
    resolve_existing(root, &relative)
}

#[cfg(test)]
#[path = "path_guard_tests.rs"]
mod tests;

/// Resolve any file path for writing. Missing parent directories are created
/// one component at a time, verifying every existing ancestor stays inside the
/// vault and is not a symlink escaping it.
pub fn resolve_file_for_write(root: &Path, rel: &str) -> Result<(PathBuf, PathBuf), PathError> {
    let relative = validate_relative(rel)?;
    let canonical_root = fs::canonicalize(root)?;

    let mut current = canonical_root.clone();
    let components: Vec<_> = relative.components().collect();
    let (file_name, dirs) = components.split_last().expect("validated non-empty path");

    for dir in dirs {
        let name = match dir {
            Component::Normal(name) => name,
            _ => return Err(PathError::InvalidPath),
        };
        let next = current.join(name);
        match fs::symlink_metadata(&next) {
            Ok(_) => {
                let canonical = ensure_inside(&canonical_root, &next)?;
                if !canonical.is_dir() {
                    return Err(PathError::NotDirectory);
                }
                current = canonical;
            }
            Err(err) if err.kind() == io::ErrorKind::NotFound => {
                fs::create_dir(&next)?;
                current = ensure_inside(&canonical_root, &next)?;
            }
            Err(err) => return Err(PathError::Io(err)),
        }
    }

    let file_name = match file_name {
        Component::Normal(name) => name,
        _ => return Err(PathError::InvalidPath),
    };
    let target = current.join(file_name);
    if fs::symlink_metadata(&target).is_ok() {
        let canonical = ensure_inside(&canonical_root, &target)?;
        if canonical.is_dir() {
            return Err(PathError::IsDirectory);
        }
    }
    Ok((relative, target))
}

/// Resolve a note path for writing.
pub fn resolve_note_for_write(root: &Path, rel: &str) -> Result<(PathBuf, PathBuf), PathError> {
    let relative = validate_relative(rel)?;
    ensure_markdown(&relative)?;
    resolve_file_for_write(root, &relative.to_string_lossy())
}

/// Resolve a `.canvas` path for writing.
pub fn resolve_canvas_for_write(root: &Path, rel: &str) -> Result<(PathBuf, PathBuf), PathError> {
    let relative = validate_relative(rel)?;
    ensure_canvas(&relative)?;
    resolve_file_for_write(root, &relative.to_string_lossy())
}

/// Resolve a note or canvas path for writing (for move/copy operations).
pub fn resolve_note_or_canvas_for_write(
    root: &Path,
    rel: &str,
) -> Result<(PathBuf, PathBuf), PathError> {
    let relative = validate_relative(rel)?;
    ensure_note_or_canvas(&relative)?;
    resolve_file_for_write(root, &relative.to_string_lossy())
}

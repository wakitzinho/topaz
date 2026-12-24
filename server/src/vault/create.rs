use std::collections::HashSet;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

use super::path_guard::validate_relative;
use super::Vault;

const MAX_VAULT_NAME_CHARS: usize = 80;
pub const MAX_IMPORT_FILES: usize = 20_000;

static IMPORT_COUNTER: AtomicU64 = AtomicU64::new(0);
static VAULT_WRITE_LOCK: Mutex<()> = Mutex::new(());

#[derive(Debug, thiserror::Error)]
pub enum VaultCreateError {
    #[error("{0}")]
    InvalidName(String),
    #[error("a vault named \"{0}\" already exists")]
    Exists(String),
    #[error("{0}")]
    InvalidInput(String),
    #[error(transparent)]
    Io(#[from] io::Error),
}

pub fn validate_vault_name(name: &str) -> Result<(), VaultCreateError> {
    if name.is_empty() {
        return Err(VaultCreateError::InvalidName(
            "vault name is required".into(),
        ));
    }
    if name.chars().count() > MAX_VAULT_NAME_CHARS {
        return Err(VaultCreateError::InvalidName(format!(
            "vault name must be {MAX_VAULT_NAME_CHARS} characters or fewer"
        )));
    }
    if name.starts_with('.') {
        return Err(VaultCreateError::InvalidName(
            "vault name cannot start with a dot".into(),
        ));
    }
    if name.ends_with('.') {
        return Err(VaultCreateError::InvalidName(
            "vault name cannot end with a dot".into(),
        ));
    }
    if name.chars().any(|c| {
        c.is_control() || matches!(c, '/' | '\\' | '<' | '>' | ':' | '"' | '|' | '?' | '*')
    }) {
        return Err(VaultCreateError::InvalidName(
            "vault name contains characters that are not allowed".into(),
        ));
    }
    Ok(())
}

fn canonical_base(vaults_dir: &Path) -> Result<PathBuf, VaultCreateError> {
    fs::create_dir_all(vaults_dir)?;
    Ok(fs::canonicalize(vaults_dir)?)
}

fn ensure_absent(base: &Path, name: &str) -> Result<PathBuf, VaultCreateError> {
    let target = base.join(name);
    match fs::symlink_metadata(&target) {
        Ok(_) => Err(VaultCreateError::Exists(name.to_string())),
        Err(err) if err.kind() == io::ErrorKind::NotFound => Ok(target),
        Err(err) => Err(err.into()),
    }
}

pub fn create_vault(vaults_dir: &Path, name: &str) -> Result<Vault, VaultCreateError> {
    let name = name.trim();
    validate_vault_name(name)?;
    let _guard = VAULT_WRITE_LOCK
        .lock()
        .unwrap_or_else(|err| err.into_inner());
    let base = canonical_base(vaults_dir)?;
    let target = ensure_absent(&base, name)?;
    match fs::create_dir(&target) {
        Ok(()) => {}
        Err(err) if err.kind() == io::ErrorKind::AlreadyExists => {
            return Err(VaultCreateError::Exists(name.to_string()));
        }
        Err(err) => return Err(err.into()),
    }

    let root = fs::canonicalize(&target)?;
    if !root.starts_with(&base) {
        let _ = fs::remove_dir(&target);
        return Err(VaultCreateError::InvalidName(
            "vault folder escapes the vaults directory".into(),
        ));
    }
    crate::graph::ensure_graph_config(&root)?;
    Ok(Vault {
        name: name.to_string(),
        root,
    })
}

fn staging_dir(base: &Path) -> Result<PathBuf, VaultCreateError> {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|dur| dur.as_nanos())
        .unwrap_or(0);
    for _ in 0..100 {
        let counter = IMPORT_COUNTER.fetch_add(1, Ordering::Relaxed);
        let path = base.join(format!(
            ".topaz-import-{}-{nanos}-{counter}",
            std::process::id()
        ));
        match fs::create_dir(&path) {
            Ok(()) => return Ok(path),
            Err(err) if err.kind() == io::ErrorKind::AlreadyExists => continue,
            Err(err) => return Err(err.into()),
        }
    }
    Err(VaultCreateError::Io(io::Error::new(
        io::ErrorKind::AlreadyExists,
        "could not allocate import directory",
    )))
}

/// Build a new vault from uploaded files. Files are written into a hidden
/// staging directory inside `vaults_dir` and renamed into place only once the
/// whole folder has been validated and written.
pub fn import_vault(
    vaults_dir: &Path,
    name: &str,
    files: &[(String, Vec<u8>)],
) -> Result<Vault, VaultCreateError> {
    let name = name.trim();
    validate_vault_name(name)?;
    if files.len() > MAX_IMPORT_FILES {
        return Err(VaultCreateError::InvalidInput(format!(
            "too many files in this folder (limit {MAX_IMPORT_FILES})"
        )));
    }

    let _guard = VAULT_WRITE_LOCK
        .lock()
        .unwrap_or_else(|err| err.into_inner());
    let base = canonical_base(vaults_dir)?;
    let target = ensure_absent(&base, name)?;
    let staging = staging_dir(&base)?;

    let result = (|| -> Result<(), VaultCreateError> {
        let mut seen_files = HashSet::new();
        let mut seen_dirs = HashSet::new();
        for (rel, bytes) in files {
            let relative = validate_relative(rel).map_err(|err| {
                VaultCreateError::InvalidInput(format!("invalid file path {rel:?}: {err}"))
            })?;
            let key = relative.to_string_lossy().replace('\\', "/");
            let segments: Vec<&str> = key.split('/').collect();
            let mut parents = Vec::with_capacity(segments.len().saturating_sub(1));
            let mut prefix = String::new();
            for segment in segments.iter().take(segments.len().saturating_sub(1)) {
                if !prefix.is_empty() {
                    prefix.push('/');
                }
                prefix.push_str(segment);
                parents.push(prefix.clone());
            }
            if seen_files.contains(&key) || seen_dirs.contains(&key) {
                return Err(VaultCreateError::InvalidInput(format!(
                    "duplicate or conflicting file path {rel:?}"
                )));
            }
            if parents.iter().any(|parent| seen_files.contains(parent)) {
                return Err(VaultCreateError::InvalidInput(format!(
                    "conflicting file path {rel:?}"
                )));
            }
            for parent in parents {
                seen_dirs.insert(parent);
            }
            seen_files.insert(key);

            let dest = staging.join(&relative);
            if let Some(parent) = dest.parent() {
                fs::create_dir_all(parent)?;
            }
            fs::write(&dest, bytes)?;
        }

        match fs::symlink_metadata(&target) {
            Ok(_) => return Err(VaultCreateError::Exists(name.to_string())),
            Err(err) if err.kind() == io::ErrorKind::NotFound => {}
            Err(err) => return Err(err.into()),
        }
        match fs::rename(&staging, &target) {
            Ok(()) => {}
            Err(err)
                if matches!(
                    err.kind(),
                    io::ErrorKind::AlreadyExists | io::ErrorKind::DirectoryNotEmpty
                ) =>
            {
                return Err(VaultCreateError::Exists(name.to_string()));
            }
            Err(err) => return Err(err.into()),
        }
        Ok(())
    })();

    if let Err(err) = result {
        let _ = fs::remove_dir_all(&staging);
        return Err(err);
    }

    let root = fs::canonicalize(&target)?;
    if !root.starts_with(&base) {
        let _ = fs::remove_dir_all(&target);
        return Err(VaultCreateError::InvalidInput(
            "vault folder escapes the vaults directory".into(),
        ));
    }
    crate::graph::ensure_graph_config(&root)?;
    Ok(Vault {
        name: name.to_string(),
        root,
    })
}

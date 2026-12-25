pub mod create;
pub mod fs;
pub mod path_guard;

use std::fs as std_fs;
use std::path::{Path, PathBuf};

use anyhow::{Context, Result};
use tracing::warn;

#[derive(Debug, Clone)]
pub struct Vault {
    pub name: String,
    pub root: PathBuf,
}

/// Scan `vaults_dir` for one subdirectory per vault.
pub fn scan_vaults(vaults_dir: &Path) -> Result<Vec<Vault>> {
    std_fs::create_dir_all(vaults_dir)
        .with_context(|| format!("failed to create vaults dir {}", vaults_dir.display()))?;
    let canonical_base = std_fs::canonicalize(vaults_dir)?;
    let mut vaults = Vec::new();

    for entry in std_fs::read_dir(&canonical_base)? {
        let entry = entry?;
        let name = entry.file_name().to_string_lossy().into_owned();
        if name.starts_with('.') {
            continue;
        }
        let file_type = entry.file_type()?;
        if file_type.is_symlink() {
            match std_fs::canonicalize(entry.path()) {
                Ok(canonical) if canonical.starts_with(&canonical_base) => {
                    if !canonical.is_dir() {
                        continue;
                    }
                }
                _ => {
                    warn!(vault = %name, "skipping symlinked vault pointing outside vaults dir");
                    continue;
                }
            }
        } else if !file_type.is_dir() {
            continue;
        }
        let root = match std_fs::canonicalize(entry.path()) {
            Ok(root) if root.starts_with(&canonical_base) && root.is_dir() => root,
            Ok(_) => continue,
            Err(err) => {
                warn!(vault = %name, error = %err, "skipping unreadable vault");
                continue;
            }
        };
        if let Err(err) = crate::graph::ensure_graph_config(&root) {
            warn!(vault = %name, error = %err, "failed to create .topaz metadata");
        }
        if let Err(err) = crate::settings::ensure_settings_file(&root) {
            warn!(vault = %name, error = %err, "failed to create .topaz settings");
        }
        vaults.push(Vault { name, root });
    }

    vaults.sort_by_key(|a| a.name.to_lowercase());
    Ok(vaults)
}

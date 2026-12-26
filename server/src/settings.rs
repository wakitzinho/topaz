use std::fs;
use std::io;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::vault::fs::atomic_write;

pub const SETTINGS_FILE: &str = "settings.json";
pub const FONTS_DIR: &str = "fonts";
pub const TRASH_DIR: &str = "trash";

/// Imperial gold topaz, the default brand accent.
pub const DEFAULT_ACCENT: &str = "#e8a33d";
pub const DEFAULT_FONT_FAMILY: &str = "Inter";
pub const DEFAULT_FONT_SIZE: u32 = 16;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct AppearanceSettings {
    pub accent: String,
    pub font_family: String,
    pub font_size: u32,
    pub show_mini_sidebar: bool,
}

impl Default for AppearanceSettings {
    fn default() -> Self {
        Self {
            accent: DEFAULT_ACCENT.to_string(),
            font_family: DEFAULT_FONT_FAMILY.to_string(),
            font_size: DEFAULT_FONT_SIZE,
            show_mini_sidebar: true,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct EditorSettings {
    pub inline_title: bool,
    pub spellcheck: bool,
    pub readable_line_length: bool,
}

impl Default for EditorSettings {
    fn default() -> Self {
        Self {
            inline_title: true,
            spellcheck: true,
            readable_line_length: true,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct FilesSettings {
    pub startup: String,
    pub focus_new_tabs: bool,
    pub update_links: bool,
    pub confirm_before_delete: bool,
    pub delete_mode: String,
}

impl Default for FilesSettings {
    fn default() -> Self {
        Self {
            // "last-opened" | "new-note" | "vault-picker"
            startup: "vault-picker".to_string(),
            focus_new_tabs: true,
            update_links: true,
            confirm_before_delete: true,
            // "trash" (.topaz/trash) | "permanent"
            delete_mode: "trash".to_string(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CustomFont {
    pub family: String,
    pub file: String,
}

/// Per-vault settings stored in `.topaz/settings.json`. The file is disposable
/// metadata like `graph.json`: missing/invalid fields fall back to defaults.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct VaultSettings {
    pub appearance: AppearanceSettings,
    pub editor: EditorSettings,
    pub files: FilesSettings,
    pub custom_fonts: Vec<CustomFont>,
}

const MAX_FONT_FAMILY_CHARS: usize = 80;
const MAX_CUSTOM_FONTS: usize = 20;

pub fn font_mime(file: &str) -> Option<&'static str> {
    let extension = Path::new(file)
        .extension()
        .and_then(|ext| ext.to_str())?
        .to_ascii_lowercase();
    match extension.as_str() {
        "woff2" => Some("font/woff2"),
        "woff" => Some("font/woff"),
        "ttf" => Some("font/ttf"),
        "otf" => Some("font/otf"),
        _ => None,
    }
}

fn is_hex6(value: &str) -> bool {
    value.len() == 7 && value.starts_with('#') && value[1..].chars().all(|c| c.is_ascii_hexdigit())
}

fn plain_family(value: &str) -> bool {
    !value.is_empty()
        && value.chars().count() <= MAX_FONT_FAMILY_CHARS
        && value.chars().all(|c| {
            !c.is_control() && !matches!(c, ';' | '{' | '}' | '<' | '>' | '\\' | '"' | '\'')
        })
}

fn plain_font_file(value: &str) -> bool {
    !value.is_empty()
        && !value.contains('/')
        && !value.contains('\\')
        && value != "."
        && value != ".."
        && font_mime(value).is_some()
}

pub fn validate_settings(settings: &VaultSettings) -> Result<(), String> {
    if !is_hex6(&settings.appearance.accent) {
        return Err("accent must be a hex color like #e8a33d".into());
    }
    if !plain_family(&settings.appearance.font_family) {
        return Err("fontFamily is invalid".into());
    }
    if !(10..=32).contains(&settings.appearance.font_size) {
        return Err("fontSize must be between 10 and 32".into());
    }
    if !matches!(
        settings.files.startup.as_str(),
        "last-opened" | "new-note" | "vault-picker"
    ) {
        return Err("startup must be last-opened, new-note or vault-picker".into());
    }
    if !matches!(settings.files.delete_mode.as_str(), "trash" | "permanent") {
        return Err("deleteMode must be trash or permanent".into());
    }
    if settings.custom_fonts.len() > MAX_CUSTOM_FONTS {
        return Err(format!(
            "at most {MAX_CUSTOM_FONTS} custom fonts are allowed"
        ));
    }
    for font in &settings.custom_fonts {
        if !plain_family(&font.family) {
            return Err("custom font family is invalid".into());
        }
        if !plain_font_file(&font.file) {
            return Err("custom font file must be a plain .woff2/.woff/.ttf/.otf filename".into());
        }
    }
    Ok(())
}

pub fn topaz_dir(root: &Path) -> PathBuf {
    root.join(crate::graph::TOPAZ_DIR)
}

pub fn settings_path(root: &Path) -> PathBuf {
    topaz_dir(root).join(SETTINGS_FILE)
}

pub fn fonts_dir(root: &Path) -> PathBuf {
    topaz_dir(root).join(FONTS_DIR)
}

pub fn trash_dir(root: &Path) -> PathBuf {
    topaz_dir(root).join(TRASH_DIR)
}

/// Make sure `.topaz/` exists (rejecting symlinks / escapes, like graph config).
fn ensure_topaz_dir(root: &Path) -> io::Result<PathBuf> {
    let canonical_root = fs::canonicalize(root)?;
    if !canonical_root.is_dir() {
        return Err(io::Error::new(
            io::ErrorKind::NotADirectory,
            "vault root is not a directory",
        ));
    }
    let dir = canonical_root.join(crate::graph::TOPAZ_DIR);
    match fs::symlink_metadata(&dir) {
        Ok(meta) => {
            if meta.file_type().is_symlink() || !meta.is_dir() {
                return Err(io::Error::new(
                    io::ErrorKind::InvalidInput,
                    ".topaz exists but is not a plain directory",
                ));
            }
        }
        Err(err) if err.kind() == io::ErrorKind::NotFound => match fs::create_dir(&dir) {
            Ok(()) => {}
            Err(create_err) if create_err.kind() == io::ErrorKind::AlreadyExists => {}
            Err(create_err) => return Err(create_err),
        },
        Err(err) => return Err(err),
    }
    let canonical_dir = fs::canonicalize(&dir)?;
    if !canonical_dir.starts_with(&canonical_root) || !canonical_dir.is_dir() {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            ".topaz escapes the vault",
        ));
    }
    Ok(canonical_dir)
}

/// Create `.topaz/settings.json` with defaults when missing; never overwrite.
pub fn ensure_settings_file(root: &Path) -> io::Result<()> {
    let dir = ensure_topaz_dir(root)?;
    let file = dir.join(SETTINGS_FILE);
    match fs::symlink_metadata(&file) {
        Ok(meta) => {
            if meta.file_type().is_symlink() || !meta.is_file() {
                return Err(io::Error::new(
                    io::ErrorKind::InvalidInput,
                    "settings.json exists but is not a plain file",
                ));
            }
            Ok(())
        }
        Err(err) if err.kind() == io::ErrorKind::NotFound => {
            let json = serialize_settings(&VaultSettings::default())?;
            atomic_write(&file, json.as_bytes())
        }
        Err(err) => Err(err),
    }
}

fn serialize_settings(settings: &VaultSettings) -> io::Result<String> {
    let mut json = serde_json::to_string_pretty(settings)
        .map_err(|err| io::Error::new(io::ErrorKind::InvalidData, err))?;
    json.push('\n');
    Ok(json)
}

pub fn read_settings(root: &Path) -> io::Result<VaultSettings> {
    ensure_settings_file(root)?;
    let bytes = fs::read(settings_path(root))?;
    // A hand-edited or corrupt settings file must not brick the vault.
    Ok(serde_json::from_slice(&bytes).unwrap_or_default())
}

#[derive(Debug, thiserror::Error)]
pub enum SettingsError {
    #[error("{0}")]
    Invalid(String),
    #[error(transparent)]
    Io(#[from] io::Error),
}

pub fn write_settings(root: &Path, settings: &VaultSettings) -> Result<(), SettingsError> {
    validate_settings(settings).map_err(SettingsError::Invalid)?;
    ensure_settings_file(root)?;
    let path = settings_path(root);
    match fs::symlink_metadata(&path) {
        Ok(meta) if meta.file_type().is_symlink() || !meta.is_file() => {
            return Err(SettingsError::Invalid(
                "settings.json is not a plain file".into(),
            ));
        }
        Ok(_) => {}
        Err(err) if err.kind() == io::ErrorKind::NotFound => {}
        Err(err) => return Err(err.into()),
    }
    let json = serialize_settings(settings)?;
    atomic_write(&path, json.as_bytes())?;
    Ok(())
}

/// Turn an uploaded font's filename into a stored filename + display family.
pub fn custom_font_from_filename(filename: &str) -> Option<CustomFont> {
    let leaf = filename.rsplit(['/', '\\']).next()?.trim();
    let stem = Path::new(leaf).file_stem()?.to_str()?;
    let ext = Path::new(leaf).extension()?.to_str()?.to_ascii_lowercase();
    font_mime(leaf)?;
    let slug: String = stem
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' || c == '_' {
                c.to_ascii_lowercase()
            } else {
                '-'
            }
        })
        .collect();
    let slug = slug.trim_matches('-').to_string();
    if slug.is_empty() {
        return None;
    }
    let family = slug
        .replace(['-', '_'], " ")
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");
    let family = if family.is_empty() {
        "custom font".to_string()
    } else {
        // Title-case each word for display ("jetbrains mono" -> "Jetbrains Mono"
        // is fine; keep the slug-derived casing simple and predictable).
        family
    };
    Some(CustomFont {
        family,
        file: format!("{slug}.{ext}"),
    })
}

/// Save an uploaded custom font under `.topaz/fonts/` and register it in the
/// vault settings (deduplicated by stored filename). Returns the entry.
pub fn store_custom_font(root: &Path, filename: &str, bytes: &[u8]) -> io::Result<CustomFont> {
    let font = custom_font_from_filename(filename).ok_or_else(|| {
        io::Error::new(
            io::ErrorKind::InvalidInput,
            "font must be a .woff2, .woff, .ttf or .otf file",
        )
    })?;
    let dir = ensure_topaz_dir(root)?;
    let fonts = dir.join(FONTS_DIR);
    match fs::symlink_metadata(&fonts) {
        Ok(meta) if meta.file_type().is_symlink() || !meta.is_dir() => {
            return Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                "fonts dir is not a plain directory",
            ));
        }
        Ok(_) => {}
        Err(err) if err.kind() == io::ErrorKind::NotFound => fs::create_dir(&fonts)?,
        Err(err) => return Err(err),
    }
    atomic_write(&fonts.join(&font.file), bytes)?;

    let mut settings = read_settings(root)?;
    if !settings.custom_fonts.iter().any(|f| f.file == font.file) {
        settings.custom_fonts.push(font.clone());
    }
    write_settings(root, &settings).map_err(|err| match err {
        SettingsError::Invalid(message) => io::Error::new(io::ErrorKind::InvalidInput, message),
        SettingsError::Io(err) => err,
    })?;
    Ok(font)
}

/// Remove a custom font file + its settings entry. Returns updated settings.
pub fn remove_custom_font(root: &Path, file: &str) -> Result<VaultSettings, SettingsError> {
    if !plain_font_file(file) {
        return Err(SettingsError::Invalid("invalid font file".into()));
    }
    let fonts = fonts_dir(root);
    let target = fonts.join(file);
    match fs::symlink_metadata(&target) {
        Ok(meta) if meta.file_type().is_symlink() => {
            return Err(SettingsError::Invalid("font file is a symlink".into()));
        }
        Ok(_) => {
            fs::remove_file(&target)?;
        }
        Err(err) if err.kind() == io::ErrorKind::NotFound => {}
        Err(err) => return Err(err.into()),
    }
    let mut settings = read_settings(root)?;
    let removed_family = settings
        .custom_fonts
        .iter()
        .find(|f| f.file == file)
        .map(|f| f.family.clone());
    settings.custom_fonts.retain(|f| f.file != file);
    if removed_family.as_deref() == Some(settings.appearance.font_family.as_str()) {
        settings.appearance.font_family = DEFAULT_FONT_FAMILY.to_string();
    }
    write_settings(root, &settings)?;
    Ok(settings)
}

/// Resolve a font filename for serving, refusing symlinks/escapes.
pub fn resolve_font_file(root: &Path, file: &str) -> io::Result<PathBuf> {
    if !plain_font_file(file) {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "invalid font file",
        ));
    }
    let fonts = fs::canonicalize(fonts_dir(root))?;
    let candidate = fonts.join(file);
    let meta = fs::symlink_metadata(&candidate)?;
    if meta.file_type().is_symlink() || !meta.is_file() {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "font is not a plain file",
        ));
    }
    let canonical = fs::canonicalize(&candidate)?;
    if !canonical.starts_with(&fonts) {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "font escapes the vault",
        ));
    }
    Ok(canonical)
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn defaults_match_spec() {
        let settings = VaultSettings::default();
        assert_eq!(settings.appearance.accent, "#e8a33d");
        assert_eq!(settings.appearance.font_family, "Inter");
        assert_eq!(settings.appearance.font_size, 16);
        assert!(settings.editor.inline_title);
        assert_eq!(settings.files.startup, "vault-picker");
        assert_eq!(settings.files.delete_mode, "trash");
        assert!(validate_settings(&settings).is_ok());
    }

    #[test]
    fn ensure_creates_and_preserves() {
        let dir = tempdir().unwrap();
        ensure_settings_file(dir.path()).unwrap();
        let path = settings_path(dir.path());
        assert!(path.is_file());
        let mut settings = VaultSettings::default();
        settings.appearance.font_size = 20;
        write_settings(dir.path(), &settings).unwrap();
        ensure_settings_file(dir.path()).unwrap();
        assert_eq!(read_settings(dir.path()).unwrap(), settings);
    }

    #[test]
    fn validates_bounds() {
        let mut settings = VaultSettings::default();
        settings.appearance.accent = "gold".into();
        assert!(validate_settings(&settings).is_err());
        settings.appearance.accent = "#57AB6D".into();
        settings.appearance.font_size = 9;
        assert!(validate_settings(&settings).is_err());
        settings.appearance.font_size = 16;
        settings.files.delete_mode = "shred".into();
        assert!(validate_settings(&settings).is_err());
    }

    #[test]
    fn custom_font_filename_sanitizing() {
        let font = custom_font_from_filename("../My Font!.WOFF2").unwrap();
        assert_eq!(font.file, "my-font.woff2");
        assert_eq!(font.family, "my font");
        assert!(custom_font_from_filename("evil.svg").is_none());
        assert!(custom_font_from_filename("noext").is_none());
    }

    #[test]
    fn store_and_remove_custom_font() {
        let dir = tempdir().unwrap();
        let font = store_custom_font(dir.path(), "Fancy.ttf", b"fake-font").unwrap();
        assert_eq!(font.file, "fancy.ttf");
        assert!(resolve_font_file(dir.path(), "fancy.ttf").is_ok());
        let settings = read_settings(dir.path()).unwrap();
        assert_eq!(settings.custom_fonts.len(), 1);
        let settings = remove_custom_font(dir.path(), "fancy.ttf").unwrap();
        assert!(settings.custom_fonts.is_empty());
        assert!(resolve_font_file(dir.path(), "fancy.ttf").is_err());
    }
}

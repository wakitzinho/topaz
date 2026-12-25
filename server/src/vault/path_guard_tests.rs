use std::fs;
use std::path::PathBuf;

use super::*;

fn allowed(path: &str) -> PathBuf {
    validate_relative(path).unwrap_or_else(|err| panic!("{path} should be allowed: {err}"))
}

#[test]
fn validates_relative_paths() {
    assert_eq!(allowed("note.md"), PathBuf::from("note.md"));
    assert_eq!(allowed("dir/sub/note.md"), PathBuf::from("dir/sub/note.md"));
    assert!(matches!(validate_relative(""), Err(PathError::Empty)));
    assert!(matches!(
        validate_relative("/etc/passwd"),
        Err(PathError::InvalidPath)
    ));
    assert!(matches!(
        validate_relative("../note.md"),
        Err(PathError::ParentSegment)
    ));
    assert!(matches!(
        validate_relative("dir/../../note.md"),
        Err(PathError::ParentSegment)
    ));
    assert!(matches!(
        validate_relative("dir//note.md"),
        Err(PathError::InvalidPath)
    ));
    assert!(matches!(
        validate_relative("dir\\note.md"),
        Err(PathError::InvalidPath)
    ));
    assert!(matches!(
        validate_relative("note\0.md"),
        Err(PathError::NulByte)
    ));
    assert!(matches!(
        validate_relative("./note.md"),
        Err(PathError::InvalidPath)
    ));
}

#[test]
fn requires_markdown_extension() {
    let ok = allowed("note.md");
    ensure_markdown(&ok).unwrap();
    let upper = allowed("NOTE.MD");
    ensure_markdown(&upper).unwrap();
    for bad in ["note.txt", "note", "note.md.bak"] {
        assert!(matches!(
            validate_relative(bad).and_then(|path| ensure_markdown(&path)),
            Err(PathError::NotMarkdown)
        ));
    }
}

#[test]
fn requires_canvas_extension() {
    let ok = allowed("board.canvas");
    ensure_canvas(&ok).unwrap();
    let upper = allowed("BOARD.CANVAS");
    ensure_canvas(&upper).unwrap();
    for bad in ["note.md", "note", "note.canvas.bak"] {
        assert!(matches!(
            validate_relative(bad).and_then(|path| ensure_canvas(&path)),
            Err(PathError::NotCanvas)
        ));
    }

    let vault = tempfile::tempdir().unwrap();
    fs::write(vault.path().join("board.canvas"), "{}").unwrap();
    assert!(resolve_existing_canvas(vault.path(), "board.canvas").is_ok());
    assert!(resolve_canvas_for_write(vault.path(), "new.canvas").is_ok());
    assert!(matches!(
        resolve_existing_canvas(vault.path(), "board.md"),
        Err(PathError::NotCanvas)
    ));
    assert!(matches!(
        resolve_existing_canvas(vault.path(), "../escape.canvas"),
        Err(PathError::ParentSegment)
    ));
}

#[test]
fn rejects_parent_traversal_when_resolving() {
    let vault = tempfile::tempdir().unwrap();
    let outside = tempfile::tempdir().unwrap();
    fs::write(outside.path().join("secret.md"), "secret").unwrap();
    assert!(matches!(
        resolve_existing_note(vault.path(), "../secret.md"),
        Err(PathError::ParentSegment)
    ));
    assert!(matches!(
        resolve_dir(vault.path(), ".."),
        Err(PathError::ParentSegment)
    ));
}

#[cfg(unix)]
#[test]
fn rejects_symlink_escape_on_read_and_write() {
    use std::os::unix::fs::symlink;

    let vault = tempfile::tempdir().unwrap();
    let outside = tempfile::tempdir().unwrap();
    let secret = outside.path().join("secret.md");
    fs::write(&secret, "secret").unwrap();

    // Symlinked file pointing outside the vault.
    symlink(&secret, vault.path().join("escape.md")).unwrap();
    assert!(matches!(
        resolve_existing_note(vault.path(), "escape.md"),
        Err(PathError::OutsideVault)
    ));
    assert!(matches!(
        resolve_note_for_write(vault.path(), "escape.md"),
        Err(PathError::OutsideVault)
    ));

    // Symlinked directory pointing outside the vault.
    symlink(outside.path(), vault.path().join("escape-dir")).unwrap();
    assert!(matches!(
        resolve_existing_note(vault.path(), "escape-dir/secret.md"),
        Err(PathError::OutsideVault)
    ));
    assert!(matches!(
        resolve_note_for_write(vault.path(), "escape-dir/new.md"),
        Err(PathError::OutsideVault)
    ));
    assert!(!outside.path().join("new.md").exists());

    // Canvas paths go through the same guard.
    let secret_canvas = outside.path().join("secret.canvas");
    fs::write(&secret_canvas, "{}").unwrap();
    symlink(&secret_canvas, vault.path().join("escape.canvas")).unwrap();
    assert!(matches!(
        resolve_existing_canvas(vault.path(), "escape.canvas"),
        Err(PathError::OutsideVault)
    ));
    assert!(matches!(
        resolve_canvas_for_write(vault.path(), "escape.canvas"),
        Err(PathError::OutsideVault)
    ));
    assert!(matches!(
        resolve_canvas_for_write(vault.path(), "escape-dir/new.canvas"),
        Err(PathError::OutsideVault)
    ));
    assert!(!outside.path().join("new.canvas").exists());
}

use std::collections::HashSet;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};

use serde_json::Value;
use tracing::warn;

use crate::vault::fs::{atomic_write, content_hash, is_canvas, mtime_millis};
use crate::vault::path_guard::{
    resolve_canvas_for_write, resolve_dir, resolve_existing_canvas, PathError,
};

/// Empty canvas document written by the create endpoint.
pub const EMPTY_CANVAS_JSON: &str = "{\n  \"nodes\": [],\n  \"edges\": []\n}\n";

const CANVAS_SIDES: [&str; 4] = ["top", "right", "bottom", "left"];

#[derive(Debug, Clone)]
pub struct CanvasFile {
    pub path: String,
    pub content: String,
    pub hash: String,
    pub mtime: i64,
}

#[derive(Debug, thiserror::Error)]
pub enum CanvasError {
    #[error("{0}")]
    Invalid(String),
    #[error("canvas is too large")]
    TooLarge,
    #[error(transparent)]
    Path(#[from] PathError),
    #[error(transparent)]
    Io(#[from] io::Error),
}

fn require_string<'a>(
    object: &'a serde_json::Map<String, Value>,
    field: &str,
    context: &str,
) -> Result<&'a str, CanvasError> {
    let value = object
        .get(field)
        .ok_or_else(|| CanvasError::Invalid(format!("{context} is missing \"{field}\"")))?;
    let text = value.as_str().ok_or_else(|| {
        CanvasError::Invalid(format!("{context} field \"{field}\" must be a string"))
    })?;
    if text.is_empty() {
        return Err(CanvasError::Invalid(format!(
            "{context} field \"{field}\" must not be empty"
        )));
    }
    Ok(text)
}

fn require_number(
    object: &serde_json::Map<String, Value>,
    field: &str,
    context: &str,
) -> Result<f64, CanvasError> {
    let value = object
        .get(field)
        .ok_or_else(|| CanvasError::Invalid(format!("{context} is missing \"{field}\"")))?;
    let number = value.as_f64().ok_or_else(|| {
        CanvasError::Invalid(format!("{context} field \"{field}\" must be a number"))
    })?;
    if !number.is_finite() {
        return Err(CanvasError::Invalid(format!(
            "{context} field \"{field}\" must be a finite number"
        )));
    }
    Ok(number)
}

fn validate_optional_string(
    object: &serde_json::Map<String, Value>,
    field: &str,
    context: &str,
) -> Result<(), CanvasError> {
    if let Some(value) = object.get(field) {
        if !value.is_string() {
            return Err(CanvasError::Invalid(format!(
                "{context} field \"{field}\" must be a string"
            )));
        }
    }
    Ok(())
}

/// Validate a `.canvas` document.
///
/// The document must be a JSON object with `nodes` and `edges` arrays. Node
/// and edge fields are type-checked, while unknown node types, unknown fields
/// and foreign values are kept untouched for Obsidian compatibility.
pub fn validate_canvas_content(content: &str, max_bytes: usize) -> Result<Value, CanvasError> {
    if content.len() > max_bytes {
        return Err(CanvasError::TooLarge);
    }
    let value: Value = serde_json::from_str(content)
        .map_err(|err| CanvasError::Invalid(format!("canvas is not valid JSON: {err}")))?;
    let object = value
        .as_object()
        .ok_or_else(|| CanvasError::Invalid("canvas must be a JSON object".into()))?;
    let nodes = object
        .get("nodes")
        .ok_or_else(|| CanvasError::Invalid("canvas is missing \"nodes\"".into()))?
        .as_array()
        .ok_or_else(|| CanvasError::Invalid("canvas \"nodes\" must be an array".into()))?;
    let edges = object
        .get("edges")
        .ok_or_else(|| CanvasError::Invalid("canvas is missing \"edges\"".into()))?
        .as_array()
        .ok_or_else(|| CanvasError::Invalid("canvas \"edges\" must be an array".into()))?;

    let mut node_ids: HashSet<&str> = HashSet::new();
    for (index, node) in nodes.iter().enumerate() {
        let node_object = node
            .as_object()
            .ok_or_else(|| CanvasError::Invalid(format!("node {index} must be an object")))?;
        let id = require_string(node_object, "id", &format!("node {index}"))?;
        if !node_ids.insert(id) {
            return Err(CanvasError::Invalid(format!("duplicate node id \"{id}\"")));
        }
        let context = format!("node \"{id}\"");
        let node_type = require_string(node_object, "type", &context)?;
        require_number(node_object, "x", &context)?;
        require_number(node_object, "y", &context)?;
        let width = require_number(node_object, "width", &context)?;
        let height = require_number(node_object, "height", &context)?;
        if width < 0.0 || height < 0.0 {
            return Err(CanvasError::Invalid(format!(
                "{context} must have a non-negative width and height"
            )));
        }
        for field in ["color", "text", "file", "subpath", "label", "url"] {
            validate_optional_string(node_object, field, &context)?;
        }
        if node_type == "text" {
            let text = node_object
                .get("text")
                .ok_or_else(|| CanvasError::Invalid(format!("{context} is missing \"text\"")))?;
            if !text.is_string() {
                return Err(CanvasError::Invalid(format!(
                    "{context} field \"text\" must be a string"
                )));
            }
        } else if node_type == "file" {
            require_string(node_object, "file", &context)?;
        }
    }

    let mut edge_ids: HashSet<&str> = HashSet::new();
    for (index, edge) in edges.iter().enumerate() {
        let edge_object = edge
            .as_object()
            .ok_or_else(|| CanvasError::Invalid(format!("edge {index} must be an object")))?;
        let id = require_string(edge_object, "id", &format!("edge {index}"))?;
        if !edge_ids.insert(id) {
            return Err(CanvasError::Invalid(format!("duplicate edge id \"{id}\"")));
        }
        let context = format!("edge \"{id}\"");
        require_string(edge_object, "fromNode", &context)?;
        require_string(edge_object, "toNode", &context)?;
        for field in ["color", "label"] {
            validate_optional_string(edge_object, field, &context)?;
        }
        for field in ["fromSide", "toSide"] {
            if let Some(side) = edge_object.get(field) {
                let side = side.as_str().ok_or_else(|| {
                    CanvasError::Invalid(format!("{context} field \"{field}\" must be a string"))
                })?;
                if !CANVAS_SIDES.contains(&side) {
                    return Err(CanvasError::Invalid(format!(
                        "{context} field \"{field}\" must be one of top, right, bottom, left"
                    )));
                }
            }
        }
    }

    Ok(value)
}

pub fn canvas_from_content(path: &str, content: String, mtime: i64) -> CanvasFile {
    let hash = content_hash(content.as_bytes());
    CanvasFile {
        path: path.to_string(),
        content,
        hash,
        mtime,
    }
}

/// Read a `.canvas` file from the vault. Missing files surface as
/// `PathError::NotFound`.
pub fn read_canvas(root: &Path, rel: &str) -> Result<CanvasFile, CanvasError> {
    let (relative, canonical) = resolve_existing_canvas(root, rel)?;
    let bytes = fs::read(&canonical)?;
    let content = String::from_utf8(bytes).map_err(|_| PathError::NotUtf8)?;
    let meta = fs::metadata(&canonical)?;
    let rel_str = relative.to_string_lossy().replace('\\', "/");
    Ok(canvas_from_content(&rel_str, content, mtime_millis(&meta)))
}

/// Create an empty canvas.
///
/// `requested` is either an exact `.canvas` path (409 when it exists) or a
/// folder path (empty = vault root), in which case the first free
/// `Untitled.canvas`, `Untitled 2.canvas`, … name is used and the actual
/// path is returned.
pub fn create_canvas(root: &Path, requested: &str) -> Result<CanvasFile, CanvasError> {
    let requested = requested.trim();
    if requested.to_ascii_lowercase().ends_with(".canvas") {
        let (relative, target) = resolve_canvas_for_write(root, requested)?;
        match fs::symlink_metadata(&target) {
            Ok(_) => return Err(PathError::AlreadyExists.into()),
            Err(err) if err.kind() == io::ErrorKind::NotFound => {}
            Err(err) => return Err(err.into()),
        }
        atomic_write(&target, EMPTY_CANVAS_JSON.as_bytes())?;
        let rel_str = relative.to_string_lossy().replace('\\', "/");
        return read_canvas(root, &rel_str);
    }

    let folder_input = requested.trim_end_matches('/');
    if folder_input.starts_with('/') || folder_input.contains('\\') || folder_input.contains('\0') {
        return Err(PathError::InvalidPath.into());
    }
    resolve_dir(root, folder_input)?;
    let folder = if folder_input.is_empty() {
        String::new()
    } else {
        folder_input.to_string()
    };

    for index in 1..=10_000 {
        let name = if index == 1 {
            "Untitled.canvas".to_string()
        } else {
            format!("Untitled {index}.canvas")
        };
        let rel = if folder.is_empty() {
            name
        } else {
            format!("{folder}/{name}")
        };
        let (relative, target) = resolve_canvas_for_write(root, &rel)?;
        match fs::symlink_metadata(&target) {
            Ok(_) => continue,
            Err(err) if err.kind() == io::ErrorKind::NotFound => {}
            Err(err) => return Err(err.into()),
        }
        atomic_write(&target, EMPTY_CANVAS_JSON.as_bytes())?;
        let rel_str = relative.to_string_lossy().replace('\\', "/");
        return read_canvas(root, &rel_str);
    }
    Err(CanvasError::Invalid(
        "could not find a free canvas name".into(),
    ))
}

fn collect_canvas_files(dir: &Path, prefix: &str, out: &mut Vec<(String, PathBuf)>) {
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
            collect_canvas_files(&entry.path(), &rel, out);
        } else if file_type.is_file() && is_canvas(&name) {
            out.push((rel, entry.path()));
        }
    }
}

/// Rewrite every node whose `file` equals `old_path` to `new_path` across all
/// `.canvas` files in the vault. Unknown fields and unknown nodes survive the
/// rewrite. Returns the number of canvas files changed.
pub fn rewrite_canvas_file_refs(root: &Path, old_path: &str, new_path: &str) -> usize {
    if old_path == new_path {
        return 0;
    }
    let canonical_root = match fs::canonicalize(root) {
        Ok(path) => path,
        Err(err) => {
            warn!(error = %err, "could not canonicalize vault for canvas rename propagation");
            return 0;
        }
    };
    let mut files = Vec::new();
    collect_canvas_files(&canonical_root, "", &mut files);
    let mut changed = 0;

    for (rel, path) in files {
        let bytes = match fs::read(&path) {
            Ok(bytes) => bytes,
            Err(err) => {
                warn!(path = %rel, error = %err, "skipping unreadable canvas");
                continue;
            }
        };
        let content = match String::from_utf8(bytes) {
            Ok(content) => content,
            Err(_) => {
                warn!(path = %rel, "skipping non-utf8 canvas");
                continue;
            }
        };
        let mut value: Value = match serde_json::from_str(&content) {
            Ok(value) => value,
            Err(err) => {
                warn!(path = %rel, error = %err, "skipping malformed canvas while updating file references");
                continue;
            }
        };
        let Some(nodes) = value.get_mut("nodes").and_then(Value::as_array_mut) else {
            continue;
        };
        let mut file_changed = false;
        for node in nodes.iter_mut() {
            let Some(object) = node.as_object_mut() else {
                continue;
            };
            if object.get("file").and_then(Value::as_str) == Some(old_path) {
                object.insert("file".to_string(), Value::String(new_path.to_string()));
                file_changed = true;
            }
        }
        if !file_changed {
            continue;
        }
        let mut serialized = match serde_json::to_string_pretty(&value) {
            Ok(text) => text,
            Err(err) => {
                warn!(path = %rel, error = %err, "could not serialize canvas");
                continue;
            }
        };
        serialized.push('\n');
        if let Err(err) = atomic_write(&path, serialized.as_bytes()) {
            warn!(path = %rel, error = %err, "could not write canvas after updating file references");
            continue;
        }
        changed += 1;
    }
    changed
}

#[cfg(test)]
mod tests {
    use super::*;

    const MAX: usize = 1024 * 1024;

    #[test]
    fn accepts_text_file_and_unknown_nodes() {
        let doc = r##"{
  "nodes": [
    { "id": "a1b2", "type": "text", "x": 100, "y": 80, "width": 260, "height": 120, "text": "hello" },
    { "id": "c3d4", "type": "file", "x": 500, "y": 80, "width": 320, "height": 240, "file": "Projects/Plan.md", "custom": true },
    { "id": "g1", "type": "group", "x": -10, "y": -20, "width": 400, "height": 300, "label": "Group", "color": "#5b82a6" },
    { "id": "l1", "type": "link", "x": 0, "y": 0, "width": 200, "height": 100, "url": "https://example.com" }
  ],
  "edges": [
    { "id": "f7g8", "fromNode": "a1b2", "toNode": "c3d4", "fromSide": "right", "toSide": "left", "label": "leads to" }
  ],
  "extra": { "kept": true }
}"##;
        let parsed = validate_canvas_content(doc, MAX).unwrap();
        assert_eq!(parsed["extra"]["kept"], true);
        assert_eq!(parsed["nodes"][2]["type"], "group");
    }

    #[test]
    fn rejects_invalid_shapes_and_types() {
        for bad in [
            "not json",
            "[]",
            r#"{"nodes": [], "edges": {}}"#,
            r#"{"nodes": "nope", "edges": []}"#,
            r#"{"nodes": [{ "id": "a", "type": "text", "x": "left", "y": 0, "width": 10, "height": 10, "text": "" }], "edges": []}"#,
            r#"{"nodes": [{ "id": "a", "type": "text", "x": 0, "y": 0, "width": 10, "height": 10 }], "edges": []}"#,
            r#"{"nodes": [{ "id": "a", "type": "file", "x": 0, "y": 0, "width": 10, "height": 10 }], "edges": []}"#,
            r#"{"nodes": [{ "id": "a", "type": "text", "x": 0, "y": 0, "width": 10, "height": 10, "text": 3 }], "edges": []}"#,
            r#"{"nodes": [{ "id": "a", "type": "text", "x": 0, "y": 0, "width": 10, "height": 10, "text": "", "color": 4 }], "edges": []}"#,
            r#"{"nodes": [{ "id": "a", "type": "text", "x": 0, "y": 0, "width": -1, "height": 10, "text": "" }], "edges": []}"#,
            r#"{"nodes": [], "edges": [{ "id": "e", "fromNode": "a", "toNode": "b", "fromSide": "diagonal" }]}"#,
            r#"{"nodes": [], "edges": [{ "id": "e", "fromNode": "a" }]}"#,
            r#"{"nodes": [{ "id": "a", "type": "text", "x": 0, "y": 0, "width": 1, "height": 1, "text": "" }, { "id": "a", "type": "text", "x": 0, "y": 0, "width": 1, "height": 1, "text": "" }], "edges": []}"#,
        ] {
            assert!(
                matches!(
                    validate_canvas_content(bad, MAX),
                    Err(CanvasError::Invalid(_))
                ),
                "expected invalid: {bad}"
            );
        }
        assert!(matches!(
            validate_canvas_content(r#"{"nodes": [], "edges": []}"#, 5),
            Err(CanvasError::TooLarge)
        ));
    }

    #[test]
    fn rewrites_canvas_file_refs_and_preserves_unknown_fields() {
        let dir = tempfile::tempdir().unwrap();
        fs::create_dir_all(dir.path().join("canvases")).unwrap();
        let file = dir.path().join("canvases/board.canvas");
        fs::write(
            &file,
            r#"{
  "nodes": [
    { "id": "n1", "type": "file", "x": 0, "y": 0, "width": 100, "height": 100, "file": "notes/Old.md", "extra": 1 },
    { "id": "n2", "type": "file", "x": 0, "y": 0, "width": 100, "height": 100, "file": "other.md" },
    { "id": "n3", "type": "group", "x": 0, "y": 0, "width": 100, "height": 100, "label": "stay" }
  ],
  "edges": [],
  "meta": { "kept": true }
}"#,
        )
        .unwrap();
        // A dot folder canvas must be left alone.
        fs::create_dir_all(dir.path().join(".topaz")).unwrap();
        fs::write(
            dir.path().join(".topaz/hidden.canvas"),
            r#"{"nodes":[{"id":"x","type":"file","x":0,"y":0,"width":1,"height":1,"file":"notes/Old.md"}],"edges":[]}"#,
        )
        .unwrap();

        assert_eq!(
            rewrite_canvas_file_refs(dir.path(), "notes/Old.md", "archive/New.md"),
            1
        );
        let saved: Value = serde_json::from_str(&fs::read_to_string(&file).unwrap()).unwrap();
        assert_eq!(saved["nodes"][0]["file"], "archive/New.md");
        assert_eq!(saved["nodes"][0]["extra"], 1);
        assert_eq!(saved["nodes"][1]["file"], "other.md");
        assert_eq!(saved["nodes"][2]["label"], "stay");
        assert_eq!(saved["meta"]["kept"], true);
        assert!(fs::read_to_string(dir.path().join(".topaz/hidden.canvas"))
            .unwrap()
            .contains("notes/Old.md"));
    }
}

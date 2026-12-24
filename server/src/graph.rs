use std::collections::{BTreeSet, HashMap, HashSet};
use std::fs;
use std::io;
use std::path::Path;

use serde::{Deserialize, Serialize};
use tracing::warn;

use crate::markdown::{extract_title, split_frontmatter};
use crate::vault::fs::{atomic_write, image_mime, is_markdown};

pub const TOPAZ_DIR: &str = ".topaz";
pub const GRAPH_CONFIG_FILE: &str = "graph.json";

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ColorGroup {
    pub query: String,
    pub color: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct GraphSettings {
    #[serde(rename = "collapse-filter")]
    pub collapse_filter: bool,
    pub search: String,
    #[serde(rename = "showTags")]
    pub show_tags: bool,
    #[serde(rename = "showAttachments")]
    pub show_attachments: bool,
    #[serde(rename = "hideUnresolved")]
    pub hide_unresolved: bool,
    #[serde(rename = "showOrphans")]
    pub show_orphans: bool,
    #[serde(rename = "collapse-color-groups")]
    pub collapse_color_groups: bool,
    #[serde(rename = "colorGroups")]
    pub color_groups: Vec<ColorGroup>,
    #[serde(rename = "collapse-display")]
    pub collapse_display: bool,
    #[serde(rename = "showArrow")]
    pub show_arrow: bool,
    #[serde(rename = "textFadeMultiplier")]
    #[serde(serialize_with = "serialize_f64_compact")]
    pub text_fade_multiplier: f64,
    #[serde(rename = "nodeSizeMultiplier")]
    #[serde(serialize_with = "serialize_f64_compact")]
    pub node_size_multiplier: f64,
    #[serde(rename = "lineSizeMultiplier")]
    #[serde(serialize_with = "serialize_f64_compact")]
    pub line_size_multiplier: f64,
    #[serde(rename = "collapse-forces")]
    pub collapse_forces: bool,
    #[serde(rename = "centerStrength")]
    #[serde(serialize_with = "serialize_f64_compact")]
    pub center_strength: f64,
    #[serde(rename = "repelStrength")]
    #[serde(serialize_with = "serialize_f64_compact")]
    pub repel_strength: f64,
    #[serde(rename = "linkStrength")]
    #[serde(serialize_with = "serialize_f64_compact")]
    pub link_strength: f64,
    #[serde(rename = "linkDistance")]
    #[serde(serialize_with = "serialize_f64_compact")]
    pub link_distance: f64,
    #[serde(serialize_with = "serialize_f64_compact")]
    pub scale: f64,
    pub close: bool,
}

fn serialize_f64_compact<S>(value: &f64, serializer: S) -> Result<S::Ok, S::Error>
where
    S: serde::Serializer,
{
    if value.fract() == 0.0 && *value >= i64::MIN as f64 && *value <= i64::MAX as f64 {
        serializer.serialize_i64(*value as i64)
    } else {
        serializer.serialize_f64(*value)
    }
}

impl Default for GraphSettings {
    fn default() -> Self {
        Self {
            collapse_filter: true,
            search: String::new(),
            show_tags: false,
            show_attachments: false,
            hide_unresolved: false,
            show_orphans: true,
            collapse_color_groups: true,
            color_groups: Vec::new(),
            collapse_display: true,
            show_arrow: false,
            text_fade_multiplier: 0.0,
            node_size_multiplier: 1.0,
            line_size_multiplier: 1.0,
            collapse_forces: true,
            center_strength: 0.518713248970312,
            repel_strength: 10.0,
            link_strength: 1.0,
            link_distance: 250.0,
            scale: 0.6666666666666666,
            close: true,
        }
    }
}

const MAX_GROUPS: usize = 100;
const MAX_QUERY_CHARS: usize = 500;

pub fn validate_graph_settings(settings: &GraphSettings) -> Result<(), String> {
    fn check_range(name: &str, value: f64, min: f64, max: f64) -> Result<(), String> {
        if !value.is_finite() || value < min || value > max {
            return Err(format!("{name} must be between {min} and {max}"));
        }
        Ok(())
    }

    check_range("centerStrength", settings.center_strength, 0.0, 1.0)?;
    check_range("repelStrength", settings.repel_strength, 0.0, 200.0)?;
    check_range("linkStrength", settings.link_strength, 0.0, 10.0)?;
    check_range("linkDistance", settings.link_distance, 0.0, 2000.0)?;
    check_range(
        "textFadeMultiplier",
        settings.text_fade_multiplier,
        0.0,
        1.0,
    )?;
    check_range(
        "nodeSizeMultiplier",
        settings.node_size_multiplier,
        0.05,
        10.0,
    )?;
    check_range(
        "lineSizeMultiplier",
        settings.line_size_multiplier,
        0.05,
        10.0,
    )?;
    check_range("scale", settings.scale, 0.05, 20.0)?;

    if settings.search.chars().count() > MAX_QUERY_CHARS {
        return Err(format!(
            "search must be {MAX_QUERY_CHARS} characters or fewer"
        ));
    }
    if settings.color_groups.len() > MAX_GROUPS {
        return Err(format!("at most {MAX_GROUPS} color groups are allowed"));
    }
    for group in &settings.color_groups {
        if group.query.chars().count() > MAX_QUERY_CHARS {
            return Err(format!(
                "group query must be {MAX_QUERY_CHARS} characters or fewer"
            ));
        }
        if !is_hex_color(&group.color) {
            return Err("group color must be a hex color like #e8a33d".into());
        }
    }
    Ok(())
}

fn is_hex_color(value: &str) -> bool {
    let Some(hex) = value.strip_prefix('#') else {
        return false;
    };
    matches!(hex.len(), 3 | 4 | 6 | 8) && hex.chars().all(|c| c.is_ascii_hexdigit())
}

pub fn topaz_dir(root: &Path) -> std::path::PathBuf {
    root.join(TOPAZ_DIR)
}

pub fn graph_config_path(root: &Path) -> std::path::PathBuf {
    topaz_dir(root).join(GRAPH_CONFIG_FILE)
}

/// Make sure `.topaz/graph.json` exists for a vault, creating it with the
/// default graph settings when missing. Never overwrites an existing file.
pub fn ensure_graph_config(root: &Path) -> io::Result<()> {
    let canonical_root = fs::canonicalize(root)?;
    if !canonical_root.is_dir() {
        return Err(io::Error::new(
            io::ErrorKind::NotADirectory,
            "vault root is not a directory",
        ));
    }

    let dir = canonical_root.join(TOPAZ_DIR);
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

    let file = canonical_dir.join(GRAPH_CONFIG_FILE);
    match fs::symlink_metadata(&file) {
        Ok(meta) => {
            if meta.file_type().is_symlink() || !meta.is_file() {
                return Err(io::Error::new(
                    io::ErrorKind::InvalidInput,
                    "graph.json exists but is not a plain file",
                ));
            }
            Ok(())
        }
        Err(err) if err.kind() == io::ErrorKind::NotFound => {
            let json = serialize_graph_settings(&GraphSettings::default())?;
            atomic_write(&file, json.as_bytes())
        }
        Err(err) => Err(err),
    }
}

fn serialize_graph_settings(settings: &GraphSettings) -> io::Result<String> {
    let mut json = serde_json::to_string_pretty(settings)
        .map_err(|err| io::Error::new(io::ErrorKind::InvalidData, err))?;
    json.push('\n');
    Ok(json)
}

pub fn read_graph_settings(root: &Path) -> io::Result<GraphSettings> {
    ensure_graph_config(root)?;
    let bytes = fs::read(graph_config_path(root))?;
    serde_json::from_slice(&bytes).map_err(|err| io::Error::new(io::ErrorKind::InvalidData, err))
}

#[derive(Debug, thiserror::Error)]
pub enum GraphConfigError {
    #[error("{0}")]
    Invalid(String),
    #[error(transparent)]
    Io(#[from] io::Error),
}

pub fn write_graph_settings(root: &Path, settings: &GraphSettings) -> Result<(), GraphConfigError> {
    validate_graph_settings(settings).map_err(GraphConfigError::Invalid)?;
    ensure_graph_config(root)?;
    let path = graph_config_path(root);
    match fs::symlink_metadata(&path) {
        Ok(meta) if meta.file_type().is_symlink() || !meta.is_file() => {
            return Err(GraphConfigError::Invalid(
                "graph.json is not a plain file".into(),
            ));
        }
        Ok(_) => {}
        Err(err) if err.kind() == io::ErrorKind::NotFound => {}
        Err(err) => return Err(err.into()),
    }
    let json = serialize_graph_settings(settings)?;
    atomic_write(&path, json.as_bytes())?;
    Ok(())
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum GraphNodeKind {
    Note,
    Tag,
    Attachment,
    Unresolved,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GraphNode {
    pub id: String,
    pub label: String,
    pub kind: GraphNodeKind,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub path: Option<String>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub tags: Vec<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum GraphLinkKind {
    Wikilink,
    Embed,
    Markdown,
    Tag,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct GraphLink {
    pub source: String,
    pub target: String,
    pub kind: GraphLinkKind,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct GraphData {
    pub nodes: Vec<GraphNode>,
    pub links: Vec<GraphLink>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
enum LinkSyntax {
    Wikilink,
    Embed,
    Markdown,
    MarkdownEmbed,
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct ExtractedLink {
    target: String,
    syntax: LinkSyntax,
}

#[derive(Debug, Clone)]
struct NoteFile {
    path: String,
    title: String,
    content: String,
}

#[derive(Debug, Default)]
struct ExtractedContent {
    tags: Vec<String>,
    links: Vec<ExtractedLink>,
}

fn walk_vault(root: &Path) -> io::Result<(Vec<NoteFile>, Vec<String>)> {
    fn walk(
        dir: &Path,
        prefix: &str,
        notes: &mut Vec<NoteFile>,
        attachments: &mut Vec<String>,
    ) -> io::Result<()> {
        let mut entries = Vec::new();
        for entry in fs::read_dir(dir)? {
            let entry = entry?;
            let name = entry.file_name().to_string_lossy().into_owned();
            if name.starts_with('.') {
                continue;
            }
            let file_type = entry.file_type()?;
            if file_type.is_symlink() {
                continue;
            }
            entries.push((name, file_type, entry.path()));
        }
        entries.sort_by(|a, b| {
            a.0.to_lowercase()
                .cmp(&b.0.to_lowercase())
                .then_with(|| a.0.cmp(&b.0))
        });

        for (name, file_type, path) in entries {
            let rel = if prefix.is_empty() {
                name.clone()
            } else {
                format!("{prefix}/{name}")
            };
            if file_type.is_dir() {
                walk(&path, &rel, notes, attachments)?;
            } else if file_type.is_file() {
                if is_markdown(&name) {
                    match fs::read(&path) {
                        Ok(bytes) => match String::from_utf8(bytes) {
                            Ok(content) => {
                                let title = extract_title(&content, &rel);
                                notes.push(NoteFile {
                                    path: rel,
                                    title,
                                    content,
                                });
                            }
                            Err(_) => {
                                warn!(path = %rel, "skipping non-utf8 note in graph");
                            }
                        },
                        Err(err) => {
                            warn!(path = %rel, error = %err, "skipping unreadable note in graph");
                        }
                    }
                } else if image_mime(&name).is_some() {
                    attachments.push(rel);
                }
            }
        }
        Ok(())
    }

    let mut notes = Vec::new();
    let mut attachments = Vec::new();
    walk(root, "", &mut notes, &mut attachments)?;
    notes.sort_by(|a, b| a.path.cmp(&b.path));
    attachments.sort();
    Ok((notes, attachments))
}

pub fn build_graph(root: &Path) -> io::Result<GraphData> {
    let canonical_root = fs::canonicalize(root)?;
    let (notes, attachments) = walk_vault(&canonical_root)?;

    let mut note_paths: HashMap<String, String> = HashMap::new();
    let mut note_stem_paths: HashMap<String, String> = HashMap::new();
    let mut note_stems: HashMap<String, Vec<String>> = HashMap::new();
    for note in &notes {
        let lower = note.path.to_lowercase();
        note_paths.insert(lower.clone(), note.path.clone());
        let stem_path = lower.strip_suffix(".md").unwrap_or(&lower).to_string();
        note_stem_paths.insert(stem_path, note.path.clone());
        let stem = file_stem(&note.path).to_lowercase();
        note_stems.entry(stem).or_default().push(note.path.clone());
    }

    let mut attachment_paths: HashMap<String, String> = HashMap::new();
    let mut attachment_names: HashMap<String, Vec<String>> = HashMap::new();
    for path in &attachments {
        attachment_paths.insert(path.to_lowercase(), path.clone());
        attachment_names
            .entry(file_name(path).to_lowercase())
            .or_default()
            .push(path.clone());
    }

    let mut extracted: Vec<ExtractedContent> = Vec::with_capacity(notes.len());
    for note in &notes {
        extracted.push(extract_content(&note.content));
    }

    let mut nodes: Vec<GraphNode> = Vec::new();
    let mut links: Vec<GraphLink> = Vec::new();
    let mut link_keys: HashSet<(String, String)> = HashSet::new();
    let mut used_attachments: BTreeSet<String> = BTreeSet::new();
    let mut tag_nodes: BTreeSet<String> = BTreeSet::new();
    let mut unresolved_nodes: HashMap<String, String> = HashMap::new();

    for (note, content) in notes.iter().zip(extracted.iter()) {
        let mut tags: Vec<String> = content.tags.to_vec();
        tags.sort();
        tags.dedup();
        for tag in &tags {
            tag_nodes.insert(tag.clone());
        }
        nodes.push(GraphNode {
            id: note.path.clone(),
            label: note.title.clone(),
            kind: GraphNodeKind::Note,
            path: Some(note.path.clone()),
            tags,
        });

        for link in &content.links {
            let target_trimmed = link.target.trim();
            if target_trimmed.is_empty() {
                continue;
            }
            let looks_like_attachment = image_mime(target_trimmed).is_some();
            let resolved = if looks_like_attachment {
                resolve_attachment(
                    &note.path,
                    target_trimmed,
                    &attachment_paths,
                    &attachment_names,
                )
                .map(|path| {
                    used_attachments.insert(path.clone());
                    (path, GraphNodeKind::Attachment)
                })
            } else {
                resolve_note(
                    &note.path,
                    target_trimmed,
                    &note_paths,
                    &note_stem_paths,
                    &note_stems,
                )
                .map(|path| (path, GraphNodeKind::Note))
            };

            match resolved {
                Some((target_id, _kind)) => {
                    if target_id == note.path {
                        continue;
                    }
                    let link_kind = match link.syntax {
                        LinkSyntax::Embed | LinkSyntax::MarkdownEmbed => GraphLinkKind::Embed,
                        LinkSyntax::Wikilink => GraphLinkKind::Wikilink,
                        LinkSyntax::Markdown => GraphLinkKind::Markdown,
                    };
                    push_link(
                        &mut links,
                        &mut link_keys,
                        &note.path,
                        &target_id,
                        link_kind,
                    );
                }
                None => {
                    let label = unresolved_label(target_trimmed);
                    let id = format!("unresolved:{}", label.to_lowercase());
                    unresolved_nodes.entry(id.clone()).or_insert(label);
                    push_link(
                        &mut links,
                        &mut link_keys,
                        &note.path,
                        &id,
                        GraphLinkKind::Wikilink,
                    );
                }
            }
        }
    }

    for attachment in &attachments {
        if used_attachments.contains(attachment) {
            nodes.push(GraphNode {
                id: attachment.clone(),
                label: file_name(attachment).to_string(),
                kind: GraphNodeKind::Attachment,
                path: Some(attachment.clone()),
                tags: Vec::new(),
            });
        }
    }

    for tag in &tag_nodes {
        nodes.push(GraphNode {
            id: format!("tag:{tag}"),
            label: format!("#{tag}"),
            kind: GraphNodeKind::Tag,
            path: None,
            tags: Vec::new(),
        });
    }

    let mut unresolved_sorted: Vec<_> = unresolved_nodes.into_iter().collect();
    unresolved_sorted.sort_by(|a, b| a.0.cmp(&b.0));
    for (id, label) in unresolved_sorted {
        nodes.push(GraphNode {
            id,
            label,
            kind: GraphNodeKind::Unresolved,
            path: None,
            tags: Vec::new(),
        });
    }

    for (note, content) in notes.iter().zip(extracted.iter()) {
        let mut tags: Vec<String> = content.tags.to_vec();
        tags.sort();
        tags.dedup();
        for tag in tags {
            push_link(
                &mut links,
                &mut link_keys,
                &note.path,
                &format!("tag:{tag}"),
                GraphLinkKind::Tag,
            );
        }
    }

    links.sort_by(|a, b| {
        a.source
            .cmp(&b.source)
            .then_with(|| a.target.cmp(&b.target))
            .then_with(|| {
                let rank = |kind: GraphLinkKind| match kind {
                    GraphLinkKind::Wikilink => 0,
                    GraphLinkKind::Embed => 1,
                    GraphLinkKind::Markdown => 2,
                    GraphLinkKind::Tag => 3,
                };
                rank(a.kind).cmp(&rank(b.kind))
            })
    });

    Ok(GraphData { nodes, links })
}

fn push_link(
    links: &mut Vec<GraphLink>,
    seen: &mut HashSet<(String, String)>,
    source: &str,
    target: &str,
    kind: GraphLinkKind,
) {
    if source == target {
        return;
    }
    if seen.insert((source.to_string(), target.to_string())) {
        links.push(GraphLink {
            source: source.to_string(),
            target: target.to_string(),
            kind,
        });
    }
}

fn file_name(path: &str) -> &str {
    path.rsplit('/').next().unwrap_or(path)
}

fn file_stem(path: &str) -> &str {
    let name = file_name(path);
    match name.rsplit_once('.') {
        Some((stem, _)) => stem,
        None => name,
    }
}

fn normalize_relative(base_dir: &str, target: &str) -> Option<String> {
    let mut parts: Vec<&str> = base_dir
        .split('/')
        .filter(|part| !part.is_empty())
        .collect();
    for segment in target.split('/') {
        match segment {
            "" | "." => {}
            ".." => {
                parts.pop()?;
            }
            other => parts.push(other),
        }
    }
    if parts.is_empty() {
        None
    } else {
        Some(parts.join("/"))
    }
}

fn resolve_note(
    source_path: &str,
    target: &str,
    note_paths: &HashMap<String, String>,
    note_stem_paths: &HashMap<String, String>,
    note_stems: &HashMap<String, Vec<String>>,
) -> Option<String> {
    let lower = target.to_lowercase();
    let with_md = if lower.ends_with(".md") {
        lower.clone()
    } else {
        format!("{lower}.md")
    };
    let stem_path = with_md.strip_suffix(".md").unwrap_or(&with_md);

    if let Some(path) = note_paths.get(&with_md) {
        return Some(path.clone());
    }
    if let Some(path) = note_stem_paths.get(stem_path) {
        return Some(path.clone());
    }

    let source_dir = source_path
        .rsplit_once('/')
        .map(|(dir, _)| dir)
        .unwrap_or("");
    if let Some(relative) = normalize_relative(source_dir, &with_md) {
        let relative_lower = relative.to_lowercase();
        if let Some(path) = note_paths.get(&relative_lower) {
            return Some(path.clone());
        }
        let rel_stem = relative_lower
            .strip_suffix(".md")
            .unwrap_or(&relative_lower);
        if let Some(path) = note_stem_paths.get(rel_stem) {
            return Some(path.clone());
        }
    }

    let suffix = format!("/{with_md}");
    let suffix_matches: Vec<&String> = note_paths
        .iter()
        .filter(|(key, _)| key.ends_with(&suffix))
        .map(|(_, value)| value)
        .collect();
    if suffix_matches.len() == 1 {
        return Some(suffix_matches[0].clone());
    }

    let stem = file_stem(&with_md).to_lowercase();
    if let Some(matches) = note_stems.get(&stem) {
        if matches.len() == 1 {
            return Some(matches[0].clone());
        }
    }
    None
}

fn resolve_attachment(
    source_path: &str,
    target: &str,
    attachment_paths: &HashMap<String, String>,
    attachment_names: &HashMap<String, Vec<String>>,
) -> Option<String> {
    let lower = target.to_lowercase();
    if let Some(path) = attachment_paths.get(&lower) {
        return Some(path.clone());
    }
    let source_dir = source_path
        .rsplit_once('/')
        .map(|(dir, _)| dir)
        .unwrap_or("");
    if let Some(relative) = normalize_relative(source_dir, target) {
        if let Some(path) = attachment_paths.get(&relative.to_lowercase()) {
            return Some(path.clone());
        }
    }
    let suffix = format!("/{lower}");
    let suffix_matches: Vec<&String> = attachment_paths
        .iter()
        .filter(|(key, _)| key.ends_with(&suffix))
        .map(|(_, value)| value)
        .collect();
    if suffix_matches.len() == 1 {
        return Some(suffix_matches[0].clone());
    }
    if let Some(matches) = attachment_names.get(file_name(&lower)) {
        if matches.len() == 1 {
            return Some(matches[0].clone());
        }
    }
    None
}

fn unresolved_label(target: &str) -> String {
    let trimmed = target.trim();
    if trimmed.to_lowercase().ends_with(".md") {
        trimmed[..trimmed.len() - 3].to_string()
    } else {
        trimmed.to_string()
    }
}

fn extract_content(content: &str) -> ExtractedContent {
    let (frontmatter, body) = split_frontmatter(content);
    let mut tags: Vec<String> = Vec::new();
    extract_frontmatter_tags(frontmatter, &mut tags);
    let mut links = Vec::new();
    extract_body(body, &mut tags, &mut links);
    for tag in &mut tags {
        *tag = tag.to_lowercase();
    }
    tags.sort();
    tags.dedup();
    ExtractedContent { tags, links }
}

fn clean_tag(raw: &str) -> Option<String> {
    let tag = raw
        .trim()
        .trim_matches(|c| c == '"' || c == '\'')
        .trim_start_matches('#')
        .trim();
    if tag.is_empty() || tag.chars().all(|c| c.is_ascii_digit()) {
        return None;
    }
    if tag
        .chars()
        .any(|c| c.is_whitespace() || c == ',' || c == '[' || c == ']')
    {
        return None;
    }
    Some(tag.to_string())
}

fn add_tag(tags: &mut Vec<String>, raw: &str) {
    if let Some(tag) = clean_tag(raw) {
        tags.push(tag);
    }
}

fn extract_frontmatter_tags(frontmatter: &str, tags: &mut Vec<String>) {
    if frontmatter.is_empty() {
        return;
    }
    let mut lines = frontmatter.lines();
    let Some(first) = lines.next() else {
        return;
    };
    if first.trim() != "---" {
        return;
    }
    let mut collecting_list = false;
    for line in lines {
        let line = line.trim_end_matches('\r');
        let trimmed = line.trim();
        if trimmed == "---" || trimmed == "..." {
            break;
        }
        if collecting_list {
            if let Some(item) = line.trim_start().strip_prefix("- ") {
                add_tag(tags, item);
                continue;
            }
            if trimmed.is_empty() {
                continue;
            }
            collecting_list = false;
        }
        let Some((key, value)) = trimmed.split_once(':') else {
            continue;
        };
        let key = key.trim().to_lowercase();
        if key != "tags" && key != "tag" {
            continue;
        }
        let value = value.trim();
        if value.is_empty() {
            collecting_list = true;
            continue;
        }
        let value = value
            .strip_prefix('[')
            .and_then(|inner| inner.strip_suffix(']'))
            .unwrap_or(value);
        for piece in value.split(',') {
            for item in piece.split_whitespace() {
                add_tag(tags, item);
            }
        }
    }
}

fn mask_inline_code(line: &str) -> String {
    let chars: Vec<char> = line.chars().collect();
    let mut out = chars.clone();
    let mut index = 0;
    while index < chars.len() {
        if chars[index] != '`' {
            index += 1;
            continue;
        }
        let run = chars[index..].iter().take_while(|c| **c == '`').count();
        let mut cursor = index + run;
        let mut closing = None;
        while cursor < chars.len() {
            if chars[cursor] == '`' {
                let close_run = chars[cursor..].iter().take_while(|c| **c == '`').count();
                if close_run == run {
                    closing = Some(cursor + close_run);
                    break;
                }
                cursor += close_run;
            } else {
                cursor += 1;
            }
        }
        if let Some(end) = closing {
            for slot in out.iter_mut().take(end).skip(index) {
                *slot = ' ';
            }
            index = end;
        } else {
            index += run;
        }
    }
    out.into_iter().collect()
}

fn extract_body(body: &str, tags: &mut Vec<String>, links: &mut Vec<ExtractedLink>) {
    let mut fence: Option<(char, usize)> = None;
    for raw_line in body.lines() {
        let line = raw_line.trim_end_matches('\r');
        let trimmed = line.trim_start();
        if let Some((fence_char, fence_len)) = fence {
            let run = trimmed.chars().take_while(|c| *c == fence_char).count();
            if run >= fence_len && trimmed[run..].trim().is_empty() {
                fence = None;
            }
            continue;
        }
        if trimmed.starts_with("```") || trimmed.starts_with("~~~") {
            let fence_char = trimmed.chars().next().unwrap_or('`');
            let fence_len = trimmed.chars().take_while(|c| *c == fence_char).count();
            fence = Some((fence_char, fence_len));
            continue;
        }
        let masked = mask_inline_code(line);
        extract_line_tags(&masked, tags);
        let without_wikilinks = extract_line_wikilinks(&masked, links);
        extract_line_markdown_links(&without_wikilinks, links);
    }
}

fn extract_line_tags(line: &str, tags: &mut Vec<String>) {
    let chars: Vec<char> = line.chars().collect();
    let mut index = 0;
    while index < chars.len() {
        if chars[index] != '#' {
            index += 1;
            continue;
        }
        let boundary = index == 0
            || !{
                let prev = chars[index - 1];
                prev.is_alphanumeric() || prev == '_' || prev == '/' || prev == '#'
            };
        if !boundary {
            index += 1;
            continue;
        }
        let mut end = index + 1;
        while end < chars.len() && is_tag_char(chars[end]) {
            end += 1;
        }
        if end > index + 1 {
            let raw: String = chars[index + 1..end].iter().collect();
            let raw = raw.trim_end_matches('/');
            if !raw.is_empty() && !raw.chars().all(|c| c.is_ascii_digit()) {
                tags.push(raw.to_string());
            }
            index = end;
        } else {
            index += 1;
        }
    }
}

fn is_tag_char(c: char) -> bool {
    c.is_alphanumeric() || c == '_' || c == '-' || c == '/'
}

fn extract_line_wikilinks(line: &str, links: &mut Vec<ExtractedLink>) -> String {
    let chars: Vec<char> = line.chars().collect();
    let mut out = chars.clone();
    let mut index = 0;
    while index + 1 < chars.len() {
        if chars[index] == '[' && chars[index + 1] == '[' {
            let Some(end) = find_pair(&chars, index + 2, ']', ']') else {
                break;
            };
            let inner: String = chars[index + 2..end].iter().collect();
            let is_embed = index > 0 && chars[index - 1] == '!';
            if let Some(target) = parse_wikilink_target(&inner) {
                links.push(ExtractedLink {
                    target,
                    syntax: if is_embed {
                        LinkSyntax::Embed
                    } else {
                        LinkSyntax::Wikilink
                    },
                });
            }
            let mut start = index;
            if is_embed {
                start = index - 1;
            }
            for slot in out.iter_mut().take(end + 2).skip(start) {
                *slot = ' ';
            }
            index = end + 2;
        } else {
            index += 1;
        }
    }
    out.into_iter().collect()
}

fn find_pair(chars: &[char], start: usize, first: char, second: char) -> Option<usize> {
    let mut index = start;
    while index + 1 < chars.len() {
        if chars[index] == first && chars[index + 1] == second {
            return Some(index);
        }
        index += 1;
    }
    None
}

fn parse_wikilink_target(inner: &str) -> Option<String> {
    let target_part = inner.split('|').next().unwrap_or(inner);
    let target_part = target_part.split('#').next().unwrap_or(target_part);
    let target = target_part.trim().trim_start_matches("./");
    if target.is_empty() {
        return None;
    }
    Some(target.to_string())
}

fn extract_line_markdown_links(line: &str, links: &mut Vec<ExtractedLink>) {
    let chars: Vec<char> = line.chars().collect();
    let mut index = 0;
    while index < chars.len() {
        if chars[index] != '[' {
            index += 1;
            continue;
        }
        if index + 1 < chars.len() && chars[index + 1] == '[' {
            index += 1;
            continue;
        }
        let mut close_label = None;
        let mut cursor = index + 1;
        while cursor < chars.len() {
            if chars[cursor] == ']' {
                close_label = Some(cursor);
                break;
            }
            if chars[cursor] == '[' {
                break;
            }
            cursor += 1;
        }
        let Some(label_end) = close_label else {
            index += 1;
            continue;
        };
        if label_end + 1 >= chars.len() || chars[label_end + 1] != '(' {
            index = label_end + 1;
            continue;
        }
        let mut depth = 0usize;
        let mut close_paren = None;
        let mut cursor = label_end + 2;
        while cursor < chars.len() {
            match chars[cursor] {
                '(' => depth += 1,
                ')' => {
                    if depth == 0 {
                        close_paren = Some(cursor);
                        break;
                    }
                    depth -= 1;
                }
                _ => {}
            }
            cursor += 1;
        }
        let Some(dest_end) = close_paren else {
            break;
        };
        let dest: String = chars[label_end + 2..dest_end].iter().collect();
        let is_embed = index > 0 && chars[index - 1] == '!';
        if let Some(target) = parse_markdown_dest(&dest) {
            links.push(ExtractedLink {
                target,
                syntax: if is_embed {
                    LinkSyntax::MarkdownEmbed
                } else {
                    LinkSyntax::Markdown
                },
            });
        }
        index = dest_end + 1;
    }
}

fn parse_markdown_dest(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    let dest = if let Some(rest) = trimmed.strip_prefix('<') {
        rest.split('>').next().unwrap_or(rest)
    } else {
        trimmed.split_whitespace().next().unwrap_or(trimmed)
    };
    let dest = percent_decode(dest);
    let dest = dest.split('#').next().unwrap_or(&dest).trim();
    if dest.is_empty() || dest.starts_with("//") || dest.starts_with('#') {
        return None;
    }
    let lower = dest.to_lowercase();
    if lower.starts_with("http:")
        || lower.starts_with("https:")
        || lower.starts_with("mailto:")
        || lower.starts_with("tel:")
        || lower.starts_with("data:")
        || lower.starts_with("javascript:")
    {
        return None;
    }
    let dest = dest.trim_start_matches("./");
    if dest.is_empty() {
        return None;
    }
    Some(dest.to_string())
}

fn percent_decode(value: &str) -> String {
    let bytes = value.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut index = 0;
    while index < bytes.len() {
        if bytes[index] == b'%' && index + 2 < bytes.len() {
            let hex = std::str::from_utf8(&bytes[index + 1..index + 3]).ok();
            if let Some(byte) = hex.and_then(|hex| u8::from_str_radix(hex, 16).ok()) {
                out.push(byte);
                index += 3;
                continue;
            }
        }
        out.push(bytes[index]);
        index += 1;
    }
    String::from_utf8(out).unwrap_or_else(|_| value.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn default_settings_match_specified_json() {
        let settings = GraphSettings::default();
        let expected = r#"{
  "collapse-filter": true,
  "search": "",
  "showTags": false,
  "showAttachments": false,
  "hideUnresolved": false,
  "showOrphans": true,
  "collapse-color-groups": true,
  "colorGroups": [],
  "collapse-display": true,
  "showArrow": false,
  "textFadeMultiplier": 0,
  "nodeSizeMultiplier": 1,
  "lineSizeMultiplier": 1,
  "collapse-forces": true,
  "centerStrength": 0.518713248970312,
  "repelStrength": 10,
  "linkStrength": 1,
  "linkDistance": 250,
  "scale": 0.6666666666666666,
  "close": true
}"#;
        let serialized = serde_json::to_string_pretty(&settings).unwrap();
        assert_eq!(serialized, expected);
        let round_trip: GraphSettings = serde_json::from_str(&serialized).unwrap();
        assert_eq!(round_trip, settings);
    }

    #[test]
    fn extracts_links_tags_and_ignores_code() {
        let content = "---\ntags: [front, alpha/beta]\n---\n# Heading\n\nLinks [[Target|alias]], [[Folder/Other#Section]], ![[pic.png]] and [md](sub/Note%20Two.md).\n#inline #second\n```\n[[Hidden]] #hidden\n```\n`[[InlineCode]] #code`\n";
        let extracted = extract_content(content);
        assert_eq!(
            extracted.tags,
            vec!["alpha/beta", "front", "inline", "second"]
        );
        let targets: Vec<_> = extracted
            .links
            .iter()
            .map(|link| (link.target.as_str(), link.syntax.clone()))
            .collect();
        assert_eq!(
            targets,
            vec![
                ("Target", LinkSyntax::Wikilink),
                ("Folder/Other", LinkSyntax::Wikilink),
                ("pic.png", LinkSyntax::Embed),
                ("sub/Note Two.md", LinkSyntax::Markdown),
            ]
        );
    }

    #[test]
    fn builds_graph_with_resolution_tags_attachments_and_unresolved() {
        let dir = tempdir().unwrap();
        fs::create_dir_all(dir.path().join("sub")).unwrap();
        fs::write(
            dir.path().join("Alpha.md"),
            "# Alpha\n\nLinks [[Beta]] and [[Missing]] and ![[pic.png]]\n#tag\n",
        )
        .unwrap();
        fs::write(
            dir.path().join("sub/Beta.md"),
            "# Beta\n\n[back](../Alpha.md)\n",
        )
        .unwrap();
        fs::write(dir.path().join("pic.png"), b"png").unwrap();

        let graph = build_graph(dir.path()).unwrap();
        assert_eq!(graph.nodes.len(), 5);
        assert!(graph
            .nodes
            .iter()
            .any(|n| n.id == "Alpha.md" && n.label == "Alpha" && n.tags == vec!["tag"]));
        assert!(graph
            .nodes
            .iter()
            .any(|n| n.id == "sub/Beta.md" && n.kind == GraphNodeKind::Note));
        assert!(graph
            .nodes
            .iter()
            .any(|n| n.id == "pic.png" && n.kind == GraphNodeKind::Attachment));
        assert!(graph
            .nodes
            .iter()
            .any(|n| n.id == "tag:tag" && n.label == "#tag"));
        assert!(graph
            .nodes
            .iter()
            .any(|n| n.id == "unresolved:missing" && n.label == "Missing"));

        assert!(graph.links.iter().any(|l| l.source == "Alpha.md"
            && l.target == "sub/Beta.md"
            && l.kind == GraphLinkKind::Wikilink));
        assert!(graph.links.iter().any(|l| l.source == "sub/Beta.md"
            && l.target == "Alpha.md"
            && l.kind == GraphLinkKind::Markdown));
        assert!(graph.links.iter().any(|l| l.source == "Alpha.md"
            && l.target == "pic.png"
            && l.kind == GraphLinkKind::Embed));
        assert!(graph.links.iter().any(|l| l.source == "Alpha.md"
            && l.target == "tag:tag"
            && l.kind == GraphLinkKind::Tag));
        assert!(graph
            .links
            .iter()
            .any(|l| l.source == "Alpha.md" && l.target == "unresolved:missing"));
    }

    #[test]
    fn ensure_creates_topaz_folder_and_preserves_existing_config() {
        let dir = tempdir().unwrap();
        ensure_graph_config(dir.path()).unwrap();
        let path = graph_config_path(dir.path());
        assert!(path.is_file());
        let default_json = fs::read_to_string(&path).unwrap();
        assert!(default_json.contains("\"collapse-filter\": true"));
        assert!(default_json.contains("\"close\": true"));

        let mut settings = GraphSettings {
            close: false,
            ..GraphSettings::default()
        };
        settings.color_groups.push(ColorGroup {
            query: "tag:#x".into(),
            color: "#e8a33d".into(),
        });
        write_graph_settings(dir.path(), &settings).unwrap();
        ensure_graph_config(dir.path()).unwrap();
        let loaded = read_graph_settings(dir.path()).unwrap();
        assert_eq!(loaded, settings);
    }

    #[test]
    fn validates_settings_bounds_and_colors() {
        let mut settings = GraphSettings::default();
        assert!(validate_graph_settings(&settings).is_ok());
        settings.center_strength = 2.0;
        assert!(validate_graph_settings(&settings).is_err());
        settings.center_strength = 0.5;
        settings.color_groups.push(ColorGroup {
            query: "tag:#x".into(),
            color: "gold".into(),
        });
        assert!(validate_graph_settings(&settings).is_err());
    }
}

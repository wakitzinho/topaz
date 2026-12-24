use std::path::Path;

/// Cheap title extraction for M0: first H1, else the file stem.
/// Frontmatter YAML titles are added with the full markdown parser in M1.
pub fn extract_title(content: &str, rel_path: &str) -> String {
    for line in content.lines() {
        let trimmed = line.trim();
        if let Some(text) = trimmed.strip_prefix("# ") {
            let text = text.trim();
            if !text.is_empty() {
                return text.to_string();
            }
        }
    }
    Path::new(rel_path)
        .file_stem()
        .and_then(|stem| stem.to_str())
        .unwrap_or(rel_path)
        .to_string()
}

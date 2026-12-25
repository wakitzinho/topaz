use std::fs;
use std::path::Path;

use tracing::warn;

use crate::vault::fs::{atomic_write, is_markdown};
use crate::vault::path_guard::{resolve_existing_file, PathError};

fn file_stem(path: &str) -> &str {
    let name = path.rsplit('/').next().unwrap_or(path);
    match name.rsplit_once('.') {
        Some((stem, _)) => stem,
        None => name,
    }
}

fn stem_path(path: &str) -> &str {
    path.strip_suffix(".md")
        .or_else(|| path.strip_suffix(".MD"))
        .unwrap_or(path)
}

fn dir_of(path: &str) -> &str {
    path.rsplit_once('/').map(|(dir, _)| dir).unwrap_or("")
}

/// Collect every markdown note path in the vault (dot-dirs like `.topaz` skipped).
pub fn collect_note_paths(root: &Path) -> Vec<String> {
    fn walk(dir: &Path, prefix: &str, out: &mut Vec<String>) {
        let Ok(entries) = fs::read_dir(dir) else {
            return;
        };
        let mut items: Vec<_> = entries.flatten().collect();
        items.sort_by_key(|e| e.file_name());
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
            } else if file_type.is_file() && is_markdown(&name) {
                out.push(rel);
            }
        }
    }
    let mut paths = Vec::new();
    walk(root, "", &mut paths);
    paths.sort();
    paths
}

/// Resolve a wikilink target the way the graph builder does: exact stem path,
/// relative to the source note, unique suffix, then unique basename.
fn resolve_target(source_path: &str, target: &str, note_paths: &[String]) -> Option<String> {
    let trimmed = target.trim().trim_start_matches("./");
    if trimmed.is_empty() {
        return None;
    }
    let with_md = if trimmed.to_lowercase().ends_with(".md") {
        trimmed.to_string()
    } else {
        format!("{trimmed}.md")
    };
    let lower = with_md.to_lowercase();
    let stem_lower = stem_path(&lower).to_string();

    let exact = note_paths
        .iter()
        .find(|p| p.to_lowercase() == lower || stem_path(&p.to_lowercase()) == stem_lower);
    if let Some(found) = exact {
        return Some(found.clone());
    }

    let source_dir = dir_of(source_path);
    if !source_dir.is_empty() {
        let candidate = format!("{source_dir}/{with_md}");
        let candidate_lower = candidate.to_lowercase();
        let candidate_stem = stem_path(&candidate_lower).to_string();
        if let Some(found) = note_paths.iter().find(|p| {
            p.to_lowercase() == candidate_lower || stem_path(&p.to_lowercase()) == candidate_stem
        }) {
            return Some(found.clone());
        }
        // `../Sibling` style targets
        let mut parts: Vec<&str> = source_dir.split('/').collect();
        let mut ok = true;
        for segment in with_md.split('/') {
            match segment {
                "" | "." => {}
                ".." => {
                    if parts.pop().is_none() {
                        ok = false;
                        break;
                    }
                }
                other => parts.push(other),
            }
        }
        if ok {
            let joined = parts.join("/");
            let joined_lower = joined.to_lowercase();
            let joined_stem = stem_path(&joined_lower).to_string();
            if let Some(found) = note_paths.iter().find(|p| {
                p.to_lowercase() == joined_lower || stem_path(&p.to_lowercase()) == joined_stem
            }) {
                return Some(found.clone());
            }
        }
    }

    let suffix = format!("/{lower}");
    let suffix_matches: Vec<&String> = note_paths
        .iter()
        .filter(|p| p.to_lowercase().ends_with(&suffix))
        .collect();
    if suffix_matches.len() == 1 {
        return Some(suffix_matches[0].clone());
    }

    let stem = file_stem(&with_md).to_lowercase();
    let stem_matches: Vec<&String> = note_paths
        .iter()
        .filter(|p| file_stem(p).to_lowercase() == stem)
        .collect();
    if stem_matches.len() == 1 {
        return Some(stem_matches[0].clone());
    }
    None
}

/// Rewrite one line's wikilinks/embeds outside inline code spans.
fn rewrite_line(
    line: &str,
    source_path: &str,
    renames: &[(String, String)],
    note_paths: &[String],
) -> String {
    let chars: Vec<char> = line.chars().collect();
    let mut out: Vec<char> = Vec::with_capacity(chars.len());
    let mut index = 0;
    while index < chars.len() {
        // Inline code span: copy verbatim until the closing backtick run.
        if chars[index] == '`' {
            let run = chars[index..].iter().take_while(|c| **c == '`').count();
            out.extend_from_slice(&chars[index..index + run]);
            index += run;
            while index < chars.len() {
                if chars[index] == '`' {
                    let close = chars[index..].iter().take_while(|c| **c == '`').count();
                    out.extend_from_slice(&chars[index..index + close]);
                    index += close;
                    if close == run {
                        break;
                    }
                } else {
                    out.push(chars[index]);
                    index += 1;
                }
            }
            continue;
        }
        if chars[index] == '[' && index + 1 < chars.len() && chars[index + 1] == '[' {
            // Find closing ]]
            let mut end = None;
            let mut cursor = index + 2;
            while cursor + 1 < chars.len() {
                if chars[cursor] == ']' && chars[cursor + 1] == ']' {
                    end = Some(cursor);
                    break;
                }
                cursor += 1;
            }
            if let Some(end) = end {
                let inner: String = chars[index + 2..end].iter().collect();
                let (target_part, suffix) = split_target_suffix(&inner);
                let resolved = resolve_target(source_path, target_part, note_paths);
                let renamed = resolved.as_deref().and_then(|target| {
                    renames
                        .iter()
                        .find(|(old, _)| old == target)
                        .map(|(_, new)| new.as_str())
                });
                if let Some(new_path) = renamed {
                    let new_target = if target_part.contains('/') {
                        stem_path(new_path).to_string()
                    } else {
                        file_stem(new_path).to_string()
                    };
                    out.extend(format!("[[{new_target}{suffix}]]").chars());
                } else {
                    out.extend_from_slice(&chars[index..end + 2]);
                }
                index = end + 2;
                continue;
            }
        }
        out.push(chars[index]);
        index += 1;
    }
    out.into_iter().collect()
}

fn split_target_suffix(inner: &str) -> (&str, &str) {
    let target_end = inner
        .char_indices()
        .find(|(_, c)| *c == '#' || *c == '|')
        .map(|(i, _)| i)
        .unwrap_or(inner.len());
    (&inner[..target_end], &inner[target_end..])
}

/// Rewrite wikilinks/embeds pointing at any renamed path (`old_path ->
/// new_path` pairs) in every note in the vault, preserving `#heading` /
/// `|alias` suffixes and skipping fenced and inline code.
/// `note_paths_before_move` must contain the pre-move paths.
pub fn rewrite_wikilinks_for_renames(
    root: &Path,
    renames: &[(String, String)],
    note_paths_before_move: &[String],
) -> usize {
    let active: Vec<&(String, String)> = renames.iter().filter(|(old, new)| old != new).collect();
    if active.is_empty() {
        return 0;
    }
    let mut changed_files = 0;
    // Current paths after the renames (moved files live at their new paths now).
    let mut current_paths: Vec<String> = note_paths_before_move
        .iter()
        .map(|p| {
            active
                .iter()
                .find(|(old, _)| old == p)
                .map(|(_, new)| new.clone())
                .unwrap_or_else(|| p.clone())
        })
        .collect();
    current_paths.sort();
    current_paths.dedup();

    for rel in &current_paths {
        let source_for_resolution = active
            .iter()
            .find(|(_, new)| new == rel)
            .map(|(old, _)| old.as_str())
            .unwrap_or(rel.as_str());
        let resolved = resolve_existing_file(root, rel);
        let canonical = match resolved {
            Ok((_, canonical)) => canonical,
            Err(PathError::NotFound) => continue,
            Err(err) => {
                warn!(path = %rel, error = %err, "skipping note while updating links");
                continue;
            }
        };
        let bytes = match fs::read(&canonical) {
            Ok(bytes) => bytes,
            Err(err) => {
                warn!(path = %rel, error = %err, "skipping unreadable note while updating links");
                continue;
            }
        };
        let content = match String::from_utf8(bytes) {
            Ok(content) => content,
            Err(_) => continue,
        };
        let mut fence: Option<(char, usize)> = None;
        let mut rewritten = String::with_capacity(content.len());
        for (line_idx, raw_line) in content.split_inclusive('\n').enumerate() {
            let (line, newline) = match raw_line.strip_suffix('\n') {
                Some(stripped) => (stripped.strip_suffix('\r').unwrap_or(stripped), "\n"),
                None => (raw_line, ""),
            };
            let trimmed = line.trim_start();
            let is_fence_line = trimmed.starts_with("```") || trimmed.starts_with("~~~");
            if let Some((fence_char, fence_len)) = fence {
                rewritten.push_str(raw_line);
                let run = trimmed.chars().take_while(|c| *c == fence_char).count();
                if line_idx > 0
                    && is_fence_line
                    && run >= fence_len
                    && trimmed[run..].trim().is_empty()
                {
                    fence = None;
                }
                continue;
            }
            if is_fence_line {
                let fence_char = trimmed.chars().next().unwrap_or('`');
                let fence_len = trimmed.chars().take_while(|c| *c == fence_char).count();
                fence = Some((fence_char, fence_len));
                rewritten.push_str(raw_line);
                continue;
            }
            let new_line =
                rewrite_line(line, source_for_resolution, renames, note_paths_before_move);
            rewritten.push_str(&new_line);
            rewritten.push_str(newline);
            if raw_line.ends_with("\r\n") {
                // split_inclusive keeps \r before \n; we stripped it above, restore.
                rewritten.pop();
                rewritten.push_str("\r\n");
            }
        }
        if rewritten != content {
            if let Err(err) = atomic_write(&canonical, rewritten.as_bytes()) {
                warn!(path = %rel, error = %err, "could not update links in note");
                continue;
            }
            changed_files += 1;
        }
    }
    changed_files
}

/// Rewrite wikilinks/embeds pointing at `old_path` to `new_path` in every note
/// in the vault, preserving `#heading` / `|alias` suffixes and skipping fenced
/// and inline code. `note_paths_before_move` must include `old_path`.
pub fn rewrite_wikilinks(
    root: &Path,
    old_path: &str,
    new_path: &str,
    note_paths_before_move: &[String],
) -> usize {
    rewrite_wikilinks_for_renames(
        root,
        &[(old_path.to_string(), new_path.to_string())],
        note_paths_before_move,
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rewrites_bare_path_and_preserves_suffix() {
        let paths = vec!["Alpha.md".to_string(), "sub/Beta.md".to_string()];
        let line = "see [[Alpha]] and [[Alpha#Head|me]] and ![[sub/Beta]]";
        let renames = vec![("Alpha.md".to_string(), "folder/alpha-new.md".to_string())];
        let out = rewrite_line(line, "sub/Beta.md", &renames, &paths);
        assert_eq!(
            out,
            "see [[alpha-new]] and [[alpha-new#Head|me]] and ![[sub/Beta]]"
        );
    }

    #[test]
    fn rewrites_path_style_and_skips_code() {
        let paths = vec!["sub/Beta.md".to_string()];
        let line = "`[[Beta]]` [[sub/Beta|B]]";
        let renames = vec![("sub/Beta.md".to_string(), "other/Gamma.md".to_string())];
        let out = rewrite_line(line, "Alpha.md", &renames, &paths);
        assert_eq!(out, "`[[Beta]]` [[other/Gamma|B]]");
    }

    #[test]
    fn rewrites_multiple_renamed_targets() {
        let paths = vec!["old/Alpha.md".to_string(), "old/Sub/Beta.md".to_string()];
        let line = "[[old/Alpha]] and [[old/Sub/Beta]] and [[old/Alpha#H|a]]";
        let renames = vec![
            ("old/Alpha.md".to_string(), "new/Alpha.md".to_string()),
            ("old/Sub/Beta.md".to_string(), "new/Sub/Beta.md".to_string()),
        ];
        let out = rewrite_line(line, "other.md", &renames, &paths);
        assert_eq!(
            out,
            "[[new/Alpha]] and [[new/Sub/Beta]] and [[new/Alpha#H|a]]"
        );
    }

    #[test]
    fn split_suffix() {
        assert_eq!(split_target_suffix("Note#H|A"), ("Note", "#H|A"));
        assert_eq!(split_target_suffix("Note|A"), ("Note", "|A"));
        assert_eq!(split_target_suffix("Note"), ("Note", ""));
    }
}

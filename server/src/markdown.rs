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

/// Split leading Obsidian YAML frontmatter from the note body.
pub fn split_frontmatter(content: &str) -> (&str, &str) {
    let Some(first_end) = content.find('\n') else {
        return ("", content);
    };
    if content[..first_end].trim_end_matches('\r') != "---" {
        return ("", content);
    }
    let mut offset = first_end + 1;
    while offset <= content.len() {
        let line_end = content[offset..].find('\n').map(|index| offset + index);
        let line = match line_end {
            Some(end) => &content[offset..end],
            None => &content[offset..],
        };
        let line = line.trim_end_matches('\r');
        if line == "---" || line == "..." {
            let end = line_end.map(|index| index + 1).unwrap_or(content.len());
            return (&content[..end], &content[end..]);
        }
        match line_end {
            Some(end) => offset = end + 1,
            None => break,
        }
    }
    ("", content)
}

/// Ensure a note has a level-one heading for its filename stem, preserving
/// optional leading frontmatter and all other content.
pub fn normalize_note_heading(content: &str, title: &str) -> String {
    let title = title.trim();
    let title = if title.is_empty() { "untitled" } else { title };
    let (frontmatter, rest) = split_frontmatter(content);
    if rest.trim().is_empty() {
        if frontmatter.is_empty() {
            return format!("# {title}\n");
        }
        return format!("{frontmatter}# {title}\n");
    }
    let first_line_end = rest.find('\n');
    let first_line = match first_line_end {
        Some(index) => &rest[..index],
        None => rest,
    };
    let first_line_trimmed = first_line.strip_suffix('\r').unwrap_or(first_line);
    if is_heading_line(first_line_trimmed) {
        if first_line_trimmed.trim() == format!("# {title}") {
            return content.to_string();
        }
        return match first_line_end {
            Some(index) => format!("{frontmatter}# {title}{}", &rest[index..]),
            None => format!("{frontmatter}# {title}"),
        };
    }
    format!("{frontmatter}# {title}\n\n{rest}")
}

fn is_heading_line(line: &str) -> bool {
    let trimmed = line.trim_start_matches([' ', '\t']);
    let hashes = trimmed.chars().take_while(|c| *c == '#').count();
    if !(1..=6).contains(&hashes) {
        return false;
    }
    let rest = &trimmed[hashes..];
    rest.is_empty() || rest.starts_with([' ', '\t'])
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalizes_first_heading_and_preserves_body() {
        assert_eq!(
            normalize_note_heading("# Old\n\nbody\n", "new-name"),
            "# new-name\n\nbody\n"
        );
        assert_eq!(
            normalize_note_heading("## Old\nbody\n", "new-name"),
            "# new-name\nbody\n"
        );
        assert_eq!(normalize_note_heading("", "fresh"), "# fresh\n");
        assert_eq!(
            normalize_note_heading("plain body\n", "fresh"),
            "# fresh\n\nplain body\n"
        );
    }

    #[test]
    fn leaves_matching_heading_untouched() {
        let content = "# Alpha\n\nbody\n";
        assert_eq!(normalize_note_heading(content, "Alpha"), content);
    }

    #[test]
    fn preserves_frontmatter_above_the_heading() {
        let content = "---\ntags: [alpha]\n---\n# Old\n\nbody\n";
        assert_eq!(
            normalize_note_heading(content, "new"),
            "---\ntags: [alpha]\n---\n# new\n\nbody\n"
        );
        let matching = "---\ntags: [alpha]\n---\n# Alpha\n\nbody\n";
        assert_eq!(normalize_note_heading(matching, "Alpha"), matching);
    }
}

use std::fs;

use axum::extract::{Path, Query, State};
use axum::Json;
use serde::{Deserialize, Serialize};

use crate::error::ApiError;
use crate::vault::fs::{collect_file_paths, image_mime, is_canvas, is_markdown};
use crate::vault::path_guard::resolve_existing_file;
use crate::AppState;

const MAX_QUERY_CHARS: usize = 200;
const DEFAULT_LIMIT: usize = 50;
const MAX_LIMIT: usize = 100;
const MAX_NOTE_BYTES: u64 = 2 * 1024 * 1024;

#[derive(Debug, Deserialize)]
pub struct SearchQuery {
    pub q: Option<String>,
    pub limit: Option<usize>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchHit {
    pub path: String,
    pub title: String,
    pub snippet: String,
    pub filename_match: bool,
}

#[derive(Debug, Serialize)]
pub struct SearchResponse {
    pub results: Vec<SearchHit>,
}

pub async fn search_notes(
    State(state): State<AppState>,
    Path(vault_name): Path<String>,
    Query(query): Query<SearchQuery>,
) -> Result<Json<SearchResponse>, ApiError> {
    let vault = state.find_vault(&vault_name).ok_or(ApiError::NotFound)?;
    let q = query.q.unwrap_or_default().trim().to_string();
    if q.chars().count() > MAX_QUERY_CHARS {
        return Err(ApiError::BadRequest(format!(
            "query must be {MAX_QUERY_CHARS} characters or fewer"
        )));
    }
    let limit = query.limit.unwrap_or(DEFAULT_LIMIT).min(MAX_LIMIT);

    let results = tokio::task::spawn_blocking(move || -> Result<Vec<SearchHit>, ApiError> {
        if q.is_empty() || limit == 0 {
            return Ok(Vec::new());
        }
        let terms: Vec<String> = q
            .split_whitespace()
            .map(|term| term.to_lowercase())
            .filter(|term| !term.is_empty())
            .collect();
        if terms.is_empty() {
            return Ok(Vec::new());
        }

        let mut hits = Vec::new();
        for rel in collect_file_paths(&vault.root, "")? {
            let name = rel.rsplit('/').next().unwrap_or(&rel);
            let markdown = is_markdown(name);
            if !(markdown || is_canvas(name) || image_mime(name).is_some()) {
                continue;
            }
            let Ok((_, canonical)) = resolve_existing_file(&vault.root, &rel) else {
                continue;
            };
            let lower_path = rel.to_lowercase();
            let lower_name = name.to_lowercase();
            let content = if markdown {
                match fs::metadata(&canonical) {
                    Ok(meta) if meta.len() <= MAX_NOTE_BYTES => fs::read_to_string(&canonical).ok(),
                    _ => None,
                }
            } else {
                None
            };
            let lower_content = content.as_deref().map(|body| body.to_lowercase());

            let mut score = 0_i32;
            let mut matched_all = true;
            let mut all_in_content = true;
            for term in &terms {
                let in_name = lower_name.contains(term);
                let in_path = lower_path.contains(term);
                let in_content = lower_content
                    .as_deref()
                    .is_some_and(|body| body.contains(term));
                if !(in_path || in_content) {
                    matched_all = false;
                    break;
                }
                if in_name {
                    score += 10;
                } else if in_path {
                    score += 5;
                }
                if in_content {
                    score += 2;
                } else {
                    all_in_content = false;
                }
            }
            if !matched_all {
                continue;
            }
            if all_in_content {
                score += 1;
            }

            let title = name.strip_suffix(".md").unwrap_or(name).to_string();
            hits.push((
                (-score, rel.clone()),
                SearchHit {
                    path: rel,
                    title,
                    snippet: content
                        .as_deref()
                        .map(|body| snippet_for(body, &terms))
                        .unwrap_or_default(),
                    filename_match: terms.iter().all(|term| lower_path.contains(term)),
                },
            ));
        }

        hits.sort_by(|a, b| a.0.cmp(&b.0));
        Ok(hits.into_iter().take(limit).map(|(_, hit)| hit).collect())
    })
    .await
    .map_err(|err| ApiError::Internal(anyhow::Error::new(err)))??;

    Ok(Json(SearchResponse { results }))
}

/// A short single-line excerpt around the first matching word in the body.
fn snippet_for(content: &str, terms: &[String]) -> String {
    // Skip leading YAML frontmatter so snippets show prose, not properties.
    let mut body = content;
    if let Some(rest) = content.strip_prefix("---\n") {
        if let Some(end) = rest.find("\n---") {
            body = &rest[end + 4..];
        }
    }
    let lower = body.to_lowercase();
    let at = terms
        .iter()
        .filter_map(|term| lower.find(term))
        .min()
        .unwrap_or(0);
    let at = at.min(body.len());
    let start = body.floor_char_boundary(at.saturating_sub(40));
    let end = body.ceil_char_boundary((at + 100).min(body.len()));
    body[start..end]
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

use std::fs;
use std::path::Path as FsPath;

use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde::{Deserialize, Serialize};

use crate::error::ApiError;
use crate::markdown::{extract_title, normalize_note_heading};
use crate::vault::fs::{atomic_write, content_hash, copy_note, move_note, mtime_millis};
use crate::vault::path_guard::{resolve_existing_note, resolve_note_for_write, PathError};
use crate::AppState;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NoteResponse {
    pub path: String,
    pub title: String,
    pub content: String,
    pub hash: String,
    pub mtime: i64,
}

#[derive(Debug, Serialize)]
pub struct ConflictResponse {
    pub error: String,
    pub current: Option<NoteResponse>,
}

#[derive(Debug, Deserialize)]
pub struct NoteQuery {
    pub path: Option<String>,
}

fn require_path(query: NoteQuery) -> Result<String, ApiError> {
    query
        .path
        .filter(|path| !path.is_empty())
        .ok_or_else(|| ApiError::BadRequest("path query parameter is required".into()))
}

fn note_from_disk(root: &FsPath, rel: &str) -> Result<Option<NoteResponse>, PathError> {
    let (relative, canonical) = match resolve_existing_note(root, rel) {
        Ok(found) => found,
        Err(PathError::NotFound) => return Ok(None),
        Err(PathError::Io(err)) if err.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(err) => return Err(err),
    };
    let bytes = fs::read(&canonical)?;
    let content = String::from_utf8(bytes.clone()).map_err(|_| PathError::NotUtf8)?;
    let meta = fs::metadata(&canonical)?;
    let rel_str = relative.to_string_lossy().replace('\\', "/");
    Ok(Some(NoteResponse {
        title: extract_title(&content, &rel_str),
        path: rel_str,
        content,
        hash: content_hash(&bytes),
        mtime: mtime_millis(&meta),
    }))
}

fn note_from_content(rel: &str, content: String, mtime: i64) -> NoteResponse {
    let hash = content_hash(content.as_bytes());
    NoteResponse {
        title: extract_title(&content, rel),
        path: rel.to_string(),
        content,
        hash,
        mtime,
    }
}

pub async fn get_note(
    State(state): State<AppState>,
    Path(vault_name): Path<String>,
    Query(query): Query<NoteQuery>,
) -> Result<Json<NoteResponse>, ApiError> {
    let vault = state.find_vault(&vault_name).ok_or(ApiError::NotFound)?;
    let path = require_path(query)?;
    let note = tokio::task::spawn_blocking(move || note_from_disk(&vault.root, &path))
        .await
        .map_err(|err| ApiError::Internal(anyhow::Error::new(err)))??;
    note.map(Json).ok_or(ApiError::NotFound)
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateNoteRequest {
    pub path: String,
    pub content: String,
    pub base_hash: Option<String>,
}

enum SaveOutcome {
    Saved(NoteResponse),
    Conflict(Option<NoteResponse>),
}

pub async fn put_note(
    State(state): State<AppState>,
    Path(vault_name): Path<String>,
    Json(payload): Json<UpdateNoteRequest>,
) -> Result<Response, ApiError> {
    let vault = state.find_vault(&vault_name).ok_or(ApiError::NotFound)?;

    let outcome = tokio::task::spawn_blocking(move || -> Result<SaveOutcome, ApiError> {
        let existing = note_from_disk(&vault.root, &payload.path)?;
        match &existing {
            Some(current) => {
                if payload.base_hash.as_deref() != Some(current.hash.as_str()) {
                    return Ok(SaveOutcome::Conflict(existing));
                }
            }
            None => {
                if payload.base_hash.is_some() {
                    return Ok(SaveOutcome::Conflict(None));
                }
            }
        }

        let (relative, target) = resolve_note_for_write(&vault.root, &payload.path)?;
        atomic_write(&target, payload.content.as_bytes())?;
        let meta = fs::metadata(&target)?;
        let rel_str = relative.to_string_lossy().replace('\\', "/");
        let note = note_from_content(&rel_str, payload.content, mtime_millis(&meta));
        Ok(SaveOutcome::Saved(note))
    })
    .await
    .map_err(|err| ApiError::Internal(anyhow::Error::new(err)))??;

    match outcome {
        SaveOutcome::Saved(note) => Ok(Json(note).into_response()),
        SaveOutcome::Conflict(current) => Ok((
            StatusCode::CONFLICT,
            Json(ConflictResponse {
                error: "note changed on disk".into(),
                current,
            }),
        )
            .into_response()),
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateNoteRequest {
    pub path: String,
    pub content: Option<String>,
}

enum CreateOutcome {
    Created(NoteResponse),
    Exists(Option<NoteResponse>),
}

pub async fn create_note(
    State(state): State<AppState>,
    Path(vault_name): Path<String>,
    Json(payload): Json<CreateNoteRequest>,
) -> Result<Response, ApiError> {
    let vault = state.find_vault(&vault_name).ok_or(ApiError::NotFound)?;

    let outcome = tokio::task::spawn_blocking(move || -> Result<CreateOutcome, ApiError> {
        let existing = note_from_disk(&vault.root, &payload.path)?;
        if existing.is_some() {
            return Ok(CreateOutcome::Exists(existing));
        }

        let raw_content = payload.content.unwrap_or_default();
        let content = if raw_content.trim().is_empty() {
            format!("# {}\n", title_for_path(&payload.path))
        } else {
            raw_content
        };
        let (relative, target) = resolve_note_for_write(&vault.root, &payload.path)?;
        // Re-check after resolving in case the target appeared meanwhile.
        if target.exists() {
            return Ok(CreateOutcome::Exists(note_from_disk(
                &vault.root,
                &payload.path,
            )?));
        }
        atomic_write(&target, content.as_bytes())?;
        let meta = fs::metadata(&target)?;
        let rel_str = relative.to_string_lossy().replace('\\', "/");
        Ok(CreateOutcome::Created(note_from_content(
            &rel_str,
            content,
            mtime_millis(&meta),
        )))
    })
    .await
    .map_err(|err| ApiError::Internal(anyhow::Error::new(err)))??;

    match outcome {
        CreateOutcome::Created(note) => Ok((StatusCode::CREATED, Json(note)).into_response()),
        CreateOutcome::Exists(current) => Ok((
            StatusCode::CONFLICT,
            Json(ConflictResponse {
                error: "note already exists".into(),
                current,
            }),
        )
            .into_response()),
    }
}

pub async fn delete_note(
    State(state): State<AppState>,
    Path(vault_name): Path<String>,
    Query(query): Query<NoteQuery>,
) -> Result<StatusCode, ApiError> {
    let vault = state.find_vault(&vault_name).ok_or(ApiError::NotFound)?;
    let path = require_path(query)?;
    tokio::task::spawn_blocking(move || -> Result<(), ApiError> {
        let (_, canonical) = resolve_existing_note(&vault.root, &path)?;
        fs::remove_file(canonical)?;
        Ok(())
    })
    .await
    .map_err(|err| ApiError::Internal(anyhow::Error::new(err)))??;
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FileTargetRequest {
    pub path: String,
    pub target_path: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MoveNoteRequest {
    pub path: String,
    pub target_path: String,
    pub content: Option<String>,
}

fn title_for_path(rel: &str) -> String {
    FsPath::new(rel)
        .file_stem()
        .and_then(|stem| stem.to_str())
        .unwrap_or("untitled")
        .to_string()
}

fn write_normalized_heading(
    root: &FsPath,
    rel: &str,
    override_content: Option<&str>,
) -> Result<(), ApiError> {
    let (_, target) = resolve_existing_note(root, rel)?;
    let base = match override_content {
        Some(content) => content.to_string(),
        None => {
            let bytes = fs::read(&target)?;
            match String::from_utf8(bytes) {
                Ok(text) => text,
                Err(_) => return Ok(()),
            }
        }
    };
    let normalized = normalize_note_heading(&base, &title_for_path(rel));
    if override_content.is_some() || normalized != base {
        atomic_write(&target, normalized.as_bytes())?;
    }
    Ok(())
}

pub async fn move_note_handler(
    State(state): State<AppState>,
    Path(vault_name): Path<String>,
    Json(payload): Json<MoveNoteRequest>,
) -> Result<Json<NoteResponse>, ApiError> {
    let vault = state.find_vault(&vault_name).ok_or(ApiError::NotFound)?;
    let note = tokio::task::spawn_blocking(move || -> Result<NoteResponse, ApiError> {
        let source_title = title_for_path(&payload.path);
        let moved_to = move_note(&vault.root, &payload.path, &payload.target_path)?;
        if payload.content.is_some() || source_title != title_for_path(&moved_to) {
            write_normalized_heading(&vault.root, &moved_to, payload.content.as_deref())?;
        }
        note_from_disk(&vault.root, &moved_to)?.ok_or(ApiError::NotFound)
    })
    .await
    .map_err(|err| ApiError::Internal(anyhow::Error::new(err)))??;
    Ok(Json(note))
}

pub async fn copy_note_handler(
    State(state): State<AppState>,
    Path(vault_name): Path<String>,
    Json(payload): Json<FileTargetRequest>,
) -> Result<Json<NoteResponse>, ApiError> {
    let vault = state.find_vault(&vault_name).ok_or(ApiError::NotFound)?;
    let note = tokio::task::spawn_blocking(move || -> Result<NoteResponse, ApiError> {
        let copied_to = copy_note(&vault.root, &payload.path, &payload.target_path)?;
        write_normalized_heading(&vault.root, &copied_to, None)?;
        note_from_disk(&vault.root, &copied_to)?.ok_or(ApiError::NotFound)
    })
    .await
    .map_err(|err| ApiError::Internal(anyhow::Error::new(err)))??;
    Ok(Json(note))
}

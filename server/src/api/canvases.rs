use std::fs;
use std::io;

use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde::{Deserialize, Serialize};

use crate::canvas::{create_canvas, read_canvas, validate_canvas_content, CanvasError, CanvasFile};
use crate::error::ApiError;
use crate::vault::fs::{atomic_write, content_hash, mtime_millis};
use crate::vault::path_guard::{resolve_canvas_for_write, PathError};
use crate::AppState;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CanvasResponse {
    pub path: String,
    pub content: String,
    pub hash: String,
    pub mtime: i64,
}

impl From<CanvasFile> for CanvasResponse {
    fn from(file: CanvasFile) -> Self {
        Self {
            path: file.path,
            content: file.content,
            hash: file.hash,
            mtime: file.mtime,
        }
    }
}

#[derive(Debug, Serialize)]
pub struct CanvasConflictResponse {
    pub error: String,
    pub current: Option<CanvasResponse>,
}

#[derive(Debug, Deserialize)]
pub struct CanvasQuery {
    pub path: Option<String>,
}

pub async fn get_canvas(
    State(state): State<AppState>,
    Path(vault_name): Path<String>,
    Query(query): Query<CanvasQuery>,
) -> Result<Json<CanvasResponse>, ApiError> {
    let vault = state.find_vault(&vault_name).ok_or(ApiError::NotFound)?;
    let path = query
        .path
        .filter(|path| !path.is_empty())
        .ok_or_else(|| ApiError::BadRequest("path query parameter is required".into()))?;
    let file = tokio::task::spawn_blocking(move || read_canvas(&vault.root, &path))
        .await
        .map_err(|err| ApiError::Internal(anyhow::Error::new(err)))??;
    Ok(Json(file.into()))
}

#[derive(Debug, Deserialize)]
pub struct CreateCanvasRequest {
    #[serde(default)]
    pub path: Option<String>,
}

pub async fn create_canvas_handler(
    State(state): State<AppState>,
    Path(vault_name): Path<String>,
    Json(payload): Json<CreateCanvasRequest>,
) -> Result<Response, ApiError> {
    let vault = state.find_vault(&vault_name).ok_or(ApiError::NotFound)?;
    let requested = payload.path.unwrap_or_default();
    let created = tokio::task::spawn_blocking(move || create_canvas(&vault.root, &requested))
        .await
        .map_err(|err| ApiError::Internal(anyhow::Error::new(err)))?;

    match created {
        Ok(file) => Ok((StatusCode::CREATED, Json(CanvasResponse::from(file))).into_response()),
        Err(CanvasError::Path(PathError::AlreadyExists)) => Ok((
            StatusCode::CONFLICT,
            Json(serde_json::json!({ "error": "canvas already exists" })),
        )
            .into_response()),
        Err(err) => Err(err.into()),
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateCanvasRequest {
    pub path: String,
    pub content: String,
    pub base_hash: Option<String>,
}

enum SaveOutcome {
    Saved(CanvasResponse),
    Conflict(Option<CanvasResponse>),
}

pub async fn put_canvas(
    State(state): State<AppState>,
    Path(vault_name): Path<String>,
    Json(payload): Json<UpdateCanvasRequest>,
) -> Result<Response, ApiError> {
    let vault = state.find_vault(&vault_name).ok_or(ApiError::NotFound)?;
    let max_bytes = (state.config.max_upload_mb as usize)
        .saturating_mul(1024 * 1024)
        .max(1);

    let outcome = tokio::task::spawn_blocking(move || -> Result<SaveOutcome, ApiError> {
        validate_canvas_content(&payload.content, max_bytes)?;

        let existing = match read_canvas(&vault.root, &payload.path) {
            Ok(file) => Some(file),
            Err(CanvasError::Path(PathError::NotFound)) => None,
            Err(CanvasError::Io(err)) if err.kind() == io::ErrorKind::NotFound => None,
            Err(err) => return Err(err.into()),
        };
        match existing {
            Some(current) => {
                if payload.base_hash.as_deref() != Some(current.hash.as_str()) {
                    return Ok(SaveOutcome::Conflict(Some(current.into())));
                }
            }
            None => {
                if payload.base_hash.is_some() {
                    return Ok(SaveOutcome::Conflict(None));
                }
            }
        }

        let (relative, target) = resolve_canvas_for_write(&vault.root, &payload.path)?;
        atomic_write(&target, payload.content.as_bytes())?;
        let meta = fs::metadata(&target)?;
        let rel_str = relative.to_string_lossy().replace('\\', "/");
        let file = CanvasFile {
            path: rel_str,
            content: payload.content.clone(),
            hash: content_hash(payload.content.as_bytes()),
            mtime: mtime_millis(&meta),
        };
        Ok(SaveOutcome::Saved(file.into()))
    })
    .await
    .map_err(|err| ApiError::Internal(anyhow::Error::new(err)))??;

    match outcome {
        SaveOutcome::Saved(canvas) => Ok(Json(canvas).into_response()),
        SaveOutcome::Conflict(current) => Ok((
            StatusCode::CONFLICT,
            Json(CanvasConflictResponse {
                error: "canvas changed on disk".into(),
                current,
            }),
        )
            .into_response()),
    }
}

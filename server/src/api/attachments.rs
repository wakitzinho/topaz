use std::fs;
use std::path::Path as FsPath;

use axum::body::Body;
use axum::extract::multipart::MultipartError;
use axum::extract::{Multipart, Path, Query, State};
use axum::http::{header, HeaderValue, StatusCode};
use axum::response::Response;
use axum::Json;
use serde::{Deserialize, Serialize};

use crate::error::ApiError;
use crate::vault::fs::{atomic_write, image_mime};
use crate::vault::path_guard::{resolve_existing_file, resolve_file_for_write, PathError};
use crate::AppState;

#[derive(Debug, Serialize)]
pub struct AttachmentResponse {
    pub path: String,
}

fn require_image_mime(path: &str) -> Result<&'static str, ApiError> {
    image_mime(path).ok_or_else(|| {
        ApiError::BadRequest(
            "unsupported attachment type (allowed: png, jpg, jpeg, gif, webp, avif)".into(),
        )
    })
}

/// Resolve the requested attachment path. If a relative link from a nested
/// note points at a vault-root attachment (e.g. `pictures/chart.png`), retry
/// by dropping leading folders, matching how Obsidian resolves attachment
/// references without ever leaving the vault.
fn resolve_attachment(
    root: &FsPath,
    rel: &str,
) -> Result<(std::path::PathBuf, std::path::PathBuf), PathError> {
    match resolve_existing_file(root, rel) {
        Ok(found) => Ok(found),
        Err(PathError::NotFound) => {
            let parts: Vec<&str> = rel.split('/').collect();
            for start in 1..parts.len() {
                let candidate = parts[start..].join("/");
                match resolve_existing_file(root, &candidate) {
                    Ok(found) => return Ok(found),
                    Err(PathError::NotFound) => continue,
                    Err(err) => return Err(err),
                }
            }
            Err(PathError::NotFound)
        }
        Err(err) => Err(err),
    }
}

pub async fn get_attachment(
    State(state): State<AppState>,
    Path((vault_name, rel)): Path<(String, String)>,
) -> Result<Response, ApiError> {
    let vault = state.find_vault(&vault_name).ok_or(ApiError::NotFound)?;
    let mime = require_image_mime(&rel)?;

    let bytes = tokio::task::spawn_blocking(move || -> Result<Vec<u8>, ApiError> {
        let (_, canonical) = resolve_attachment(&vault.root, &rel)?;
        Ok(fs::read(&canonical)?)
    })
    .await
    .map_err(|err| ApiError::Internal(anyhow::Error::new(err)))??;

    let mut response = Response::new(Body::from(bytes));
    response
        .headers_mut()
        .insert(header::CONTENT_TYPE, HeaderValue::from_static(mime));
    response.headers_mut().insert(
        header::X_CONTENT_TYPE_OPTIONS,
        HeaderValue::from_static("nosniff"),
    );
    Ok(response)
}

fn upload_error(err: MultipartError) -> ApiError {
    if err.status() == StatusCode::PAYLOAD_TOO_LARGE {
        ApiError::PayloadTooLarge
    } else {
        ApiError::BadRequest(format!("invalid upload: {err}"))
    }
}

fn safe_filename(filename: Option<String>) -> Option<String> {
    let name = filename?;
    let leaf = name
        .rsplit(['/', '\\'])
        .next()
        .unwrap_or(&name)
        .trim()
        .to_string();
    if leaf.is_empty() || leaf == "." || leaf == ".." {
        None
    } else {
        Some(leaf)
    }
}

pub async fn upload_attachment(
    State(state): State<AppState>,
    Path(vault_name): Path<String>,
    mut multipart: Multipart,
) -> Result<(StatusCode, Json<AttachmentResponse>), ApiError> {
    let vault = state.find_vault(&vault_name).ok_or(ApiError::NotFound)?;
    let mut requested_path: Option<String> = None;
    let mut upload: Option<(Option<String>, Vec<u8>)> = None;

    while let Some(field) = multipart.next_field().await.map_err(upload_error)? {
        let field_name = field.name().map(str::to_owned);
        match field_name.as_deref() {
            Some("path") => {
                let value = field.text().await.map_err(upload_error)?;
                if requested_path.replace(value).is_some() {
                    return Err(ApiError::BadRequest(
                        "attachment path was sent more than once".into(),
                    ));
                }
            }
            Some("file") | Some("image") => {
                if upload.is_some() {
                    return Err(ApiError::BadRequest(
                        "only one image can be uploaded at a time".into(),
                    ));
                }
                let filename = field.file_name().map(str::to_owned);
                let bytes = field.bytes().await.map_err(upload_error)?;
                upload = Some((filename, bytes.to_vec()));
            }
            _ => {}
        }
    }

    let (filename, bytes) =
        upload.ok_or_else(|| ApiError::BadRequest("image file is required".into()))?;
    let rel = match requested_path {
        Some(value) if !value.trim().is_empty() => value,
        _ => {
            let leaf = safe_filename(filename)
                .ok_or_else(|| ApiError::BadRequest("image filename is required".into()))?;
            format!("attachments/{leaf}")
        }
    };
    require_image_mime(&rel)?;

    let saved_path = tokio::task::spawn_blocking(move || -> Result<String, ApiError> {
        let (relative, target) = resolve_file_for_write(&vault.root, &rel)?;
        match fs::symlink_metadata(&target) {
            Ok(_) => return Err(PathError::AlreadyExists.into()),
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => {}
            Err(err) => return Err(err.into()),
        }
        atomic_write(&target, &bytes)?;
        Ok(relative.to_string_lossy().replace('\\', "/"))
    })
    .await
    .map_err(|err| ApiError::Internal(anyhow::Error::new(err)))??;

    Ok((
        StatusCode::CREATED,
        Json(AttachmentResponse { path: saved_path }),
    ))
}

#[derive(Debug, Deserialize)]
pub struct DeleteAttachmentQuery {
    pub path: Option<String>,
    pub mode: Option<String>,
}

/// Delete an image attachment, mirroring note deletion: `mode=trash` moves
/// it under `.topaz/trash` (restorable from disk), anything else removes it
/// permanently. Only the exact requested path is removed — the fuzzy
/// link-resolution fallback used for serving never applies to deletes.
pub async fn delete_attachment(
    State(state): State<AppState>,
    Path(vault_name): Path<String>,
    Query(query): Query<DeleteAttachmentQuery>,
) -> Result<StatusCode, ApiError> {
    let vault = state.find_vault(&vault_name).ok_or(ApiError::NotFound)?;
    let mode = query.mode.unwrap_or_else(|| "permanent".to_string());
    if !matches!(mode.as_str(), "trash" | "permanent") {
        return Err(ApiError::BadRequest(
            "mode must be trash or permanent".into(),
        ));
    }
    let path = query
        .path
        .filter(|path| !path.is_empty())
        .ok_or_else(|| ApiError::BadRequest("path query parameter is required".into()))?;
    if path.starts_with(".topaz/") || path == ".topaz" {
        return Err(ApiError::BadRequest("cannot delete topaz metadata".into()));
    }
    require_image_mime(&path)?;
    tokio::task::spawn_blocking(move || -> Result<(), ApiError> {
        let (relative, canonical) = resolve_existing_file(&vault.root, &path)?;
        if mode == "trash" {
            crate::api::notes::move_to_trash(&vault.root, &relative, &canonical)?;
        } else {
            fs::remove_file(canonical)?;
        }
        Ok(())
    })
    .await
    .map_err(|err| ApiError::Internal(anyhow::Error::new(err)))??;
    Ok(StatusCode::NO_CONTENT)
}

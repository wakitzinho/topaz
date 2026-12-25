use axum::extract::multipart::MultipartError;
use axum::extract::{Multipart, Path, Query, State};
use axum::http::StatusCode;
use axum::Json;
use serde::{Deserialize, Serialize};

use crate::canvas::rewrite_canvas_file_refs;
use crate::error::ApiError;
use crate::links::{collect_note_paths, rewrite_wikilinks_for_renames};
use crate::vault::create::{create_vault, import_vault, MAX_IMPORT_FILES};
use crate::vault::fs::{
    collect_file_paths, create_folder as create_folder_fs, list_children, rename_folder, FileEntry,
};
use crate::AppState;

#[derive(Debug, Serialize)]
pub struct VaultDto {
    pub name: String,
}

#[derive(Debug, Serialize)]
pub struct VaultsResponse {
    pub vaults: Vec<VaultDto>,
}

pub async fn list_vaults(State(state): State<AppState>) -> Json<VaultsResponse> {
    let vaults = state
        .vault_list()
        .into_iter()
        .map(|vault| VaultDto { name: vault.name })
        .collect();
    Json(VaultsResponse { vaults })
}

#[derive(Debug, Deserialize)]
pub struct CreateVaultRequest {
    pub name: String,
}

pub async fn create_vault_handler(
    State(state): State<AppState>,
    Json(payload): Json<CreateVaultRequest>,
) -> Result<(StatusCode, Json<VaultDto>), ApiError> {
    let state_task = state.clone();
    let created = tokio::task::spawn_blocking(move || -> Result<VaultDto, ApiError> {
        let vault = create_vault(&state_task.config.vaults_dir, &payload.name)?;
        state_task.refresh_vaults()?;
        Ok(VaultDto { name: vault.name })
    })
    .await
    .map_err(|err| ApiError::Internal(anyhow::Error::new(err)))??;

    Ok((StatusCode::CREATED, Json(created)))
}

pub async fn import_vault_handler(
    State(state): State<AppState>,
    mut multipart: Multipart,
) -> Result<(StatusCode, Json<VaultDto>), ApiError> {
    let mut name: Option<String> = None;
    let mut files: Vec<(String, Vec<u8>)> = Vec::new();
    let mut pending_path: Option<String> = None;

    while let Some(field) = multipart.next_field().await.map_err(upload_error)? {
        let field_name = field.name().map(str::to_owned);
        match field_name.as_deref() {
            Some("name") => {
                let value = field.text().await.map_err(upload_error)?;
                if name.replace(value).is_some() {
                    return Err(ApiError::BadRequest(
                        "vault name was sent more than once".into(),
                    ));
                }
            }
            Some("path") => {
                if pending_path.is_some() {
                    return Err(ApiError::BadRequest("file path is missing its file".into()));
                }
                pending_path = Some(field.text().await.map_err(upload_error)?);
            }
            Some("file") => {
                let path = pending_path.take().ok_or_else(|| {
                    ApiError::BadRequest("uploaded file is missing its path".into())
                })?;
                if files.len() >= MAX_IMPORT_FILES {
                    return Err(ApiError::BadRequest(format!(
                        "too many files in this folder (limit {MAX_IMPORT_FILES})"
                    )));
                }
                let bytes = field.bytes().await.map_err(upload_error)?;
                files.push((path, bytes.to_vec()));
            }
            _ => {}
        }
    }

    if pending_path.is_some() {
        return Err(ApiError::BadRequest("file path is missing its file".into()));
    }
    let name = name.ok_or_else(|| ApiError::BadRequest("vault name is required".into()))?;

    let state_task = state.clone();
    let created = tokio::task::spawn_blocking(move || -> Result<VaultDto, ApiError> {
        let vault = import_vault(&state_task.config.vaults_dir, &name, &files)?;
        state_task.refresh_vaults()?;
        Ok(VaultDto { name: vault.name })
    })
    .await
    .map_err(|err| ApiError::Internal(anyhow::Error::new(err)))??;

    Ok((StatusCode::CREATED, Json(created)))
}

fn upload_error(err: MultipartError) -> ApiError {
    if err.status() == StatusCode::PAYLOAD_TOO_LARGE {
        ApiError::PayloadTooLarge
    } else {
        ApiError::BadRequest(format!("invalid upload: {err}"))
    }
}

#[derive(Debug, Deserialize)]
pub struct FilesQuery {
    pub path: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct FilesResponse {
    pub path: String,
    pub entries: Vec<FileEntry>,
}

pub async fn list_files(
    State(state): State<AppState>,
    Path(vault_name): Path<String>,
    Query(query): Query<FilesQuery>,
) -> Result<Json<FilesResponse>, ApiError> {
    let vault = state.find_vault(&vault_name).ok_or(ApiError::NotFound)?;
    let path = query.path.unwrap_or_default();
    if path.starts_with('/') || path.contains('\\') || path.contains('\0') {
        return Err(ApiError::BadRequest("invalid path".into()));
    }
    let list_path = path.clone();
    let entries = tokio::task::spawn_blocking(move || list_children(&vault.root, &list_path))
        .await
        .map_err(|err| ApiError::Internal(anyhow::Error::new(err)))??;
    Ok(Json(FilesResponse { path, entries }))
}

#[derive(Debug, Deserialize)]
pub struct CreateFolderRequest {
    pub path: String,
}

#[derive(Debug, Serialize)]
pub struct FolderResponse {
    pub path: String,
}

pub async fn create_folder_handler(
    State(state): State<AppState>,
    Path(vault_name): Path<String>,
    Json(payload): Json<CreateFolderRequest>,
) -> Result<(StatusCode, Json<FolderResponse>), ApiError> {
    let vault = state.find_vault(&vault_name).ok_or(ApiError::NotFound)?;
    let path = tokio::task::spawn_blocking(move || create_folder_fs(&vault.root, &payload.path))
        .await
        .map_err(|err| ApiError::Internal(anyhow::Error::new(err)))??;
    Ok((StatusCode::CREATED, Json(FolderResponse { path })))
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RenameFolderRequest {
    pub path: String,
    pub target_path: String,
    pub update_links: Option<bool>,
}

pub async fn rename_folder_handler(
    State(state): State<AppState>,
    Path(vault_name): Path<String>,
    Json(payload): Json<RenameFolderRequest>,
) -> Result<Json<FolderResponse>, ApiError> {
    let vault = state.find_vault(&vault_name).ok_or(ApiError::NotFound)?;
    let update_links = payload.update_links.unwrap_or(false);
    let renamed = tokio::task::spawn_blocking(move || -> Result<String, ApiError> {
        let paths_before = if update_links {
            collect_file_paths(&vault.root, &payload.path)?
        } else {
            Vec::new()
        };
        let note_paths_before = if update_links {
            collect_note_paths(&vault.root)
        } else {
            Vec::new()
        };
        let moved_to = rename_folder(&vault.root, &payload.path, &payload.target_path)?;
        if update_links {
            let prefix = format!("{}/", payload.path);
            let renames: Vec<(String, String)> = paths_before
                .iter()
                .filter(|old| old.starts_with(&prefix))
                .map(|old| {
                    let new = format!("{moved_to}{}", &old[payload.path.len()..]);
                    (old.clone(), new)
                })
                .collect();
            let note_renames: Vec<(String, String)> = renames
                .iter()
                .filter(|(old, _)| old.to_ascii_lowercase().ends_with(".md"))
                .cloned()
                .collect();
            rewrite_wikilinks_for_renames(&vault.root, &note_renames, &note_paths_before);
            for (old, new) in &renames {
                rewrite_canvas_file_refs(&vault.root, old, new);
            }
        }
        Ok(moved_to)
    })
    .await
    .map_err(|err| ApiError::Internal(anyhow::Error::new(err)))??;
    Ok(Json(FolderResponse { path: renamed }))
}

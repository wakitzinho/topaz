use axum::body::Body;
use axum::extract::{Multipart, Path, State};
use axum::http::{header, HeaderValue, StatusCode};
use axum::response::Response;
use axum::Json;

use crate::error::ApiError;
use crate::settings::{
    font_mime, read_settings, remove_custom_font, resolve_font_file, store_custom_font,
    write_settings, CustomFont, SettingsError, VaultSettings,
};
use crate::AppState;

fn settings_error(err: SettingsError) -> ApiError {
    match err {
        SettingsError::Invalid(message) => ApiError::BadRequest(message),
        SettingsError::Io(err) => ApiError::Internal(anyhow::Error::new(err)),
    }
}

pub async fn get_settings(
    State(state): State<AppState>,
    Path(vault_name): Path<String>,
) -> Result<Json<VaultSettings>, ApiError> {
    let vault = state.find_vault(&vault_name).ok_or(ApiError::NotFound)?;
    let settings = tokio::task::spawn_blocking(move || read_settings(&vault.root))
        .await
        .map_err(|err| ApiError::Internal(anyhow::Error::new(err)))??;
    Ok(Json(settings))
}

pub async fn put_settings(
    State(state): State<AppState>,
    Path(vault_name): Path<String>,
    Json(payload): Json<VaultSettings>,
) -> Result<Json<VaultSettings>, ApiError> {
    let vault = state.find_vault(&vault_name).ok_or(ApiError::NotFound)?;
    let settings = payload.clone();
    tokio::task::spawn_blocking(move || write_settings(&vault.root, &settings))
        .await
        .map_err(|err| ApiError::Internal(anyhow::Error::new(err)))?
        .map_err(settings_error)?;
    Ok(Json(payload))
}

pub async fn upload_font(
    State(state): State<AppState>,
    Path(vault_name): Path<String>,
    mut multipart: Multipart,
) -> Result<(StatusCode, Json<CustomFont>), ApiError> {
    let vault = state.find_vault(&vault_name).ok_or(ApiError::NotFound)?;
    let mut upload: Option<(Option<String>, Vec<u8>)> = None;
    while let Some(field) = multipart
        .next_field()
        .await
        .map_err(|err| ApiError::BadRequest(format!("invalid upload: {err}")))?
    {
        if field.name() == Some("file") || field.name() == Some("font") {
            if upload.is_some() {
                return Err(ApiError::BadRequest(
                    "only one font can be uploaded at a time".into(),
                ));
            }
            let filename = field.file_name().map(str::to_owned);
            let bytes = field
                .bytes()
                .await
                .map_err(|err| ApiError::BadRequest(format!("invalid upload: {err}")))?;
            upload = Some((filename, bytes.to_vec()));
        }
    }
    let (filename, bytes) =
        upload.ok_or_else(|| ApiError::BadRequest("font file is required".into()))?;
    let filename =
        filename.ok_or_else(|| ApiError::BadRequest("font filename is required".into()))?;
    let font = tokio::task::spawn_blocking(move || {
        store_custom_font(&vault.root, &filename, &bytes).map_err(|err| {
            if err.kind() == std::io::ErrorKind::InvalidInput {
                ApiError::BadRequest(err.to_string())
            } else {
                ApiError::Internal(anyhow::Error::new(err))
            }
        })
    })
    .await
    .map_err(|err| ApiError::Internal(anyhow::Error::new(err)))??;
    Ok((StatusCode::CREATED, Json(font)))
}

pub async fn get_font(
    State(state): State<AppState>,
    Path((vault_name, file)): Path<(String, String)>,
) -> Result<Response, ApiError> {
    let vault = state.find_vault(&vault_name).ok_or(ApiError::NotFound)?;
    let mime =
        font_mime(&file).ok_or_else(|| ApiError::BadRequest("unsupported font type".into()))?;
    let bytes = tokio::task::spawn_blocking(move || -> Result<Vec<u8>, ApiError> {
        let canonical = resolve_font_file(&vault.root, &file).map_err(|_err| ApiError::NotFound)?;
        Ok(std::fs::read(&canonical)?)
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

pub async fn delete_font(
    State(state): State<AppState>,
    Path((vault_name, file)): Path<(String, String)>,
) -> Result<Json<VaultSettings>, ApiError> {
    let vault = state.find_vault(&vault_name).ok_or(ApiError::NotFound)?;
    let settings = tokio::task::spawn_blocking(move || remove_custom_font(&vault.root, &file))
        .await
        .map_err(|err| ApiError::Internal(anyhow::Error::new(err)))?
        .map_err(settings_error)?;
    Ok(Json(settings))
}

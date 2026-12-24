use axum::extract::{Path, State};
use axum::Json;

use crate::error::ApiError;
use crate::graph::{
    build_graph, ensure_graph_config, read_graph_settings, write_graph_settings, GraphConfigError,
    GraphData, GraphSettings,
};
use crate::AppState;

pub async fn get_graph(
    State(state): State<AppState>,
    Path(vault_name): Path<String>,
) -> Result<Json<GraphData>, ApiError> {
    let vault = state.find_vault(&vault_name).ok_or(ApiError::NotFound)?;
    let graph = tokio::task::spawn_blocking(move || -> std::io::Result<GraphData> {
        ensure_graph_config(&vault.root)?;
        build_graph(&vault.root)
    })
    .await
    .map_err(|err| ApiError::Internal(anyhow::Error::new(err)))??;
    Ok(Json(graph))
}

pub async fn get_graph_settings(
    State(state): State<AppState>,
    Path(vault_name): Path<String>,
) -> Result<Json<GraphSettings>, ApiError> {
    let vault = state.find_vault(&vault_name).ok_or(ApiError::NotFound)?;
    let settings = tokio::task::spawn_blocking(move || read_graph_settings(&vault.root))
        .await
        .map_err(|err| ApiError::Internal(anyhow::Error::new(err)))??;
    Ok(Json(settings))
}

pub async fn put_graph_settings(
    State(state): State<AppState>,
    Path(vault_name): Path<String>,
    Json(payload): Json<GraphSettings>,
) -> Result<Json<GraphSettings>, ApiError> {
    let vault = state.find_vault(&vault_name).ok_or(ApiError::NotFound)?;
    let settings = payload.clone();
    tokio::task::spawn_blocking(move || write_graph_settings(&vault.root, &settings))
        .await
        .map_err(|err| ApiError::Internal(anyhow::Error::new(err)))?
        .map_err(|err| match err {
            GraphConfigError::Invalid(message) => ApiError::BadRequest(message),
            GraphConfigError::Io(err) => ApiError::Internal(anyhow::Error::new(err)),
        })?;
    Ok(Json(payload))
}

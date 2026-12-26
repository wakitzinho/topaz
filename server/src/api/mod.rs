pub mod attachments;
pub mod canvases;
pub mod graph;
pub mod notes;
pub mod search;
pub mod settings;
pub mod vaults;

use axum::extract::{DefaultBodyLimit, Request};
use axum::http::{header, HeaderValue};
use axum::middleware::{self, Next};
use axum::response::Response;
use axum::routing::{get, post};
use axum::Router;
use tower_http::trace::TraceLayer;

use crate::auth;
use crate::error::ApiError;
use crate::AppState;

pub fn build_router(state: AppState) -> Router {
    let import_limit = (state.config.max_upload_mb as usize)
        .saturating_mul(1024 * 1024)
        .max(1);
    let protected = Router::new()
        .route(
            "/vaults",
            get(vaults::list_vaults).post(vaults::create_vault_handler),
        )
        .route(
            "/vaults/import",
            post(vaults::import_vault_handler).layer(DefaultBodyLimit::max(import_limit)),
        )
        .route("/vaults/{vault}/files", get(vaults::list_files))
        .route(
            "/vaults/{vault}/attachments",
            post(attachments::upload_attachment)
                .delete(attachments::delete_attachment)
                .layer(DefaultBodyLimit::max(import_limit)),
        )
        .route(
            "/vaults/{vault}/attachments/{*path}",
            get(attachments::get_attachment),
        )
        .route(
            "/vaults/{vault}/folders",
            post(vaults::create_folder_handler),
        )
        .route(
            "/vaults/{vault}/folders/rename",
            post(vaults::rename_folder_handler),
        )
        .route(
            "/vaults/{vault}/settings",
            get(settings::get_settings).put(settings::put_settings),
        )
        .route(
            "/vaults/{vault}/settings/fonts",
            post(settings::upload_font).layer(DefaultBodyLimit::max(import_limit)),
        )
        .route(
            "/vaults/{vault}/settings/fonts/{*file}",
            get(settings::get_font).delete(settings::delete_font),
        )
        .route("/vaults/{vault}/search", get(search::search_notes))
        .route("/vaults/{vault}/graph", get(graph::get_graph))
        .route(
            "/vaults/{vault}/graph/settings",
            get(graph::get_graph_settings).put(graph::put_graph_settings),
        )
        .route("/vaults/{vault}/notes/move", post(notes::move_note_handler))
        .route("/vaults/{vault}/notes/copy", post(notes::copy_note_handler))
        .route(
            "/vaults/{vault}/canvases",
            get(canvases::get_canvas)
                .post(canvases::create_canvas_handler)
                .put(canvases::put_canvas)
                .layer(DefaultBodyLimit::max(import_limit)),
        )
        .route(
            "/vaults/{vault}/notes",
            get(notes::get_note)
                .put(notes::put_note)
                .post(notes::create_note)
                .delete(notes::delete_note),
        )
        .route_layer(axum::middleware::from_fn_with_state(
            state.clone(),
            auth::require_auth,
        ));

    let api = Router::new()
        .route("/auth/login", post(auth::login))
        .route("/auth/logout", post(auth::logout))
        .route("/auth/session", get(auth::session))
        .merge(protected)
        .fallback(api_not_found)
        .layer(axum::middleware::from_fn(auth::require_request_header));

    let static_dir = state.config.static_dir.clone();
    let index_file = static_dir.join("index.html");
    let static_files = tower_http::services::ServeDir::new(static_dir)
        .fallback(tower_http::services::ServeFile::new(index_file));

    Router::new()
        .route("/healthz", get(healthz))
        .nest("/api", api)
        .fallback_service(static_files)
        .layer(middleware::from_fn(cache_headers))
        .layer(TraceLayer::new_for_http())
        .with_state(state)
}

/// Keep the SPA shell and API fresh after container rebuilds while letting
/// hashed Vite assets be cached forever.
async fn cache_headers(req: Request, next: Next) -> Response {
    let path = req.uri().path().to_string();
    let mut response = next.run(req).await;
    let directive = if path.starts_with("/api/") {
        "no-store"
    } else if path.starts_with("/assets/") {
        "public, max-age=31536000, immutable"
    } else {
        "no-cache, max-age=0, must-revalidate"
    };
    response
        .headers_mut()
        .insert(header::CACHE_CONTROL, HeaderValue::from_static(directive));
    response
}

async fn healthz() -> axum::Json<serde_json::Value> {
    axum::Json(serde_json::json!({ "status": "ok" }))
}

async fn api_not_found() -> ApiError {
    ApiError::NotFound
}

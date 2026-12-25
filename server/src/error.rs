use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde::Serialize;

use crate::canvas::CanvasError;
use crate::vault::create::VaultCreateError;
use crate::vault::path_guard::PathError;

#[derive(Debug, thiserror::Error)]
pub enum ApiError {
    #[error("authentication required")]
    Unauthorized,
    #[error("missing request header")]
    MissingRequestHeader,
    #[error("{0}")]
    BadRequest(String),
    #[error("{0}")]
    Conflict(String),
    #[error("not found")]
    NotFound,
    #[error("upload is too large")]
    PayloadTooLarge,
    #[error("too many attempts, try again shortly")]
    TooManyRequests,
    #[error(
        "can't write to the vaults directory; check its ownership and permissions on the server"
    )]
    VaultsNotWritable,
    #[error(transparent)]
    Internal(#[from] anyhow::Error),
}

#[derive(Serialize)]
struct ErrorBody {
    error: String,
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        let status = match &self {
            ApiError::Unauthorized => StatusCode::UNAUTHORIZED,
            ApiError::MissingRequestHeader => StatusCode::FORBIDDEN,
            ApiError::BadRequest(_) => StatusCode::BAD_REQUEST,
            ApiError::Conflict(_) => StatusCode::CONFLICT,
            ApiError::NotFound => StatusCode::NOT_FOUND,
            ApiError::PayloadTooLarge => StatusCode::PAYLOAD_TOO_LARGE,
            ApiError::TooManyRequests => StatusCode::TOO_MANY_REQUESTS,
            ApiError::VaultsNotWritable => {
                tracing::error!("vaults directory is not writable");
                StatusCode::INTERNAL_SERVER_ERROR
            }
            ApiError::Internal(err) => {
                tracing::error!(error = %err, "internal server error");
                StatusCode::INTERNAL_SERVER_ERROR
            }
        };
        let message = match &self {
            ApiError::Internal(_) => "internal server error".to_string(),
            other => other.to_string(),
        };
        (status, Json(ErrorBody { error: message })).into_response()
    }
}

impl From<VaultCreateError> for ApiError {
    fn from(err: VaultCreateError) -> Self {
        match err {
            VaultCreateError::InvalidName(message) | VaultCreateError::InvalidInput(message) => {
                ApiError::BadRequest(message)
            }
            VaultCreateError::Exists(name) => {
                ApiError::Conflict(format!("a vault named \"{name}\" already exists"))
            }
            VaultCreateError::Io(io_err)
                if io_err.kind() == std::io::ErrorKind::PermissionDenied =>
            {
                ApiError::VaultsNotWritable
            }
            VaultCreateError::Io(io_err) => ApiError::Internal(anyhow::Error::new(io_err)),
        }
    }
}

impl From<PathError> for ApiError {
    fn from(err: PathError) -> Self {
        match err {
            PathError::NotFound => ApiError::NotFound,
            PathError::AlreadyExists => ApiError::Conflict("target already exists".into()),
            PathError::Io(io_err) if io_err.kind() == std::io::ErrorKind::NotFound => {
                ApiError::NotFound
            }
            PathError::Io(io_err) => ApiError::Internal(anyhow::Error::new(io_err)),
            other => ApiError::BadRequest(other.to_string()),
        }
    }
}

impl From<CanvasError> for ApiError {
    fn from(err: CanvasError) -> Self {
        match err {
            CanvasError::Invalid(message) => ApiError::BadRequest(message),
            CanvasError::TooLarge => ApiError::PayloadTooLarge,
            CanvasError::Path(path_err) => path_err.into(),
            CanvasError::Io(io_err) => io_err.into(),
        }
    }
}

impl From<std::io::Error> for ApiError {
    fn from(err: std::io::Error) -> Self {
        if err.kind() == std::io::ErrorKind::NotFound {
            ApiError::NotFound
        } else {
            ApiError::Internal(anyhow::Error::new(err))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn permission_denied_maps_to_vaults_not_writable() {
        let io_err = std::io::Error::from(std::io::ErrorKind::PermissionDenied);
        let api_err = ApiError::from(VaultCreateError::Io(io_err));
        assert!(matches!(api_err, ApiError::VaultsNotWritable));
        assert!(api_err.to_string().contains("vaults directory"));
    }
}

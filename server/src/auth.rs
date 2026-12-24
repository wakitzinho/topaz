use std::collections::{HashMap, VecDeque};
use std::net::{IpAddr, Ipv4Addr};
use std::sync::Mutex;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use argon2::password_hash::PasswordHash;
use argon2::{Argon2, PasswordVerifier};
use axum::extract::{ConnectInfo, Request, State};
use axum::http::{header, HeaderMap, HeaderValue, Method};
use axum::middleware::Next;
use axum::response::{IntoResponse, Response};
use hmac::{Hmac, Mac};
use serde::{Deserialize, Serialize};
use sha2::Sha256;

use crate::error::ApiError;
use crate::AppState;

type HmacSha256 = Hmac<Sha256>;

pub const SESSION_COOKIE: &str = "topaz_session";
pub const SESSION_TTL_SECS: u64 = 30 * 24 * 60 * 60;
const LOGIN_LIMIT: usize = 5;
const LOGIN_WINDOW: Duration = Duration::from_secs(60);

#[derive(Debug, Default)]
pub struct LoginRateLimiter {
    attempts: Mutex<HashMap<IpAddr, VecDeque<Instant>>>,
}

impl LoginRateLimiter {
    /// Record an attempt and report whether it is allowed.
    pub fn check_and_record(&self, ip: IpAddr) -> bool {
        let now = Instant::now();
        let mut guard = self.attempts.lock().unwrap_or_else(|e| e.into_inner());
        let queue = guard.entry(ip).or_default();
        while queue
            .front()
            .is_some_and(|at| now.duration_since(*at) > LOGIN_WINDOW)
        {
            queue.pop_front();
        }
        if queue.len() >= LOGIN_LIMIT {
            return false;
        }
        queue.push_back(now);
        true
    }
}

/// Extract the client IP from ConnectInfo, falling back to a placeholder when
/// the router is driven directly by tests without connection info.
pub struct ClientIp(pub IpAddr);

impl<S> axum::extract::FromRequestParts<S> for ClientIp
where
    S: Send + Sync,
{
    type Rejection = std::convert::Infallible;

    async fn from_request_parts(
        parts: &mut axum::http::request::Parts,
        _state: &S,
    ) -> Result<Self, Self::Rejection> {
        let ip = parts
            .extensions
            .get::<ConnectInfo<std::net::SocketAddr>>()
            .map(|info| info.0.ip())
            .unwrap_or(IpAddr::V4(Ipv4Addr::UNSPECIFIED));
        Ok(ClientIp(ip))
    }
}

pub fn hash_password(password: &str) -> anyhow::Result<String> {
    use argon2::password_hash::rand_core::OsRng;
    use argon2::password_hash::SaltString;
    use argon2::PasswordHasher;

    let salt = SaltString::generate(&mut OsRng);
    Argon2::default()
        .hash_password(password.as_bytes(), &salt)
        .map(|hash| hash.to_string())
        .map_err(|err| anyhow::anyhow!("failed to hash password: {err}"))
}

pub fn validate_password_hash(hash: &str) -> anyhow::Result<()> {
    PasswordHash::new(hash)
        .map(|_| ())
        .map_err(|err| anyhow::anyhow!("invalid password hash: {err}"))
}

pub fn verify_password(password: &str, hash: &str) -> bool {
    match PasswordHash::new(hash) {
        Ok(parsed) => Argon2::default()
            .verify_password(password.as_bytes(), &parsed)
            .is_ok(),
        Err(_) => false,
    }
}

pub fn issue_token(secret: &str, ttl: Duration) -> String {
    let exp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|dur| dur.as_secs())
        .unwrap_or(0)
        + ttl.as_secs();
    let expires = exp.to_string();
    let mut mac = HmacSha256::new_from_slice(secret.as_bytes()).expect("HMAC accepts any key");
    mac.update(expires.as_bytes());
    let signature = hex::encode(mac.finalize().into_bytes());
    format!("{expires}.{signature}")
}

pub fn verify_token(secret: &str, token: &str) -> bool {
    let Some((expires, signature)) = token.split_once('.') else {
        return false;
    };
    let Ok(exp) = expires.parse::<u64>() else {
        return false;
    };
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|dur| dur.as_secs())
        .unwrap_or(0);
    if exp <= now {
        return false;
    }
    let Ok(signature_bytes) = hex::decode(signature) else {
        return false;
    };
    let mut mac = HmacSha256::new_from_slice(secret.as_bytes()).expect("HMAC accepts any key");
    mac.update(expires.as_bytes());
    mac.verify_slice(&signature_bytes).is_ok()
}

pub fn session_cookie_from_headers(headers: &HeaderMap) -> Option<String> {
    for value in headers.get_all(header::COOKIE) {
        let Ok(text) = value.to_str() else { continue };
        for pair in text.split(';') {
            if let Some((name, val)) = pair.trim().split_once('=') {
                if name == SESSION_COOKIE {
                    return Some(val.to_string());
                }
            }
        }
    }
    None
}

pub fn has_valid_session(state: &AppState, headers: &HeaderMap) -> bool {
    session_cookie_from_headers(headers)
        .is_some_and(|token| verify_token(&state.config.session_secret, &token))
}

pub fn build_session_cookie(state: &AppState) -> HeaderValue {
    let token = issue_token(
        &state.config.session_secret,
        Duration::from_secs(SESSION_TTL_SECS),
    );
    let secure = if state.config.secure_cookies {
        "; Secure"
    } else {
        ""
    };
    let cookie = format!(
        "{SESSION_COOKIE}={token}; Path=/; HttpOnly; SameSite=Lax; Max-Age={SESSION_TTL_SECS}{secure}"
    );
    HeaderValue::from_str(&cookie).expect("cookie value is valid ASCII")
}

pub fn build_clear_cookie(state: &AppState) -> HeaderValue {
    let secure = if state.config.secure_cookies {
        "; Secure"
    } else {
        ""
    };
    let cookie = format!("{SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0{secure}");
    HeaderValue::from_str(&cookie).expect("cookie value is valid ASCII")
}

#[derive(Debug, Deserialize)]
pub struct LoginRequest {
    pub password: String,
}

#[derive(Debug, Serialize)]
pub struct SessionResponse {
    pub authenticated: bool,
}

pub async fn login(
    State(state): State<AppState>,
    ClientIp(ip): ClientIp,
    axum::Json(payload): axum::Json<LoginRequest>,
) -> Result<Response, ApiError> {
    if !state.login_limiter.check_and_record(ip) {
        return Err(ApiError::TooManyRequests);
    }

    let hash = state.password_hash.clone();
    let password = payload.password;
    let ok = tokio::task::spawn_blocking(move || verify_password(&password, &hash))
        .await
        .map_err(|err| ApiError::Internal(anyhow::Error::new(err)))?;

    if !ok {
        return Err(ApiError::Unauthorized);
    }

    let mut response = axum::Json(SessionResponse {
        authenticated: true,
    })
    .into_response();
    response
        .headers_mut()
        .insert(header::SET_COOKIE, build_session_cookie(&state));
    Ok(response)
}

pub async fn logout(State(state): State<AppState>) -> Response {
    let mut response = axum::Json(SessionResponse {
        authenticated: false,
    })
    .into_response();
    response
        .headers_mut()
        .insert(header::SET_COOKIE, build_clear_cookie(&state));
    response
}

pub async fn session(State(state): State<AppState>, headers: HeaderMap) -> impl IntoResponse {
    axum::Json(SessionResponse {
        authenticated: has_valid_session(&state, &headers),
    })
}

/// Reject mutating /api requests without the custom CSRF header.
pub async fn require_request_header(request: Request, next: Next) -> Result<Response, ApiError> {
    let is_mutating = matches!(
        *request.method(),
        Method::POST | Method::PUT | Method::PATCH | Method::DELETE
    );
    if is_mutating {
        let header_ok = request
            .headers()
            .get("x-topaz-request")
            .and_then(|value| value.to_str().ok())
            .is_some_and(|value| value == "1");
        if !header_ok {
            return Err(ApiError::MissingRequestHeader);
        }
    }
    Ok(next.run(request).await)
}

/// Require a valid signed session cookie.
pub async fn require_auth(
    State(state): State<AppState>,
    request: Request,
    next: Next,
) -> Result<Response, ApiError> {
    if !has_valid_session(&state, request.headers()) {
        return Err(ApiError::Unauthorized);
    }
    Ok(next.run(request).await)
}

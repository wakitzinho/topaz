use std::net::IpAddr;
use std::path::PathBuf;

use anyhow::{bail, Context, Result};

/// Runtime configuration loaded from environment variables.
#[derive(Debug, Clone)]
pub struct Config {
    pub host: IpAddr,
    pub port: u16,
    pub vaults_dir: PathBuf,
    pub data_dir: PathBuf,
    pub password: Option<String>,
    pub password_hash: Option<String>,
    pub session_secret: String,
    pub secure_cookies: bool,
    pub max_upload_mb: u64,
    pub log: String,
    pub static_dir: PathBuf,
}

impl Config {
    pub fn from_env() -> Result<Self> {
        let host = env_or("TOPAZ_HOST", "0.0.0.0")
            .parse::<IpAddr>()
            .context("TOPAZ_HOST must be a valid IP address")?;
        let port = env_or("TOPAZ_PORT", "8080")
            .parse::<u16>()
            .context("TOPAZ_PORT must be a valid port")?;
        let vaults_dir = PathBuf::from(env_or("TOPAZ_VAULTS_DIR", "/vaults"));
        let data_dir = PathBuf::from(env_or("TOPAZ_DATA_DIR", "/data"));
        let password = std::env::var("TOPAZ_PASSWORD")
            .ok()
            .filter(|v| !v.is_empty());
        let password_hash = std::env::var("TOPAZ_PASSWORD_HASH")
            .ok()
            .filter(|v| !v.is_empty());
        let session_secret = std::env::var("TOPAZ_SESSION_SECRET")
            .ok()
            .filter(|v| !v.is_empty())
            .context("TOPAZ_SESSION_SECRET is required")?;
        let secure_cookies = parse_bool(&env_or("TOPAZ_SECURE_COOKIES", "false"))?;
        let max_upload_mb = env_or("TOPAZ_MAX_UPLOAD_MB", "10")
            .parse::<u64>()
            .context("TOPAZ_MAX_UPLOAD_MB must be a number")?;
        let log = env_or("TOPAZ_LOG", "info");
        let static_dir = PathBuf::from(env_or("TOPAZ_STATIC_DIR", "../web/dist"));

        if password.is_none() && password_hash.is_none() {
            bail!("either TOPAZ_PASSWORD or TOPAZ_PASSWORD_HASH is required");
        }
        if session_secret.len() < 16 {
            bail!("TOPAZ_SESSION_SECRET must be at least 16 characters");
        }

        Ok(Self {
            host,
            port,
            vaults_dir,
            data_dir,
            password,
            password_hash,
            session_secret,
            secure_cookies,
            max_upload_mb,
            log,
            static_dir,
        })
    }
}

fn env_or(key: &str, default: &str) -> String {
    std::env::var(key)
        .ok()
        .filter(|v| !v.is_empty())
        .unwrap_or_else(|| default.to_string())
}

fn parse_bool(value: &str) -> Result<bool> {
    match value.to_ascii_lowercase().as_str() {
        "1" | "true" | "yes" | "on" => Ok(true),
        "0" | "false" | "no" | "off" => Ok(false),
        _ => bail!("invalid boolean value: {value}"),
    }
}

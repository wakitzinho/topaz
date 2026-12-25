pub mod api;
pub mod auth;
pub mod canvas;
pub mod config;
pub mod error;
pub mod graph;
pub mod links;
pub mod markdown;
pub mod settings;
pub mod vault;

use std::sync::{Arc, RwLock};

use anyhow::Result;

use crate::auth::{hash_password, validate_password_hash, LoginRateLimiter};
use crate::config::Config;
use crate::vault::{scan_vaults, Vault};

#[derive(Clone)]
pub struct AppState {
    pub config: Arc<Config>,
    vaults: Arc<RwLock<Vec<Vault>>>,
    pub password_hash: Arc<String>,
    pub login_limiter: Arc<LoginRateLimiter>,
}

impl AppState {
    pub fn new(config: Config) -> Result<Self> {
        let hash_source = match (&config.password_hash, &config.password) {
            (Some(hash), _) => hash.clone(),
            (None, Some(password)) => hash_password(password)?,
            (None, None) => anyhow::bail!("no password configured"),
        };
        validate_password_hash(&hash_source)?;
        let vaults = scan_vaults(&config.vaults_dir)?;
        Ok(Self {
            config: Arc::new(config),
            vaults: Arc::new(RwLock::new(vaults)),
            password_hash: Arc::new(hash_source),
            login_limiter: Arc::new(LoginRateLimiter::default()),
        })
    }

    pub fn vault_list(&self) -> Vec<Vault> {
        self.vaults
            .read()
            .unwrap_or_else(|err| err.into_inner())
            .clone()
    }

    pub fn find_vault(&self, name: &str) -> Option<Vault> {
        let guard = self.vaults.read().unwrap_or_else(|err| err.into_inner());
        guard.iter().find(|vault| vault.name == name).cloned()
    }

    pub fn refresh_vaults(&self) -> Result<()> {
        let vaults = scan_vaults(&self.config.vaults_dir)?;
        *self.vaults.write().unwrap_or_else(|err| err.into_inner()) = vaults;
        Ok(())
    }
}

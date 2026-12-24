use std::net::SocketAddr;

use anyhow::{Context, Result};
use topaz::api::build_router;
use topaz::config::Config;
use topaz::AppState;
use tracing_subscriber::EnvFilter;

#[tokio::main]
async fn main() -> Result<()> {
    let config = Config::from_env()?;
    init_tracing(&config.log);

    std::fs::create_dir_all(&config.data_dir).or_else(|err| {
        tracing::warn!(error = %err, dir = %config.data_dir.display(), "could not create data dir");
        Ok::<_, std::io::Error>(())
    })?;

    let addr = SocketAddr::new(config.host, config.port);
    let state = AppState::new(config)?;
    let vault_count = state.vault_list().len();
    let app = build_router(state);

    let listener = tokio::net::TcpListener::bind(addr)
        .await
        .with_context(|| format!("failed to bind {addr}"))?;
    tracing::info!(%addr, vaults = vault_count, "topaz listening");

    axum::serve(
        listener,
        app.into_make_service_with_connect_info::<SocketAddr>(),
    )
    .with_graceful_shutdown(shutdown_signal())
    .await?;
    Ok(())
}

fn init_tracing(default_filter: &str) {
    let filter =
        EnvFilter::try_from_default_env().unwrap_or_else(|_| EnvFilter::new(default_filter));
    tracing_subscriber::fmt().with_env_filter(filter).init();
}

async fn shutdown_signal() {
    let _ = tokio::signal::ctrl_c().await;
}

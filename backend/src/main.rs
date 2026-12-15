use clap::Parser;
use lightcord::cli::{Cli, Commands};
use lightcord::config::Config;
use std::sync::Arc;

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    tracing_subscriber::fmt()
        .with_env_filter(tracing_subscriber::EnvFilter::from_default_env())
        .init();

    let cli = Cli::parse();
    let config = Config::from_env().map_err(|e| format!("config error: {e}"))?;
    let pool = lightcord::db::connect_pool(&config.database_url).await?;

    match cli.command {
        None | Some(Commands::Serve) => {
            lightcord::db::run_migrations(&pool).await?;
            let streams = lightcord::ws::streams::SharedStreams::from(Arc::new(lightcord::ws::streams::StreamRegistry::new()));
            let hub = lightcord::ws::hub::spawn_hub(pool.clone(), streams.clone());
            let presence = hub.presence.clone();
            lightcord::accounts::expiry::spawn_expiry_jobs(pool.clone());
            // storage_gc needs AppState; spawn after state built below (placeholder replaced there).
            let state = lightcord::AppState::new(pool, config.clone(), hub, presence, streams);
            lightcord::storage_gc::spawn_storage_gc(state.clone());
            let app = lightcord::http::build_router().with_state(state);
            let listener = tokio::net::TcpListener::bind(&config.bind_addr).await?;
            let addr = listener.local_addr()?;
            tracing::info!("lightcord listening on {addr}");
            axum::serve(listener, app.into_make_service_with_connect_info::<std::net::SocketAddr>()).await?;
        }
        Some(Commands::CreateOwner { nickname, email }) => {
            let password = lightcord::cli::read_password_tty("Owner password")?;
            lightcord::cli::create_owner(&pool, &nickname, &email, &password).await?;
        }
        Some(Commands::ResetPassword { nickname, password_stdin }) => {
            let password = if password_stdin {
                lightcord::cli::read_password_stdin()?
            } else {
                lightcord::cli::read_password_tty("New password")?
            };
            lightcord::cli::reset_password_by_nickname(&pool, &nickname, &password).await?;
        }
        Some(Commands::ListApplications) => {
            lightcord::cli::list_applications_cli(&pool).await?;
        }
        Some(Commands::Approve { id }) => {
            let actor = lightcord::accounts::applications::instance_owner_id(&pool).await
                .ok_or("no instance owner (run create-owner first)")?;
            lightcord::cli::decide_cli(&pool, actor, id, true).await?;
            println!("approved {id}");
        }
        Some(Commands::Reject { id }) => {
            let actor = lightcord::accounts::applications::instance_owner_id(&pool).await
                .ok_or("no instance owner (run create-owner first)")?;
            lightcord::cli::decide_cli(&pool, actor, id, false).await?;
            println!("rejected {id}");
        }
        Some(Commands::Backup) => {
            let streams = std::sync::Arc::new(lightcord::ws::streams::StreamRegistry::new());
            let hub = lightcord::ws::hub::spawn_hub(pool.clone(), streams.clone());
            let state = lightcord::AppState::new(pool.clone(), config.clone(), hub,
                std::sync::Arc::new(lightcord::accounts::presence::PresenceTracker::new()), streams);
            // NOTE: spawn_hub above is only used to satisfy AppState; backup path never calls it.
            if let Err(e) = lightcord::backup::run_backup(&state).await {
                eprintln!("backup failed: {e}");
                std::process::exit(1);
            }
        }
        Some(Commands::BackupStatus) => {
            match lightcord::backup::backup_status(&config) {
                Ok(()) => {}
                Err(e) => {
                    eprintln!("backup-status: {e}");
                    std::process::exit(1);
                }
            }
        }
    }
    Ok(())
}

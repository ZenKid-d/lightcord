pub mod accounts;
pub mod audit;
pub mod auth;
pub mod backup;
pub mod cli;
pub mod config;
pub mod db;
pub mod dm;
pub mod error;
pub mod http;
pub mod messages;
pub mod permissions;
pub mod push;
pub mod servers;
pub mod storage;
pub mod storage_gc;
pub mod voice;
pub mod ws;
pub mod attachments;

use crate::auth::rate_limit::RateLimiter;
use sqlx::PgPool;
use std::sync::Arc;

#[derive(Clone)]
pub struct AppState {
    pub pool: PgPool,
    pub config: Arc<crate::config::Config>,
    pub limiter: Arc<RateLimiter>,
    pub hub: ws::hub::HubHandle,
    pub presence: Arc<accounts::presence::PresenceTracker>,
    pub streams: ws::streams::SharedStreams,
}

impl AppState {
    pub fn new(
        pool: PgPool,
        config: crate::config::Config,
        hub: ws::hub::HubHandle,
        presence: Arc<accounts::presence::PresenceTracker>,
        streams: ws::streams::SharedStreams,
    ) -> Self {
        Self {
            pool,
            config: Arc::new(config),
            limiter: Arc::new(RateLimiter::new()),
            hub,
            presence,
            streams,
        }
    }
}

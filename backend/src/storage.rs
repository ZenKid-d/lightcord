//! storage.rs — Yandex S3 client.
//! Spike Y PENDING (needs VM/bucket): region ru-central1, endpoint from config,
//! request_checksum_calculation=WhenRequired (newer SDK checksum trailers break some S3-compatible endpoints).
//! Until S3_* env are set, `client()` returns None and avatar/attachment paths return 503.

use crate::config::Config;
use aws_sdk_s3::config::{Builder as S3Builder, Credentials, Region};
use aws_sdk_s3::Client;
use std::time::Duration;

pub fn client(cfg: &Config) -> Option<Client> {
    let (bucket, ak, sk) = (cfg.s3_bucket.as_ref()?, cfg.s3_access_key.as_ref()?, cfg.s3_secret_key.as_ref()?);
    let _ = bucket;
    let creds = Credentials::new(ak.clone(), sk.clone(), None, None, "lightcord-static");
    let conf = S3Builder::new()
        .region(Region::new(cfg.s3_region.clone()))
        .endpoint_url(cfg.s3_endpoint.clone())
        .credentials_provider(creds)
        .timeout_config(
            aws_smithy_types::timeout::TimeoutConfig::builder()
                .operating_timeout(Duration::from_secs(120))
                .connect_timeout(Duration::from_secs(10))
                .build(),
        )
        .request_checksum_calculation(aws_sdk_s3::config::RequestChecksumCalculation::WhenRequired)
        .build();
    Some(Client::from_conf(conf))
}

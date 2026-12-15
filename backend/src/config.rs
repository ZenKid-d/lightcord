use std::net::{IpAddr, Ipv4Addr, Ipv6Addr};

/// Runtime configuration from environment (plan 4.0).
/// No secret defaults: required secrets must be present or startup fails loudly.
#[derive(Debug, Clone)]
pub struct Config {
    pub database_url: String,
    pub public_origin: String,
    pub trusted_proxy_cidr: Option<IpCidr>,
    pub s3_endpoint: String,
    pub s3_region: String,
    pub s3_bucket: Option<String>,
    pub s3_access_key: Option<String>,
    pub s3_secret_key: Option<String>,
    pub turn_secret: Option<String>,
    pub turn_ttl_secs: i64,
    pub turn_min_port: u16,
    pub turn_max_port: u16,
    pub total_quota: u32,
    pub vapid_public: Option<String>,
    pub vapid_private: Option<String>,
    pub backup_bucket: Option<String>,
    pub backup_age_recipient: Option<String>,
    pub backup_marker_path: String,
    pub use_presigned_fallback: bool,
    pub bind_addr: String,
}

fn env_or(key: &str, default: &str) -> String {
    std::env::var(key).ok().filter(|v| !v.is_empty()).unwrap_or_else(|| default.to_string())
}
fn env_opt(key: &str) -> Option<String> {
    std::env::var(key).ok().filter(|v| !v.is_empty())
}

impl Config {
    pub fn from_env() -> Result<Self, String> {
        let database_url = env_opt("DATABASE_URL")
            .ok_or_else(|| "DATABASE_URL is required".to_string())?;
        let public_origin = env_or("PUBLIC_ORIGIN", "http://localhost:5173");
        let trusted_proxy_cidr = env_opt("TRUSTED_PROXY_CIDR")
            .and_then(|s| s.parse::<IpCidr>().ok());
        let turn_min_port: u16 = env_or("TURN_MIN_PORT", "49152").parse().map_err(|_| "TURN_MIN_PORT must be u16".to_string())?;
        let turn_max_port: u16 = env_or("TURN_MAX_PORT", "49352").parse().map_err(|_| "TURN_MAX_PORT must be u16".to_string())?;
        let total_quota: u32 = env_opt("TOTAL_QUOTA")
            .and_then(|s| s.parse().ok())
            .unwrap_or((turn_max_port.saturating_sub(turn_min_port) as u32) + 1);
        // TURN credential TTL (S5): default 3600 s; test builds override to 60.
        let turn_ttl_secs: i64 = env_or("TURN_TTL_SECS", "3600")
            .parse()
            .unwrap_or(3600)
            .clamp(1, 86400);
        Ok(Self {
            database_url,
            public_origin,
            trusted_proxy_cidr,
            s3_endpoint: env_or("S3_ENDPOINT", "https://storage.yandexcloud.net"),
            s3_region: env_or("S3_REGION", "ru-central1"),
            s3_bucket: env_opt("S3_BUCKET"),
            s3_access_key: env_opt("S3_ACCESS_KEY"),
            s3_secret_key: env_opt("S3_SECRET_KEY"),
            turn_secret: env_opt("TURN_SECRET"),
            turn_ttl_secs,
            turn_min_port,
            turn_max_port,
            total_quota,
            vapid_public: env_opt("VAPID_PUBLIC"),
            vapid_private: env_opt("VAPID_PRIVATE"),
            backup_bucket: env_opt("BACKUP_BUCKET").or_else(|| env_opt("S3_BUCKET")),
            backup_age_recipient: env_opt("BACKUP_AGE_RECIPIENT"),
            backup_marker_path: env_or("BACKUP_MARKER_PATH", "/var/lib/lightcord/backup.ok"),
            use_presigned_fallback: env_or("USE_PRESIGNED_FALLBACK", "false").eq_ignore_ascii_case("true"),
            bind_addr: env_or("LIGHTCORD_BIND", "0.0.0.0:8080"),
        })
    }

    pub fn s3_configured(&self) -> bool {
        self.s3_bucket.is_some() && self.s3_access_key.is_some() && self.s3_secret_key.is_some()
    }
}

/// Minimal IPv4/IPv6 CIDR matcher (avoids a dependency for one small check).
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum IpCidr {
    V4 { network: Ipv4Addr, prefix: u8 },
    V6 { network: Ipv6Addr, prefix: u8 },
}

impl std::str::FromStr for IpCidr {
    type Err = String;
    fn from_str(s: &str) -> Result<Self, Self::Err> {
        let (addr, prefix) = s.split_once('/').ok_or_else(|| format!("bad CIDR {s}"))?;
        let prefix: u8 = prefix.parse().map_err(|_| format!("bad CIDR prefix in {s}"))?;
        match addr.parse::<IpAddr>().map_err(|_| format!("bad CIDR addr {s}"))? {
            IpAddr::V4(network) => {
                if prefix > 32 { return Err(format!("bad IPv4 prefix {prefix}")); }
                Ok(Self::V4 { network, prefix })
            }
            IpAddr::V6(network) => {
                if prefix > 128 { return Err(format!("bad IPv6 prefix {prefix}")); }
                Ok(Self::V6 { network, prefix })
            }
        }
    }
}

impl IpCidr {
    pub fn contains(&self, ip: IpAddr) -> bool {
        match (self.clone(), ip) {
            (Self::V4 { network, prefix }, IpAddr::V4(addr)) => {
                if prefix == 0 { return true; }
                let mask: u32 = u32::MAX << (32 - prefix as u32);
                (u32::from(network) & mask) == (u32::from(addr) & mask)
            }
            (Self::V6 { network, prefix }, IpAddr::V6(addr)) => {
                if prefix == 0 { return true; }
                let mask: u128 = u128::MAX << (128 - prefix as u32);
                (u128::from(network) & mask) == (u128::from(addr) & mask)
            }
            _ => false,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn cidr_ipv4_matches() {
        let c: IpCidr = "172.28.0.0/16".parse().unwrap();
        assert!(c.contains("172.28.5.9".parse().unwrap()));
        assert!(!c.contains("172.29.0.1".parse().unwrap()));
        assert!(!c.contains("::1".parse().unwrap()));
    }
    #[test]
    fn cidr_ipv6_matches() {
        let c: IpCidr = "fd00::/8".parse().unwrap();
        assert!(c.contains("fd12:3456::1".parse().unwrap()));
        assert!(!c.contains("2001:db8::1".parse().unwrap()));
    }
}

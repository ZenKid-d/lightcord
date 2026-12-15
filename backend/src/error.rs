use axum::{http::StatusCode, response::{IntoResponse, Response}, Json};
use serde_json::json;

#[derive(Debug, thiserror::Error)]
pub enum AppError {
    #[error("unauthorized")]
    Unauthorized,
    #[error("forbidden")]
    Forbidden,
    #[error("not found")]
    NotFound,
    #[error("conflict: {0}")]
    Conflict(&'static str),
    #[error("validation: {0}")]
    Validation(&'static str),
    #[error("account pending")]
    AccountPending { submitted_at: chrono::DateTime<chrono::Utc> },
    #[error("account rejected")]
    AccountRejected,
    #[error("application expired")]
    ApplicationExpired { submitted_at: chrono::DateTime<chrono::Utc> },
    #[error("invalid credentials")]
    InvalidCredentials,
    #[error("payload too large")]
    PayloadTooLarge,
    #[error("unsupported media type")]
    UnsupportedMediaType,
    #[error("too many requests")]
    TooManyRequests,
    #[error("service unavailable")]
    ServiceUnavailable,
    #[error("internal error")]
    Internal(#[from] sqlx::Error),
    #[error("internal error: {0}")]
    InternalMsg(String),
}

impl AppError {
    pub fn code(&self) -> &'static str {
        match self {
            Self::Unauthorized => "unauthorized",
            Self::Forbidden => "forbidden",
            Self::NotFound => "not_found",
            Self::Conflict(c) => c,
            Self::Validation(c) => c,
            Self::AccountPending { .. } => "account_pending",
            Self::AccountRejected => "account_rejected",
            Self::ApplicationExpired { .. } => "application_expired",
            Self::InvalidCredentials => "invalid_credentials",
            Self::PayloadTooLarge => "payload_too_large",
            Self::UnsupportedMediaType => "unsupported_media_type",
            Self::TooManyRequests => "too_many_requests",
            Self::ServiceUnavailable => "service_unavailable",
            Self::Internal(_) | Self::InternalMsg(_) => "internal_error",
        }
    }
    pub fn status(&self) -> StatusCode {
        match self {
            Self::Unauthorized | Self::InvalidCredentials => StatusCode::UNAUTHORIZED,
            Self::Forbidden => StatusCode::FORBIDDEN,
            Self::NotFound => StatusCode::NOT_FOUND,
            Self::Conflict(_) => StatusCode::CONFLICT,
            Self::Validation(_) => StatusCode::UNPROCESSABLE_ENTITY,
            Self::AccountPending { .. } | Self::AccountRejected | Self::ApplicationExpired { .. } => StatusCode::FORBIDDEN,
            Self::PayloadTooLarge => StatusCode::PAYLOAD_TOO_LARGE,
            Self::UnsupportedMediaType => StatusCode::UNSUPPORTED_MEDIA_TYPE,
            Self::TooManyRequests => StatusCode::TOO_MANY_REQUESTS,
            Self::ServiceUnavailable => StatusCode::SERVICE_UNAVAILABLE,
            Self::Internal(_) | Self::InternalMsg(_) => StatusCode::INTERNAL_SERVER_ERROR,
        }
    }
}

pub type AppResult<T> = Result<T, AppError>;

impl IntoResponse for AppError {
    fn into_response(self) -> Response {
        let status = self.status();
        let code = self.code();
        let mut body = json!({ "code": code, "message": self.to_string() });
        match &self {
            Self::AccountPending { submitted_at } | Self::ApplicationExpired { submitted_at } => {
                body["submitted_at"] = json!(submitted_at.to_rfc3339());
            }
            _ => {}
        }
        (status, Json(body)).into_response()
    }
}

impl From<aws_sdk_s3::Error> for AppError {
    fn from(e: aws_sdk_s3::Error) -> Self {
        AppError::InternalMsg(format!("s3 error: {e}"))
    }
}

//! push payload builder (plan 4.10). Payload keys are EXACTLY
//! {type, channelId|dmId, messageId} — no content, no nickname, no fileName.
//! The body is encrypted by web-push (aes128gcm); FCM/APNs see only ciphertext + metadata.

use serde::Serialize;
use uuid::Uuid;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PushPayload {
    #[serde(rename = "type")]
    pub typ: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub channel_id: Option<Uuid>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub dm_id: Option<Uuid>,
    pub message_id: Uuid,
}

pub fn message_payload(channel_id: Option<Uuid>, dm_id: Option<Uuid>, message_id: Uuid) -> PushPayload {
    PushPayload { typ: "message".to_string(), channel_id, dm_id, message_id }
}

pub fn admin_application_payload(message_id: Uuid) -> PushPayload {
    PushPayload { typ: "admin.application".to_string(), channel_id: None, dm_id: None, message_id }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn payload_has_exact_keys_no_content() {
        let p = message_payload(Some(Uuid::new_v4()), None, Uuid::new_v4());
        let v: serde_json::Value = serde_json::to_value(&p).unwrap();
        let obj = v.as_object().unwrap();
        assert_eq!(obj.len(), 3);
        assert!(obj.contains_key("type"));
        assert!(obj.contains_key("channelId"));
        assert!(obj.contains_key("messageId"));
        assert!(!obj.contains_key("content"));
        assert!(!obj.contains_key("nickname"));
        assert!(!obj.contains_key("fileName"));
    }
    #[test]
    fn dm_payload_keys() {
        let p = message_payload(None, Some(Uuid::new_v4()), Uuid::new_v4());
        let v: serde_json::Value = serde_json::to_value(&p).unwrap();
        let obj = v.as_object().unwrap();
        assert!(obj.contains_key("dmId"));
        assert!(!obj.contains_key("channelId"));
    }
}

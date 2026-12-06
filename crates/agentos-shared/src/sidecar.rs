//! JSON-RPC hello / health protocol between the Tauri host and the Node browser sidecar.

use serde::{Deserialize, Serialize};

pub const SIDECAR_PROTOCOL_MAJOR: u32 = 1;
pub const SIDECAR_PROTOCOL_MINOR: u32 = 0;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SidecarHello {
    pub protocol_major: u32,
    pub protocol_minor: u32,
    pub capabilities: Vec<String>,
    #[serde(default)]
    pub sidecar_version: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SidecarHealth {
    pub ok: bool,
    #[serde(default)]
    pub playwright: bool,
    #[serde(default)]
    pub detail: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SidecarProtocolError {
    MajorMismatch { got: u32, want: u32 },
    EmptyCapabilities,
}

pub fn validate_hello(hello: &SidecarHello) -> Result<(), SidecarProtocolError> {
    if hello.protocol_major != SIDECAR_PROTOCOL_MAJOR {
        return Err(SidecarProtocolError::MajorMismatch {
            got: hello.protocol_major,
            want: SIDECAR_PROTOCOL_MAJOR,
        });
    }
    if hello.capabilities.is_empty() {
        return Err(SidecarProtocolError::EmptyCapabilities);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_matching_major() {
        let hello = SidecarHello {
            protocol_major: SIDECAR_PROTOCOL_MAJOR,
            protocol_minor: 0,
            capabilities: vec!["browser".into(), "computer".into()],
            sidecar_version: Some("0.1.0".into()),
        };
        assert!(validate_hello(&hello).is_ok());
    }

    #[test]
    fn rejects_major_mismatch() {
        let hello = SidecarHello {
            protocol_major: 99,
            protocol_minor: 0,
            capabilities: vec!["browser".into()],
            sidecar_version: None,
        };
        assert!(matches!(
            validate_hello(&hello),
            Err(SidecarProtocolError::MajorMismatch { .. })
        ));
    }
}

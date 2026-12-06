//! Line-delimited JSON frames for the Node browser sidecar.

use serde::{Deserialize, Serialize};

use crate::sidecar::{SidecarHealth, SidecarHello};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum SidecarInbound {
    #[serde(rename = "hello")]
    Hello(SidecarHello),
    #[serde(rename = "health")]
    Health(SidecarHealth),
    #[serde(rename = "bye")]
    Bye,
    #[serde(rename = "error")]
    Error {
        #[serde(default)]
        message: Option<String>,
    },
    #[serde(rename = "result")]
    Result {
        #[serde(default)]
        id: Option<String>,
        #[serde(default)]
        ok: bool,
        #[serde(default)]
        data: Option<serde_json::Value>,
        #[serde(default)]
        message: Option<String>,
    },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum SidecarOutbound {
    #[serde(rename = "health")]
    Health,
    #[serde(rename = "shutdown")]
    Shutdown,
    #[serde(rename = "rpc")]
    Rpc {
        id: String,
        method: String,
        #[serde(default)]
        params: serde_json::Value,
    },
}

pub fn parse_inbound_line(line: &str) -> Result<SidecarInbound, String> {
    serde_json::from_str(line.trim()).map_err(|e| e.to_string())
}

pub fn encode_outbound(msg: &SidecarOutbound) -> String {
    serde_json::to_string(msg).expect("sidecar outbound is serializable")
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::sidecar::{SIDECAR_PROTOCOL_MAJOR, SIDECAR_PROTOCOL_MINOR};

    #[test]
    fn parses_hello_line() {
        let line = r#"{"type":"hello","protocolMajor":1,"protocolMinor":0,"capabilities":["browser"],"sidecarVersion":"0.1.0"}"#;
        let msg = parse_inbound_line(line).unwrap();
        match msg {
            SidecarInbound::Hello(h) => {
                assert_eq!(h.protocol_major, SIDECAR_PROTOCOL_MAJOR);
                assert_eq!(h.protocol_minor, SIDECAR_PROTOCOL_MINOR);
            }
            other => panic!("unexpected {other:?}"),
        }
    }

    #[test]
    fn encodes_health_ping() {
        let line = encode_outbound(&SidecarOutbound::Health);
        assert!(line.contains("\"type\":\"health\""));
    }
}

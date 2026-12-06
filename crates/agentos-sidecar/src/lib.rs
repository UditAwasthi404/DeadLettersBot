//! Supervises the Node Playwright sidecar. Mutating browser commands are never replayed after a crash.

use std::io::{BufRead, BufReader, Write};
use std::path::PathBuf;
use std::process::{Child, ChildStdin, Command, Stdio};
use std::time::Duration;

use agentos_shared::{
    encode_outbound, parse_inbound_line, validate_hello, SidecarHello, SidecarInbound,
    SidecarOutbound, SidecarProtocolError,
};
use thiserror::Error;

#[derive(Debug, Error)]
pub enum SidecarError {
    #[error("sidecar spawn failed: {0}")]
    Spawn(String),
    #[error("sidecar protocol: {0}")]
    Protocol(String),
    #[error("sidecar io: {0}")]
    Io(String),
    #[error("sidecar exited")]
    Exited,
}

#[derive(Debug, Clone)]
pub struct SidecarSpec {
    pub program: String,
    pub args: Vec<String>,
    pub script: PathBuf,
}

impl SidecarSpec {
    pub fn node_hello(script: PathBuf) -> Self {
        Self {
            program: "node".into(),
            args: vec![script.display().to_string()],
            script,
        }
    }
}

/// In-flight mutating actions are dropped on restart. Read-only health may be reissued.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PendingAction {
    pub id: String,
    pub tool_name: String,
    pub mutating: bool,
}

#[derive(Debug, Default)]
pub struct RestartPolicy {
    pub attempt: u32,
    pub dropped: Vec<PendingAction>,
}

pub fn restart_backoff(attempt: u32) -> Duration {
    let ms = (200u64.saturating_mul(2u64.saturating_pow(attempt))).min(2_000);
    Duration::from_millis(ms)
}

pub fn on_sidecar_crash(pending: Vec<PendingAction>) -> RestartPolicy {
    let dropped: Vec<_> = pending.into_iter().filter(|a| a.mutating).collect();
    RestartPolicy {
        attempt: 0,
        dropped,
    }
}

pub fn scrub_log(line: &str) -> String {
    let mut out = line.to_string();
    for needle in ["Bearer ", "eyJ", "password=", "token="] {
        if let Some(idx) = out.to_ascii_lowercase().find(&needle.to_ascii_lowercase()) {
            let end = (idx + needle.len() + 24).min(out.len());
            out.replace_range(idx..end, "[redacted]");
        }
    }
    out
}

pub struct SidecarProcess {
    child: Child,
    stdin: ChildStdin,
    lines: BufReader<std::process::ChildStdout>,
    pub hello: SidecarHello,
}

impl SidecarProcess {
    pub fn spawn(spec: &SidecarSpec) -> Result<Self, SidecarError> {
        let mut child = Command::new(&spec.program)
            .args(&spec.args)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|e| SidecarError::Spawn(e.to_string()))?;
        let stdout = child
            .stdout
            .take()
            .ok_or_else(|| SidecarError::Io("no stdout".into()))?;
        let stdin = child
            .stdin
            .take()
            .ok_or_else(|| SidecarError::Io("no stdin".into()))?;
        let mut lines = BufReader::new(stdout);
        let mut first = String::new();
        lines
            .read_line(&mut first)
            .map_err(|e| SidecarError::Io(e.to_string()))?;
        if first.trim().is_empty() {
            let _ = child.kill();
            return Err(SidecarError::Protocol("empty hello".into()));
        }
        let inbound = parse_inbound_line(&first).map_err(SidecarError::Protocol)?;
        let SidecarInbound::Hello(hello) = inbound else {
            let _ = child.kill();
            return Err(SidecarError::Protocol("first frame was not hello".into()));
        };
        validate_hello(&hello).map_err(|e| match e {
            SidecarProtocolError::MajorMismatch { got, want } => {
                SidecarError::Protocol(format!("major {got} != {want}"))
            }
            SidecarProtocolError::EmptyCapabilities => {
                SidecarError::Protocol("empty capabilities".into())
            }
        })?;
        Ok(Self {
            child,
            stdin,
            lines,
            hello,
        })
    }

    pub fn request_health(&mut self) -> Result<bool, SidecarError> {
        self.write_line(&encode_outbound(&SidecarOutbound::Health))?;
        let inbound = self.read_one()?;
        match inbound {
            SidecarInbound::Health(h) => Ok(h.ok),
            other => Err(SidecarError::Protocol(format!(
                "expected health, got {other:?}"
            ))),
        }
    }

    pub fn request_json(
        &mut self,
        method: &str,
        params: serde_json::Value,
    ) -> Result<serde_json::Value, SidecarError> {
        let id = format!("rpc-{}", std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_millis())
            .unwrap_or(0));
        self.write_line(&encode_outbound(&SidecarOutbound::Rpc {
            id: id.clone(),
            method: method.to_string(),
            params,
        }))?;
        let inbound = self.read_one()?;
        match inbound {
            SidecarInbound::Result {
                ok: true,
                data,
                ..
            } => Ok(data.unwrap_or(serde_json::Value::Null)),
            SidecarInbound::Result {
                ok: false,
                message,
                ..
            }
            | SidecarInbound::Error { message } => Err(SidecarError::Protocol(
                message.unwrap_or_else(|| "sidecar rpc failed".into()),
            )),
            other => Err(SidecarError::Protocol(format!(
                "expected result, got {other:?}"
            ))),
        }
    }

    pub fn shutdown(&mut self) -> Result<(), SidecarError> {
        let _ = self.write_line(&encode_outbound(&SidecarOutbound::Shutdown));
        let _ = self.child.wait_timeout_ms(1_500);
        if self.child.try_wait().ok().flatten().is_none() {
            let _ = self.child.kill();
        }
        Ok(())
    }

    fn write_line(&mut self, line: &str) -> Result<(), SidecarError> {
        writeln!(self.stdin, "{line}").map_err(|e| SidecarError::Io(e.to_string()))?;
        self.stdin
            .flush()
            .map_err(|e| SidecarError::Io(e.to_string()))
    }

    fn read_one(&mut self) -> Result<SidecarInbound, SidecarError> {
        let mut line = String::new();
        let n = self
            .lines
            .read_line(&mut line)
            .map_err(|e| SidecarError::Io(e.to_string()))?;
        if n == 0 {
            return Err(SidecarError::Exited);
        }
        parse_inbound_line(&line).map_err(SidecarError::Protocol)
    }
}

impl Drop for SidecarProcess {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

trait WaitTimeout {
    fn wait_timeout_ms(&mut self, ms: u64) -> std::io::Result<Option<std::process::ExitStatus>>;
}

impl WaitTimeout for Child {
    fn wait_timeout_ms(&mut self, ms: u64) -> std::io::Result<Option<std::process::ExitStatus>> {
        let start = std::time::Instant::now();
        loop {
            if let Some(status) = self.try_wait()? {
                return Ok(Some(status));
            }
            if start.elapsed() >= Duration::from_millis(ms) {
                return Ok(None);
            }
            std::thread::sleep(Duration::from_millis(20));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn crash_drops_mutating_actions_only() {
        let pending = vec![
            PendingAction {
                id: "1".into(),
                tool_name: "BrowserClick".into(),
                mutating: true,
            },
            PendingAction {
                id: "2".into(),
                tool_name: "snapshot".into(),
                mutating: false,
            },
        ];
        let policy = on_sidecar_crash(pending);
        assert_eq!(policy.dropped.len(), 1);
        assert_eq!(policy.dropped[0].tool_name, "BrowserClick");
    }

    #[test]
    fn scrub_hides_bearer() {
        let line = scrub_log("Authorization Bearer eyJhbGciOiJIUzI1NiIsInR5cCI");
        assert!(!line.contains("eyJ"));
        assert!(line.contains("[redacted]"));
    }

    #[test]
    fn backoff_caps() {
        assert_eq!(restart_backoff(0).as_millis(), 200);
        assert_eq!(restart_backoff(10).as_millis(), 2_000);
    }

    #[test]
    fn hello_script_health_roundtrip() {
        let script = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("../../apps/agentos-tauri/sidecar/hello.mjs");
        if !script.exists() {
            return;
        }
        let spec = SidecarSpec::node_hello(script);
        let mut proc = match SidecarProcess::spawn(&spec) {
            Ok(p) => p,
            Err(SidecarError::Spawn(_)) => return,
            Err(e) => panic!("{e}"),
        };
        assert!(proc.hello.capabilities.iter().any(|c| c == "browser"));
        assert!(proc.request_health().unwrap());
        proc.shutdown().unwrap();
    }
}

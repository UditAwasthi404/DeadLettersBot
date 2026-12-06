//! Inference provider kinds and streaming event model (Rust).

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum InferenceProviderKind {
    Openai,
    Anthropic,
    Ollama,
    Xai,
    Google,
    Mistral,
    Local,
    Mock,
}

impl InferenceProviderKind {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Openai => "openai",
            Self::Anthropic => "anthropic",
            Self::Ollama => "ollama",
            Self::Xai => "xai",
            Self::Google => "google",
            Self::Mistral => "mistral",
            Self::Local => "local",
            Self::Mock => "mock",
        }
    }

    pub fn parse(raw: &str) -> Option<Self> {
        match raw.trim().to_ascii_lowercase().as_str() {
            "openai" => Some(Self::Openai),
            "anthropic" => Some(Self::Anthropic),
            "ollama" => Some(Self::Ollama),
            "xai" => Some(Self::Xai),
            "google" => Some(Self::Google),
            "mistral" => Some(Self::Mistral),
            "local" => Some(Self::Local),
            "mock" => Some(Self::Mock),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum StreamEvent {
    #[serde(rename = "delta")]
    Delta { text: String },
    #[serde(rename = "usage")]
    Usage {
        input_tokens: u32,
        output_tokens: u32,
    },
    #[serde(rename = "done")]
    Done { stop: String },
    #[serde(rename = "error")]
    Error { message: String },
}

/// Mock streaming adapter used by the axum box-host until provider HTTP ports land.
pub fn mock_stream(prompt: &str) -> Vec<StreamEvent> {
    let preview: String = prompt.chars().take(80).collect();
    vec![
        StreamEvent::Delta {
            text: "(rust-stream) ".into(),
        },
        StreamEvent::Delta { text: preview },
        StreamEvent::Usage {
            input_tokens: prompt.len() as u32,
            output_tokens: 16,
        },
        StreamEvent::Done {
            stop: "mock".into(),
        },
    ]
}

pub fn inference_ready() -> bool {
    true
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_provider_ids() {
        assert_eq!(
            InferenceProviderKind::parse("OpenAI"),
            Some(InferenceProviderKind::Openai)
        );
        assert_eq!(InferenceProviderKind::parse("nope"), None);
        assert!(inference_ready());
        assert!(!mock_stream("hello").is_empty());
    }
}

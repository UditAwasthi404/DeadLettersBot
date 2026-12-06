//! Scaffold for `@agentos/inference` — provider sessions and streaming land here incrementally.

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

/// Placeholder until HTTP provider adapters migrate from TypeScript.
pub fn inference_ready() -> bool {
    false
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
        assert!(!inference_ready());
    }
}

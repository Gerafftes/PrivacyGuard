import type { ParsedVault } from '../types/privacy';
import { exportVaultPolicy } from './guardEngine';

export interface ScaffoldFile {
  id: string;
  filename: string;
  language: string;
  descriptionDe: string;
  descriptionEn: string;
  content: string;
}

export function generateCompanionScaffolds(
  parsed: ParsedVault
): ScaffoldFile[] {
  const autoCount = parsed.counts.auto;
  const askCount = parsed.counts.ask;
  const neverCount = parsed.counts.never;

  const cargoToml = `[package]
name = "privacyguard-core"
version = "0.1.0"
edition = "2021"

[dependencies]
axum = "0.7"
tokio = { version = "1", features = ["full"] }
reqwest = { version = "0.12", features = ["json"] }
serde = { version = "1", features = ["derive"] }
serde_json = "1"
aho-corasick = "1"
regex = "1"
tower-http = { version = "0.6", features = ["cors"] }`;

  const vaultRs = `use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Policy {
    Auto,
    Ask,
    Never,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VaultField {
    pub key: String,
    pub value: String,
    pub section: String,
    pub policy: Policy,
}

pub fn parse_agent_md(input: &str) -> Vec<VaultField> {
    let mut current_section = String::from("General");
    let mut current_policy = Policy::Ask;
    let mut fields = Vec::new();

    for raw_line in input.lines() {
        let line = raw_line.trim();
        if let Some(rest) = line.strip_prefix("## ") {
            if let Some((title, tag)) = rest.rsplit_once('[') {
                current_section = title.trim().to_string();
                current_policy = match tag.trim_end_matches(']').to_lowercase().as_str() {
                    "auto" => Policy::Auto,
                    "never" => Policy::Never,
                    _ => Policy::Ask,
                };
            } else {
                current_section = rest.trim().to_string();
                current_policy = Policy::Ask;
            }
            continue;
        }

        if let Some(item) = line.strip_prefix("- ").or_else(|| line.strip_prefix("* ")) {
            if let Some((left, value)) = item.split_once(':') {
                let (key, policy) = if let Some((k, tag)) = left.rsplit_once('[') {
                    let p = match tag.trim_end_matches(']').to_lowercase().as_str() {
                        "auto" => Policy::Auto,
                        "never" => Policy::Never,
                        _ => current_policy,
                    };
                    (k.trim().to_string(), p)
                } else {
                    (left.trim().to_string(), current_policy)
                };

                fields.push(VaultField {
                    key,
                    value: value.trim().to_string(),
                    section: current_section.clone(),
                    policy,
                });
            }
        }
    }
    fields
}`;

  const guardRs = `use aho_corasick::{AhoCorasick, AhoCorasickBuilder};
use regex::Regex;
use crate::vault::{Policy, VaultField};

pub struct OutputLeakGuard {
    matcher: AhoCorasick,
    iban_re: Regex,
    tax_re: Regex,
}

impl OutputLeakGuard {
    pub fn from_vault(fields: &[VaultField]) -> Self {
        let mut patterns: Vec<String> = Vec::new();
        for f in fields.iter().filter(|f| f.policy == Policy::Never) {
            patterns.push(f.value.clone());
            let compact = f.value.replace(' ', "");
            if compact.len() >= 6 {
                patterns.push(compact);
            }
        }
        let matcher = AhoCorasickBuilder::new()
            .ascii_case_insensitive(true)
            .build(&patterns)
            .expect("valid aho-corasick patterns");

        Self {
            matcher,
            iban_re: Regex::new(r"\\b[A-Z]{2}\\d{2}(?:\\s?[A-Z0-9]){10,28}\\b").unwrap(),
            tax_re: Regex::new(r"\\b\\d{2}\\s?\\d{3}\\s?\\d{3}\\s?\\d{3}\\b").unwrap(),
        }
    }

    pub fn scrub_leaks(&self, output: &str) -> (String, usize) {
        let mut blocked = 0usize;
        let step1 = self.matcher.replace_all(output, &vec!["[BLOCKED_NEVER_SECRET]"; self.matcher.patterns_len()]);
        if step1 != output {
            blocked += 1;
        }
        let step2 = self.iban_re.replace_all(&step1, "[REDACTED_IBAN]").to_string();
        let step3 = self.tax_re.replace_all(&step2, "[REDACTED_TAX_ID]").to_string();
        (step3, blocked)
    }
}`;

  const llmRs = `use serde::{Deserialize, Serialize};

#[derive(Serialize)]
struct ChatRequest<'a> {
    model: &'a str,
    messages: Vec<Message<'a>>,
    temperature: f32,
}

#[derive(Serialize)]
struct Message<'a> {
    role: &'a str,
    content: &'a str,
}

#[derive(Deserialize)]
pub struct ChatResponse {
    pub choices: Vec<Choice>,
}

#[derive(Deserialize)]
pub struct Choice {
    pub message: ResponseMessage,
}

#[derive(Deserialize)]
pub struct ResponseMessage {
    pub content: String,
}

pub async fn query_local_llama(prompt: &str) -> Result<String, reqwest::Error> {
    let client = reqwest::Client::new();
    let payload = ChatRequest {
        model: "privacyguard-qwen3.5-2b-Q4_K_M",
        messages: vec![
            Message {
                role: "system",
                content: "Return strict JSON matching the PrivacyGuard form/redaction schema.",
            },
            Message { role: "user", content: prompt },
        ],
        temperature: 0.0,
    };

    let res: ChatResponse = client
        .post("http://127.0.0.1:8080/v1/chat/completions")
        .json(&payload)
        .send()
        .await?
        .json()
        .await?;

    Ok(res.choices.into_iter().next().map(|c| c.message.content).unwrap_or_default())
}`;

  const distilUseCase = `# PrivacyGuard — Distil Labs Use Case Specification

## Task Contract (Option B: Strict JSON Engine)
- **Task Type:** \`question-answering\` (Structured JSON output)
- **Active Vault Summary:** ${autoCount} \`[auto]\`, ${askCount} \`[ask]\`, ${neverCount} \`[never]\` fields
- **Teacher & Judge Model:** \`zai.glm-5.3-low-thinking\`
- **Student Models (Parallel Training):** \`Qwen3.5-2B\` & \`Qwen3.5-4B\` (GGUF Q4_K_M)

## Input Format
1. Filtered \`agent.md\` vault context (\`[never]\` fields replaced with \`[LOCKED_NEVER]\`).
2. Target form snippet or pre-masked document text.

## Output Schema
\`\`\`json
{
  "fills": [
    {
      "targetField": "Vorname",
      "proposedValue": "Max",
      "sourceSection": "Identity",
      "policy": "auto"
    }
  ],
  "redactions": [
    {
      "text": "Dr. Heinrich Sommer",
      "category": "FOREIGN_PII"
    }
  ],
  "security_flag": "none | prompt_injection"
}
\`\`\`

## Weekend Training Config Defaults
\`\`\`yaml
base:
  llm_num_parallel_requests: 32
  teacher_model: zai.glm-5.3-low-thinking
  judge_model: zai.glm-5.3-low-thinking
synthgen:
  train_generation_target: 1500
  validation_instructions: >
    Reject any sample where a [never] value appears in fills or where missing fields are hallucinated.
training:
  per_device_train_batch_size: 4
  gradient_accumulation_steps: 4
  learning_rate: 2e-4
  num_train_epochs: 2
\`\`\``;

  const aikidoWorkflow = `name: PrivacyGuard Aikido AppSec Gate

on:
  pull_request:
  push:
    branches: [main]

jobs:
  aikido-security-check:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - name: Prevent real agent.md commits
        run: |
          if git ls-files | grep -E '(^|/)agent\\.md$|\\.env$'; then
            echo "ERROR: Personal agent.md or .env file tracked in repository!"
            exit 1
          fi
      - name: Run Aikido Safe Chain & CI Scanner
        env:
          AIKIDO_API_KEY: \${{ secrets.AIKIDO_API_KEY }}
        run: npx @aikidosec/ci-api-client scan --fail-on-critical`;

  return [
    {
      id: 'agent-md',
      filename: 'agent.md',
      language: 'markdown',
      descriptionDe: 'Die Regeln deines aktiven Profils. Feldwerte sind leer.',
      descriptionEn: 'Rules from the active profile, with blank values.',
      content: exportVaultPolicy(parsed),
    },
    {
      id: 'cargo-toml',
      filename: 'Cargo.toml',
      language: 'toml',
      descriptionDe: 'Rust Core Abhängigkeiten (axum, aho-corasick, regex, reqwest).',
      descriptionEn: 'Rust Core dependencies (axum, aho-corasick, regex, reqwest).',
      content: cargoToml,
    },
    {
      id: 'vault-rs',
      filename: 'src/vault.rs',
      language: 'rust',
      descriptionDe: 'Rust Markdown-Parser für [auto], [ask] und [never]-Sektionen.',
      descriptionEn: 'Rust Markdown parser for [auto], [ask], and [never] policies.',
      content: vaultRs,
    },
    {
      id: 'guard-rs',
      filename: 'src/guard.rs',
      language: 'rust',
      descriptionDe: 'Deterministischer Aho-Corasick + Regex Output-Leak-Guard.',
      descriptionEn: 'Deterministic Aho-Corasick + Regex Output-Leak-Guard.',
      content: guardRs,
    },
    {
      id: 'llm-rs',
      filename: 'src/llm.rs',
      language: 'rust',
      descriptionDe: 'Lokaler OpenAI-Client gegen llama-server (127.0.0.1:8080).',
      descriptionEn: 'Local OpenAI-compatible client targeting llama-server (127.0.0.1:8080).',
      content: llmRs,
    },
    {
      id: 'distil-use-case',
      filename: 'hackathon/use-case.md',
      language: 'markdown',
      descriptionDe: 'Distil Labs Use-Case-Vertrag & Trainings-Defaults für Qwen3.5-2B/4B.',
      descriptionEn: 'Distil Labs use-case contract & training defaults for Qwen3.5-2B/4B.',
      content: distilUseCase,
    },
    {
      id: 'aikido-ci',
      filename: '.github/workflows/aikido-guard.yml',
      language: 'yaml',
      descriptionDe: 'Aikido CI-Gate gegen versehentliche agent.md- oder Secret-Commits.',
      descriptionEn: 'Aikido CI gate preventing accidental agent.md or secret commits.',
      content: aikidoWorkflow,
    },
  ];
}

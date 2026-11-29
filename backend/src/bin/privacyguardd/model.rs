use std::borrow::Cow;
use std::num::NonZeroU16;

use super::{
    Answer, BTreeMap, BTreeSet, Fault, Field, Mode, Output, Redaction, ReviewChange, Span, Uuid,
    checked_answer, default_case_fold_str, json, render_spans,
};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::fs::File;
use std::io::Read;
use std::path::Path;
use std::time::Duration;

const PROMPT_DIGEST: &str = "eb8df2e3a2f4c6af2f9b07726ddff4ac47842f889308c81b45d90c151395ce0b";
const VAULT_FILE_LIMIT: u64 = 32_768;
const REDACTION_INSTRUCTION: &str =
    "An empty VAULT is expected in redact mode. Identify PII in TARGET independently of VAULT.";

#[derive(Deserialize, PartialEq, Serialize)]
#[serde(deny_unknown_fields)]
pub(super) struct ModelField {
    id: String,
    label: String,
    read_only: bool,
}

#[derive(Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
enum Policy {
    Auto,
    Ask,
    Never,
}

impl Policy {
    fn name(self) -> &'static str {
        match self {
            Self::Auto => "auto",
            Self::Ask => "ask",
            Self::Never => "never",
        }
    }
}

type Entry = (String, String, Policy);
type Vault = BTreeMap<String, Entry>;

pub(super) struct LocalModel {
    client: ureq::Agent,
    completion_url: String,
    system_prompt: String,
    vault: Vault,
}

impl LocalModel {
    pub(super) fn from_environment() -> Result<Option<Self>, Box<dyn std::error::Error>> {
        let Some(port) = std::env::var_os("PRIVACYGUARD_MODEL_PORT") else {
            return Ok(None);
        };
        let port = port
            .to_str()
            .and_then(|port| port.parse::<NonZeroU16>().ok())
            .ok_or("Invalid local model port")?;
        let prompt_path =
            std::env::var_os("PRIVACYGUARD_MODEL_PROMPT").ok_or("Missing S1 system prompt path")?;
        let system_prompt =
            read_text(Path::new(&prompt_path), 8192).map_err(|_| "Cannot read S1 system prompt")?;
        if format!("{:x}", Sha256::digest(system_prompt.as_bytes())) != PROMPT_DIGEST {
            return Err("System prompt hash differs from the S1 training prompt".into());
        }
        let vault = match std::env::var_os("PRIVACYGUARD_VAULT_FILE") {
            Some(path) => {
                let text = read_text(Path::new(&path), VAULT_FILE_LIMIT)
                    .map_err(|_| "Cannot read local agent.md")?;
                parse_vault(&text).ok_or("Invalid local agent.md")?
            }
            None => Vault::new(),
        };
        let client = ureq::Agent::config_builder()
            .proxy(None)
            .max_redirects(0)
            .max_redirects_will_error(true)
            .timeout_global(Some(Duration::from_secs(60)))
            .build()
            .into();
        Ok(Some(Self {
            client,
            completion_url: format!("http://127.0.0.1:{port}/v1/chat/completions"),
            system_prompt,
            vault,
        }))
    }

    pub(super) fn has_vault(&self) -> bool {
        !self.vault.is_empty()
    }

    fn predict(
        &self,
        mode: Mode,
        target: &str,
        entries: &BTreeMap<&str, &Entry>,
    ) -> Result<Answer, Fault> {
        let vault = serde_json::to_string(entries).map_err(|_| Fault::InvalidModelOutput)?;
        let prompt = model_prompt(mode, target, entries);
        let system_prompt = match mode {
            Mode::Redact => Cow::Owned(format!("{}\n{REDACTION_INSTRUCTION}", self.system_prompt)),
            Mode::FillForm => Cow::Borrowed(self.system_prompt.as_str()),
        };
        let mut response = self
            .client
            .post(&self.completion_url)
            .send_json(json!({
                "model":"privacyguard-s1",
                "temperature":0,
                "max_tokens":1536,
                "stream":false,
                "cache_prompt":false,
                "response_format":{"type":"json_object"},
                "chat_template_kwargs":{"enable_thinking":false},
                "messages":[
                    {"role":"system","content":system_prompt},
                    {"role":"user","content":prompt},
                ],
            }))
            .map_err(|_| Fault::ModelUnavailable)?;
        if response.status() != 200 {
            return Err(Fault::ModelUnavailable);
        }
        let Completion { choices } = response
            .body_mut()
            .with_config()
            .limit(65_536)
            .read_json::<Completion>()
            .map_err(|_| Fault::InvalidModelOutput)?;
        let [choice] = choices.as_slice() else {
            return Err(Fault::InvalidModelOutput);
        };
        if choice.finish_reason != "stop" {
            return Err(Fault::InvalidModelOutput);
        }
        let answer = checked_answer(mode, &vault, target, &choice.message.content)?;
        if answer.injection_detected {
            return Err(Fault::DocumentInstruction);
        }
        Ok(answer)
    }

    pub(super) fn review_redaction(&self, original: &str) -> Result<Output, Fault> {
        let answer = self.predict(Mode::Redact, original, &BTreeMap::new())?;
        let spans = proposed_spans(original, &answer.redactions)?;
        let text = if spans.is_empty() {
            "Das Modell hat keine Schwärzungen vorgeschlagen."
        } else {
            "Keine Schwärzungen freigegeben."
        };
        let pending = spans
            .into_iter()
            .enumerate()
            .map(|(index, span)| Field {
                id: Uuid::new_v4(),
                label: format!("Fundstelle {} · {}", index + 1, span.text),
                context: Some(span_context(original, &span)),
                change: ReviewChange::Redact(span),
            })
            .collect();
        Ok(Output {
            text: text.to_owned(),
            pending,
            ..Output::default()
        })
    }

    pub(super) fn review_form(
        &self,
        fields: &[ModelField],
        eligible: &BTreeMap<String, String>,
    ) -> Result<Output, Fault> {
        let (target, entries, blocked) = form_input(fields, eligible, &self.vault);
        if entries.values().all(|entry| entry.2 == Policy::Never) {
            return Ok(Output {
                text: "Keine passenden Tresorwerte gefunden.".to_owned(),
                blocked,
                ..Output::default()
            });
        }
        let mut answer = self.predict(Mode::FillForm, &target, &entries)?;
        let matches_field = |label: &String| {
            eligible.contains_key(label)
                && entries.contains_key(default_case_fold_str(label).as_str())
        };
        if !answer.fills.keys().all(matches_field)
            || !answer.ask_confirm.keys().all(matches_field)
            || !answer.blocked.iter().all(matches_field)
        {
            return Err(Fault::InvalidModelOutput);
        }
        answer.blocked = blocked;
        Output::form(&target, answer, true)
    }
}

#[derive(Deserialize)]
struct Completion {
    choices: Vec<Choice>,
}

#[derive(Deserialize)]
struct Choice {
    finish_reason: String,
    message: Message,
}

#[derive(Deserialize)]
struct Message {
    content: String,
}

fn read_text(path: &Path, limit: u64) -> std::io::Result<String> {
    if !path.metadata()?.is_file() {
        return Err(std::io::Error::other("Expected a regular file"));
    }
    let mut content = String::new();
    File::open(path)?
        .take(limit + 1)
        .read_to_string(&mut content)?;
    if content.len() as u64 > limit {
        return Err(std::io::Error::other("File exceeds limit"));
    }
    Ok(content)
}

fn parse_vault(text: &str) -> Option<Vault> {
    let mut vault = Vault::new();
    for line in text.lines().map(str::trim).filter(|line| !line.is_empty()) {
        let (entry, marker) = line.strip_prefix("- ")?.rsplit_once(" [")?;
        let (label, value) = entry.split_once(':').unwrap_or((entry, ""));
        let label = label.trim();
        let value = value.trim();
        let policy = match marker {
            "auto]" => Policy::Auto,
            "ask]" => Policy::Ask,
            "never]" => Policy::Never,
            _ => return None,
        };
        if !simple_label(label)
            || (policy != Policy::Never
                && (value.is_empty() || value.len() > 512 || value.chars().any(char::is_control)))
        {
            return None;
        }
        let value = if policy == Policy::Never { "" } else { value };
        if vault
            .insert(
                default_case_fold_str(label),
                (label.to_owned(), value.to_owned(), policy),
            )
            .is_some()
        {
            return None;
        }
    }
    Some(vault)
}

fn simple_label(label: &str) -> bool {
    !label.is_empty()
        && label.len() <= 160
        && !label.contains([':', '[', ']'])
        && !label.chars().any(char::is_control)
}

pub(super) fn field_ids(fields: &[ModelField]) -> Result<BTreeMap<String, String>, Fault> {
    if fields.is_empty() || fields.len() > 32 {
        return Err(Fault::InvalidRequest);
    }
    let mut ids = BTreeSet::new();
    let mut counts = BTreeMap::new();
    for field in fields {
        if field.id.trim().is_empty()
            || field.label.trim().is_empty()
            || field.id.len() > 160
            || field.label.len() > 160
            || field.id.chars().any(char::is_control)
            || field.label.chars().any(char::is_control)
            || !ids.insert(&field.id)
        {
            return Err(Fault::InvalidRequest);
        }
        *counts
            .entry(default_case_fold_str(field.label.trim()))
            .or_insert(0) += 1;
    }
    Ok(fields
        .iter()
        .filter(|field| {
            !field.read_only
                && field.label == field.label.trim()
                && simple_label(&field.label)
                && counts.get(&default_case_fold_str(&field.label)) == Some(&1)
        })
        .map(|field| (field.label.clone(), field.id.clone()))
        .collect())
}

fn form_input<'a>(
    fields: &[ModelField],
    eligible: &BTreeMap<String, String>,
    vault: &'a Vault,
) -> (String, BTreeMap<&'a str, &'a Entry>, Vec<String>) {
    let mut target = String::new();
    let mut entries = BTreeMap::new();
    let mut blocked = BTreeSet::new();
    for field in fields {
        let key = default_case_fold_str(field.label.trim());
        let entry = vault.get_key_value(&key);
        if field.read_only || entry.is_some_and(|(_, entry)| entry.2 == Policy::Never) {
            blocked.insert(field.label.clone());
        }
        if eligible.contains_key(&field.label)
            && let Some((key, entry)) = entry
        {
            entries.insert(key.as_str(), entry);
            target.push_str(&field.label);
            target.push_str(": ____\n");
        }
    }
    (target, entries, blocked.into_iter().collect())
}

fn model_prompt(mode: Mode, target: &str, entries: &BTreeMap<&str, &Entry>) -> String {
    let mut prompt = format!("MODE: {}\nVAULT:\n", mode.name());
    for (field, value, policy) in entries.values().copied() {
        prompt.push_str("- ");
        prompt.push_str(field);
        if *policy != Policy::Never {
            prompt.push_str(": ");
            prompt.push_str(value);
        }
        prompt.push_str(" [");
        prompt.push_str(policy.name());
        prompt.push_str("]\n");
    }
    prompt.push_str("TARGET:\n");
    prompt.push_str(target);
    prompt
}

fn proposed_spans(original: &str, proposed: &[Redaction]) -> Result<Vec<Span>, Fault> {
    if proposed.len() > 100 || proposed.iter().any(|item| item.text.len() > 512) {
        return Err(Fault::InvalidModelOutput);
    }
    let terms: BTreeSet<_> = proposed.iter().map(|item| item.text.as_str()).collect();
    let mut spans = Vec::new();
    for (start, (offset, _)) in original.char_indices().enumerate() {
        for term in terms
            .iter()
            .filter(|term| original[offset..].starts_with(**term))
        {
            if spans.len() == 100 {
                return Err(Fault::InvalidModelOutput);
            }
            spans.push(Span {
                start,
                end: start + term.chars().count(),
                text: (*term).to_owned(),
            });
        }
    }
    render_spans(original, &spans).ok_or(Fault::InvalidModelOutput)?;
    Ok(spans)
}

fn span_context(original: &str, span: &Span) -> String {
    let start = span.start.saturating_sub(30);
    let excerpt = |from, length| {
        original
            .chars()
            .skip(from)
            .take(length)
            .map(|c| if c.is_control() { ' ' } else { c })
            .collect::<String>()
    };
    format!(
        "{}⟦{}⟧{}",
        excerpt(start, span.start - start),
        span.text,
        excerpt(span.end, 30)
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn one_repeated_model_term_produces_two_separately_addressable_spans() {
        let proposals = [Redaction { text: "Ä".into() }];
        let spans =
            proposed_spans("😀 Ä oder Ä", &proposals).unwrap_or_else(|_| panic!("valid spans"));
        assert_eq!(spans.len(), 2);
        assert_eq!(span_context("😀 Ä oder Ä", &spans[1]), "😀 Ä oder ⟦Ä⟧");
        assert_eq!(
            render_spans("😀 Ä oder Ä", &spans[1..]).as_deref(),
            Some("😀 Ä oder [GESCHWÄRZT]")
        );
        assert!(proposed_spans("aaa", &[Redaction { text: "aa".into() }]).is_err());
    }

    #[test]
    fn model_only_receives_vault_entries_for_unique_writable_fields() {
        let vault = parse_vault(
            "- Vorname: Lina [auto]\n- E-Mail: lina@example.test [ask]\n- IBAN: NEVER_CANARY [never]\n- Telefon: OUT_OF_SCOPE [auto]\n- Kontakt: AMBIGUOUS [auto]\n- Passwort: READ_ONLY [auto]\n",
        ).unwrap();
        let fields: Vec<ModelField> = serde_json::from_value(json!([
            {"id":"a","label":"Vorname","read_only":false},
            {"id":"e","label":"E-Mail","read_only":false},
            {"id":"i","label":"IBAN","read_only":false},
            {"id":"k1","label":"Kontakt","read_only":false},
            {"id":"k2","label":"kontakt","read_only":false},
            {"id":"p","label":"Passwort","read_only":true}
        ]))
        .unwrap();
        let (target, entries, blocked) = form_input(
            &fields,
            &field_ids(&fields).unwrap_or_else(|_| panic!("valid fields")),
            &vault,
        );
        let prompt = model_prompt(Mode::FillForm, &target, &entries);
        assert_eq!(blocked, ["IBAN", "Passwort"]);
        assert_eq!(
            prompt,
            "MODE: fill_form\nVAULT:\n- E-Mail: lina@example.test [ask]\n- IBAN [never]\n- Vorname: Lina [auto]\nTARGET:\nVorname: ____\nE-Mail: ____\nIBAN: ____\n",
        );
        assert!(parse_vault("- Name: A [auto]\n- name [never]").is_none());
    }
}

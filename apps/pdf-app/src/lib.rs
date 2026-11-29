#![forbid(unsafe_code)]

use serde::{Deserialize, Serialize};

#[cfg(all(not(target_arch = "wasm32"), feature = "pdf"))]
pub mod pdf;
#[cfg(target_arch = "wasm32")]
mod web;

#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Mode {
    FillForm,
    Redact,
}

#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Status {
    Queued,
    Running,
    NeedsApproval,
    Completed,
    Failed,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FormRow {
    pub target_field: String,
    pub proposed_value: Option<String>,
    pub policy: String,
    pub approved: bool,
}

pub fn approved_rows(rows: Vec<FormRow>) -> Vec<FormRow> {
    rows.into_iter()
        .filter(|row| {
            matches!(row.policy.as_str(), "auto" | "ask")
                && row.approved
                && row.proposed_value.is_some()
        })
        .collect()
}

#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct Span {
    pub start: usize,
    pub end: usize,
    pub text: String,
}

#[derive(Deserialize, Serialize)]
pub struct Preview {
    pub original: String,
    pub spans: Vec<Span>,
}

impl Preview {
    /// The wire format uses Unicode codepoints. Check that every span names exactly its own slice.
    pub fn parts(&self) -> Option<Vec<(&str, bool)>> {
        let offsets: Vec<_> = self
            .original
            .char_indices()
            .map(|(offset, _)| offset)
            .chain([self.original.len()])
            .collect();
        let mut parts = Vec::new();
        let mut previous = 0;
        for span in &self.spans {
            let start = *offsets.get(span.start)?;
            let end = *offsets.get(span.end)?;
            if start < previous || start >= end || self.original.get(start..end)? != span.text {
                return None;
            }
            parts.push((&self.original[previous..start], false));
            parts.push((&self.original[start..end], true));
            previous = end;
        }
        parts.push((&self.original[previous..], false));
        Some(parts)
    }
}

pub fn block_count(text: &str) -> usize {
    text.encode_utf16().count().clamp(4, 18)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn preview_offsets_are_codepoints_and_exact() {
        let mut preview = Preview {
            original: "😀 Ä😀 Ä😀".to_owned(),
            spans: vec![Span {
                start: 5,
                end: 7,
                text: "Ä😀".to_owned(),
            }],
        };
        assert_eq!(
            preview.parts(),
            Some(vec![("😀 Ä😀 ", false), ("Ä😀", true), ("", false)])
        );
        preview.spans[0].start = 6;
        assert!(preview.parts().is_none());
    }
}

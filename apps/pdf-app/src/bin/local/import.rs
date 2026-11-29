use std::collections::BTreeSet;
use std::os::unix::fs::PermissionsExt;

use axum::body::Bytes;
use axum::extract::multipart::MultipartRejection;
use axum::extract::rejection::BytesRejection;
use axum::extract::{Multipart, Path as RoutePath};

use super::*;

const REVIEW_LIMIT: usize = 32_768;
const TEXT_LIMIT: usize = 8192;
const UNSUPPORTED: Failure = (StatusCode::UNPROCESSABLE_ENTITY, "pdf_unsupported");
const BAD_SELECTION: Failure = (StatusCode::UNPROCESSABLE_ENTITY, "pdf_selection_invalid");
const SIZE: Failure = (StatusCode::PAYLOAD_TOO_LARGE, "pdf_import_too_large");
const CHANGED: Failure = (StatusCode::CONFLICT, "pdf_source_changed");

pub(super) fn routes() -> Router<Arc<Gateway>> {
    Router::new()
        .route("/inspect/{mode}", post(inspect))
        .route("/import", post(register))
        .layer(DefaultBodyLimit::max(PDF_LIMIT as usize + 65_536))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Review {
    sha256: String,
    edits: Edits,
}

#[derive(Deserialize)]
#[serde(tag = "mode", rename_all = "snake_case", deny_unknown_fields)]
enum Edits {
    Redact { terms: Vec<String> },
    FillForm { values: BTreeMap<String, String> },
    ModelRedact {},
    ModelFillForm {},
}

#[derive(Serialize)]
#[serde(untagged)]
pub(super) enum Registration {
    Reviewed(PdfAction),
    Model(ModelPdf),
}

#[derive(Serialize)]
#[serde(tag = "mode", rename_all = "snake_case")]
pub(super) enum ModelPdf {
    ModelRedact { original: String },
    ModelFillForm { fields: Vec<ModelField> },
}

#[derive(Serialize)]
pub(super) struct ModelField {
    id: String,
    label: String,
    read_only: bool,
}

fn validate_size(bytes: &[u8]) -> Result<()> {
    if bytes.len() > PDF_LIMIT as usize {
        return Err(SIZE);
    }
    if !bytes.starts_with(b"%PDF-") {
        return Err(UNSUPPORTED);
    }
    Ok(())
}

fn text_pdf(bytes: &[u8]) -> Result<pdf::TextDocument> {
    let doc = pdf::inspect_text_bytes(bytes).map_err(|_| UNSUPPORTED)?;
    if doc.text.len() > TEXT_LIMIT || doc.text.trim().is_empty() {
        return Err(UNSUPPORTED);
    }
    Ok(doc)
}

fn form_pdf(bytes: &[u8]) -> Result<pdf::FormDocument> {
    let doc = pdf::inspect_form_bytes(bytes).map_err(|_| UNSUPPORTED)?;
    if doc.fields.len() > 32
        || !doc.fields.values().any(|field| !field.read_only)
        || doc.fields.iter().any(|(id, field)| {
            !field.value.is_empty()
                || id.len() > 160
                || field.label.len() > 160
                || id.trim().is_empty()
                || field.label.trim().is_empty()
                || id.chars().any(char::is_control)
                || field.label.chars().any(char::is_control)
        })
    {
        return Err(UNSUPPORTED);
    }
    Ok(doc)
}

async fn inspect(
    State(state): State<Arc<Gateway>>,
    RoutePath(mode): RoutePath<Mode>,
    body: std::result::Result<Bytes, BytesRejection>,
) -> Response {
    let Ok(bytes) = body else {
        return failure(SIZE);
    };
    let result = tokio::task::spawn_blocking(move || {
        validate_size(&bytes)?;
        let mut result = match mode {
            Mode::Redact => {
                let doc = text_pdf(&bytes)?;
                json!({"sha256":doc.sha256,"text":doc.text})
            }
            Mode::FillForm => {
                let doc = form_pdf(&bytes)?;
                let fields: Vec<_> = doc.fields.iter().map(|(id, field)| json!({
                    "id":id,"label":field.label,"page":field.page,"read_only":field.read_only
                })).collect();
                json!({"sha256":doc.sha256,"fields":fields})
            }
        };
        let key = match mode {
            Mode::Redact => "redact",
            Mode::FillForm => "fill_form",
        };
        let enabled = socket_rpc(&state.socket, &Operation::PdfOptions {})
            .is_ok_and(|reply| reply["ok"] == true && reply["result"][key] == true);
        result["local_model"] = json!(enabled);
        Ok(result)
    })
    .await;
    reply(result.unwrap_or(Err(UNAVAILABLE)))
}

fn exact_spans(original: &str, terms: &[String]) -> Result<Vec<Span>> {
    if terms.is_empty() || terms.len() > 32 {
        return Err(BAD_SELECTION);
    }
    let mut spans = Vec::new();
    for term in terms.iter().collect::<BTreeSet<_>>() {
        if term.trim().is_empty() || term.len() > 512 {
            return Err(BAD_SELECTION);
        }
        let mut found = false;
        let length = term.chars().count();
        for (start, (byte, _)) in original.char_indices().enumerate() {
            if original[byte..].starts_with(term) {
                if spans.len() == 100 {
                    return Err(BAD_SELECTION);
                }
                spans.push(Span {
                    start,
                    end: start + length,
                    text: term.clone(),
                });
                found = true;
            }
        }
        if !found {
            return Err(BAD_SELECTION);
        }
    }
    spans.sort_by_key(|span| span.start);
    if spans.windows(2).any(|pair| pair[0].end > pair[1].start) {
        return Err(BAD_SELECTION);
    }
    Ok(spans)
}

fn prepare(bytes: &[u8], review: Review) -> Result<Registration> {
    validate_size(bytes)?;
    if pdf::digest(bytes) != review.sha256 {
        return Err(CHANGED);
    }
    match review.edits {
        Edits::Redact { terms } => {
            let doc = text_pdf(bytes)?;
            let spans = exact_spans(&doc.text, &terms)?;
            pdf::redact_bytes(bytes, &review.sha256, &spans).map_err(|_| PDF_FAIL)?;
            Ok(Registration::Reviewed(PdfAction::Redact {
                original: doc.text,
                spans,
            }))
        }
        Edits::FillForm { values } => {
            let doc = form_pdf(bytes)?;
            if values.is_empty() || values.len() > doc.fields.len() {
                return Err(BAD_SELECTION);
            }
            let mut fields = Vec::new();
            for (id, value) in &values {
                let field = doc
                    .fields
                    .get(id)
                    .filter(|field| !field.read_only)
                    .ok_or(BAD_SELECTION)?;
                if value.trim().is_empty()
                    || value.len() > 512
                    || value.chars().any(char::is_control)
                {
                    return Err(BAD_SELECTION);
                }
                fields.push(ConfirmedField {
                    id: id.clone(),
                    label: field.label.clone(),
                    value: value.clone(),
                });
            }
            pdf::fill_form_bytes(bytes, &review.sha256, &values).map_err(|_| PDF_FAIL)?;
            Ok(Registration::Reviewed(PdfAction::FillForm { fields }))
        }
        Edits::ModelRedact {} => {
            let doc = text_pdf(bytes)?;
            Ok(Registration::Model(ModelPdf::ModelRedact {
                original: doc.text,
            }))
        }
        Edits::ModelFillForm {} => {
            let doc = form_pdf(bytes)?;
            let fields = doc
                .fields
                .into_iter()
                .map(|(id, field)| ModelField {
                    id,
                    label: field.label,
                    read_only: field.read_only,
                })
                .collect();
            Ok(Registration::Model(ModelPdf::ModelFillForm { fields }))
        }
    }
}

async fn read_upload(mut parts: Multipart) -> Result<(Bytes, Review)> {
    let mut source = None;
    let mut review = None;
    while let Some(part) = parts.next_field().await.map_err(|_| INVALID)? {
        match part.name() {
            Some("pdf") if source.is_none() => {
                let bytes = part.bytes().await.map_err(|_| SIZE)?;
                validate_size(&bytes)?;
                source = Some(bytes);
            }
            Some("review") if review.is_none() => {
                let bytes = part.bytes().await.map_err(|_| SIZE)?;
                if bytes.len() > REVIEW_LIMIT {
                    return Err(SIZE);
                }
                review = Some(serde_json::from_slice(&bytes).map_err(|_| INVALID)?);
            }
            _ => return Err(INVALID),
        }
    }
    Ok((source.ok_or(INVALID)?, review.ok_or(INVALID)?))
}

async fn register(
    State(state): State<Arc<Gateway>>,
    parts: std::result::Result<Multipart, MultipartRejection>,
) -> Response {
    let (bytes, review) = match parts.map_err(|_| INVALID) {
        Ok(parts) => match read_upload(parts).await {
            Ok(upload) => upload,
            Err(error) => return failure(error),
        },
        Err(error) => return failure(error),
    };
    let result = tokio::task::spawn_blocking(move || {
        let sha256 = review.sha256.clone();
        let action = prepare(&bytes, review)?;
        if !std::fs::symlink_metadata(&state.imports)
            .is_ok_and(|meta| meta.is_dir() && meta.permissions().mode() & 0o777 == 0o700)
        {
            return Err(UNAVAILABLE);
        }
        let mut stage = tempfile::Builder::new()
            .prefix("incoming-")
            .rand_bytes(6)
            .suffix(".pdf")
            .tempfile_in(&state.imports)
            .map_err(|_| UNAVAILABLE)?;
        let filename = stage
            .path()
            .file_name()
            .and_then(|name| name.to_str())
            .ok_or(UNAVAILABLE)?;
        let request = Operation::RegisterPdf {
            staged_file: filename.to_owned(),
            sha256,
            action,
        };
        if serde_json::to_vec(&request).map_err(|_| INVALID)?.len() >= 65_536 {
            return Err(SIZE);
        }
        stage.write_all(&bytes).map_err(|_| UNAVAILABLE)?;
        let response = socket_rpc(&state.socket, &request)?;
        if response["ok"] != true {
            return Err(match response["error"].as_str() {
                Some("capacity_reached") => (StatusCode::CONFLICT, "capacity_reached"),
                Some("model_unavailable") => (StatusCode::SERVICE_UNAVAILABLE, "model_unavailable"),
                _ => UNAVAILABLE,
            });
        }
        Ok(response["result"].clone())
    })
    .await;
    reply(result.unwrap_or(Err(UNAVAILABLE)))
}

fn reply(result: Result<Value>) -> Response {
    match result {
        Ok(result) => Json(json!({"ok":true,"result":result})).into_response(),
        Err(error) => failure(error),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn literal_selection_counts_every_occurrence_in_codepoints() {
        let spans = exact_spans("😀 Ä Ä, Ende", &["Ä".to_owned()]).unwrap();
        assert_eq!((spans[0].start, spans[1].start), (2, 4));
        assert!(exact_spans("aaa", &["aa".to_owned()]).is_err());
        assert!(exact_spans("abc", &["a".to_owned(), "ab".to_owned()]).is_err());
        assert!(exact_spans("abc", &["x".to_owned()]).is_err());
    }
}

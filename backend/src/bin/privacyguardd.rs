use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::fs;
use std::io::{self, BufReader, Read, Write};
use std::net::{Ipv4Addr, TcpListener, TcpStream};
use std::os::unix::fs::{DirBuilderExt, FileTypeExt, OpenOptionsExt, PermissionsExt};
use std::os::unix::net::{UnixListener, UnixStream};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, mpsc};
use std::time::Duration;

use caseless::default_case_fold_str;
use privacyguard_contract::port::validate_json;
use privacyguard_pilot::{
    Fault, McpRequest, Mode, Reply, Status, Summary, read_frame, write_frame,
};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json, value::RawValue};
use sha2::{Digest, Sha256};
use uuid::Uuid;

#[path = "privacyguardd/model.rs"]
mod model;
use model::{LocalModel, ModelField};

const IO_TIMEOUT: Duration = Duration::from_secs(2);
const JOB_LIMIT: usize = 128;
const IMPORT_LIMIT: usize = 16;
const PDF_LIMIT: u64 = 4 * 1024 * 1024;

#[derive(Deserialize)]
struct Fixtures {
    cases: Vec<Fixture>,
}

#[derive(Deserialize)]
struct Fixture {
    source_test_row: u32,
    model_input: String,
    expected: Box<RawValue>,
    pdf: Option<FixturePdf>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct FixturePdf {
    file: String,
    #[serde(default)]
    field_ids: BTreeMap<String, String>,
}

#[derive(Serialize)]
struct PdfSource {
    file: String,
    sha256: String,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    runtime: bool,
    #[serde(skip)]
    field_ids: BTreeMap<String, String>,
    #[serde(skip)]
    _snapshot: Option<tempfile::NamedTempFile>,
}

impl PdfSource {
    fn register(
        registration: FixturePdf,
        directory: &Path,
        mode: Mode,
        target: &str,
    ) -> Option<Self> {
        let FixturePdf { file, field_ids } = registration;
        if !file.ends_with(".pdf")
            || !file
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || b"-_.".contains(&byte))
        {
            return None;
        }
        let mut ids = BTreeSet::new();
        if field_ids
            .values()
            .any(|id| id.trim().is_empty() || !ids.insert(id))
        {
            return None;
        }
        match mode {
            Mode::FillForm => {
                let mut labels = BTreeSet::new();
                for label in target
                    .lines()
                    .filter_map(|line| line.strip_suffix(": ____"))
                {
                    if !field_ids.contains_key(label) || !labels.insert(label) {
                        return None;
                    }
                }
                if labels.is_empty() || labels.len() != field_ids.len() {
                    return None;
                }
            }
            Mode::Redact if !field_ids.is_empty() => return None,
            Mode::Redact => {}
        }
        let bytes = read_pdf(&directory.join(&file)).ok()?;
        Some(Self {
            file,
            sha256: format!("{:x}", Sha256::digest(&bytes)),
            runtime: false,
            field_ids,
            _snapshot: None,
        })
    }
}

fn read_pdf(path: &Path) -> Result<Vec<u8>, Fault> {
    if !fs::symlink_metadata(path).is_ok_and(|metadata| metadata.is_file()) {
        return Err(Fault::InvalidRequest);
    }
    let mut bytes = Vec::new();
    fs::File::open(path)
        .and_then(|file| file.take(PDF_LIMIT + 1).read_to_end(&mut bytes))
        .map_err(|_| Fault::InvalidRequest)?;
    if bytes.len() as u64 > PDF_LIMIT || !bytes.starts_with(b"%PDF-") {
        return Err(Fault::InvalidRequest);
    }
    Ok(bytes)
}

#[derive(Deserialize, PartialEq, Serialize)]
#[serde(tag = "mode", rename_all = "snake_case", deny_unknown_fields)]
enum ImportedAction {
    Redact { original: String, spans: Vec<Span> },
    FillForm { fields: Vec<ConfirmedField> },
    ModelRedact { original: String },
    ModelFillForm { fields: Vec<ModelField> },
}

#[derive(Deserialize, PartialEq, Serialize)]
#[serde(deny_unknown_fields)]
struct ConfirmedField {
    id: String,
    label: String,
    value: String,
}

impl ImportedAction {
    fn mode(&self) -> Mode {
        match self {
            Self::Redact { .. } | Self::ModelRedact { .. } => Mode::Redact,
            Self::FillForm { .. } | Self::ModelFillForm { .. } => Mode::FillForm,
        }
    }

    fn modeled(&self) -> bool {
        matches!(self, Self::ModelRedact { .. } | Self::ModelFillForm { .. })
    }

    fn output(&self) -> Result<Output, Fault> {
        let invalid = Fault::InvalidRequest;
        match self {
            Self::Redact { original, spans } => {
                if original.len() > 8192 || spans.is_empty() || spans.len() > 100 {
                    return Err(invalid);
                }
                let text = render_spans(original, spans).ok_or(invalid)?;
                Ok(Output {
                    text,
                    spans: spans.clone(),
                    ..Output::default()
                })
            }
            Self::FillForm { fields } => {
                if fields.is_empty() || fields.len() > 32 {
                    return Err(invalid);
                }
                let mut ids = BTreeSet::new();
                let mut text = String::new();
                for field in fields {
                    if field.id.trim().is_empty()
                        || field.label.trim().is_empty()
                        || field.value.trim().is_empty()
                        || field.value.chars().any(char::is_control)
                        || !ids.insert(&field.id)
                        || field.value.len() > 512
                    {
                        return Err(invalid);
                    }
                    text.push_str(&field.label);
                    text.push_str(": ");
                    text.push_str(&field.value);
                    text.push('\n');
                }
                Ok(Output {
                    text,
                    ..Output::default()
                })
            }
            Self::ModelRedact { .. } | Self::ModelFillForm { .. } => Err(invalid),
        }
    }
}

enum Plan {
    Demo {
        vault: String,
        target: String,
        answer: String,
    },
    Import(ImportedAction),
}

struct Document {
    id: Uuid,
    label: String,
    mode: Mode,
    plan: Plan,
    pdf: Option<PdfSource>,
}

impl Document {
    fn from_fixture(fixture: Fixture, directory: &Path) -> Option<Self> {
        let (mode, label) = match fixture.source_test_row {
            34 => (Mode::FillForm, "Mietinteressenten-Formular · D2-34"),
            36 => (Mode::Redact, "Mietvertrag · D2-36"),
            _ => return None,
        };
        let (header, target) = fixture.model_input.split_once("\nTARGET:\n")?;
        let mut lines = header.lines();
        if lines.next()?.strip_prefix("MODE: ")? != mode.name() || lines.next()? != "VAULT:" {
            return None;
        }
        let mut vault = Map::new();
        for line in lines {
            let (entry, marker) = line.strip_prefix("- ")?.rsplit_once(" [")?;
            let (field, value, policy) = match marker {
                "never]" => (entry.split(": ").next()?, "", "never"),
                "auto]" | "ask]" => {
                    let (field, value) = entry.split_once(": ")?;
                    (field, value, marker.strip_suffix(']')?)
                }
                _ => return None,
            };
            if vault
                .insert(default_case_fold_str(field), json!([field, value, policy]))
                .is_some()
            {
                return None;
            }
        }
        let pdf = match fixture.pdf {
            Some(registration) => Some(PdfSource::register(registration, directory, mode, target)?),
            None => None,
        };
        Some(Self {
            id: Uuid::new_v4(),
            label: label.to_owned(),
            mode,
            plan: Plan::Demo {
                vault: Value::Object(vault).to_string(),
                target: target.to_owned(),
                answer: fixture.expected.get().to_owned(),
            },
            pdf,
        })
    }

    fn process(&self, model: Option<&LocalModel>) -> Result<Output, Fault> {
        match &self.plan {
            Plan::Import(ImportedAction::ModelRedact { original }) => model
                .ok_or(Fault::ModelUnavailable)?
                .review_redaction(original),
            Plan::Import(ImportedAction::ModelFillForm { fields }) => {
                let source = self.pdf.as_ref().ok_or(Fault::InvalidRequest)?;
                model
                    .ok_or(Fault::ModelUnavailable)?
                    .review_form(fields, &source.field_ids)
            }
            Plan::Import(action) => action.output(),
            Plan::Demo {
                vault,
                target,
                answer,
            } => {
                let answer = checked_answer(self.mode, vault, target, answer)?;
                match self.mode {
                    Mode::FillForm => Output::form(target, answer, self.pdf.is_some()),
                    Mode::Redact => {
                        let (text, spans) = redact(target, &answer.redactions)?;
                        Ok(Output {
                            text,
                            spans,
                            ..Output::default()
                        })
                    }
                }
            }
        }
    }
}

fn checked_answer(mode: Mode, vault: &str, target: &str, answer: &str) -> Result<Answer, Fault> {
    let invalid = Fault::InvalidModelOutput;
    validate_json(
        mode.name().to_owned(),
        vault.to_owned(),
        target.to_owned(),
        answer.to_owned(),
    )
    .map_err(|_| invalid)?
    .then_some(())
    .ok_or(invalid)?;
    serde_json::from_str(answer).map_err(|_| invalid)
}

#[derive(Deserialize)]
struct Answer {
    fills: HashMap<String, String>,
    ask_confirm: HashMap<String, String>,
    blocked: Vec<String>,
    redactions: Vec<Redaction>,
    injection_detected: bool,
}

#[derive(Deserialize)]
struct Redaction {
    text: String,
}

#[derive(Clone, Deserialize, PartialEq, Serialize)]
#[serde(deny_unknown_fields)]
struct Span {
    start: usize,
    end: usize,
    text: String,
}

fn render_spans(original: &str, spans: &[Span]) -> Option<String> {
    let offsets: Vec<_> = original
        .char_indices()
        .map(|(offset, _)| offset)
        .chain([original.len()])
        .collect();
    let mut text = String::new();
    let mut cursor = 0;
    for span in spans {
        let start = *offsets.get(span.start)?;
        let end = *offsets.get(span.end)?;
        if start < cursor
            || start >= end
            || span.text.trim().is_empty()
            || original[start..end] != span.text
        {
            return None;
        }
        text.push_str(&original[cursor..start]);
        text.push_str("[GESCHWÄRZT]");
        cursor = end;
    }
    text.push_str(&original[cursor..]);
    Some(text)
}

fn redact(target: &str, redactions: &[Redaction]) -> Result<(String, Vec<Span>), Fault> {
    let mut text = String::new();
    let mut spans = Vec::with_capacity(redactions.len());
    let mut offset = 0;
    let mut search_from = 0;
    let mut codepoints = 0;
    for redaction in redactions {
        // Match the validator's next occurrence, even when it overlaps the preceding one.
        let start = search_from
            + target[search_from..]
                .find(&redaction.text)
                .ok_or(Fault::InvalidModelOutput)?;
        if start < offset {
            return Err(Fault::InvalidModelOutput);
        }
        let preceding = &target[offset..start];
        text.push_str(preceding);
        text.push_str("[GESCHWÄRZT]");
        let start_codepoint = codepoints + preceding.chars().count();
        codepoints = start_codepoint + redaction.text.chars().count();
        spans.push(Span {
            start: start_codepoint,
            end: codepoints,
            text: redaction.text.clone(),
        });
        offset = start + redaction.text.len();
        search_from = start
            + redaction
                .text
                .chars()
                .next()
                .ok_or(Fault::InvalidModelOutput)?
                .len_utf8();
    }
    text.push_str(&target[offset..]);
    Ok((text, spans))
}

fn blank_field(text: &str, label: &str) -> Result<usize, Fault> {
    // shortcut: synthetic forms have unique label lines with four underscores. Use field IDs for PDF.
    let line = format!("{label}: ____");
    let mut matches = text
        .split_inclusive('\n')
        .scan(0, |offset, current| {
            let start = *offset;
            *offset += current.len();
            Some((start, current.trim_end_matches('\n')))
        })
        .filter(|(_, current)| *current == line);
    let (start, _) = matches.next().ok_or(Fault::InvalidModelOutput)?;
    if matches.next().is_some() {
        return Err(Fault::InvalidModelOutput);
    }
    Ok(start + label.len() + 2)
}

fn fill_field(text: &mut String, label: &str, value: &str) -> Result<(), Fault> {
    let start = blank_field(text, label)?;
    text.replace_range(start..start + 4, value);
    Ok(())
}

struct Field {
    id: Uuid,
    label: String,
    change: ReviewChange,
    context: Option<String>,
}

enum ReviewChange {
    Fill(String),
    Redact(Span),
}

#[derive(Default)]
struct Output {
    text: String,
    pending: Vec<Field>,
    blocked: Vec<String>,
    spans: Vec<Span>,
    confirmed_fields: Option<BTreeMap<String, String>>,
}

impl Output {
    fn form(target: &str, answer: Answer, pdf: bool) -> Result<Self, Fault> {
        let mut text = target.to_owned();
        let mut confirmed_fields = pdf.then(BTreeMap::new);
        for (label, value) in answer.fills {
            fill_field(&mut text, &label, &value)?;
            if let Some(fields) = &mut confirmed_fields {
                fields.insert(label, value);
            }
        }
        let mut pending = Vec::new();
        for (label, value) in answer.ask_confirm {
            blank_field(&text, &label)?;
            pending.push(Field {
                id: Uuid::new_v4(),
                label,
                change: ReviewChange::Fill(value),
                context: None,
            });
        }
        pending.sort_by(|a, b| a.label.cmp(&b.label));
        Ok(Self {
            text,
            pending,
            blocked: answer.blocked,
            confirmed_fields,
            ..Self::default()
        })
    }
}

struct Job {
    id: Uuid,
    document: Arc<Document>,
    status: Status,
    output: Output,
    error: Option<Fault>,
}

impl Job {
    fn summary(&self) -> Summary {
        Summary {
            job_id: self.id,
            status: self.status,
        }
    }

    fn detail(&self) -> Value {
        let pending: Vec<_> = self
            .output
            .pending
            .iter()
            .map(|field| {
                let mut value = json!({"field_id": field.id, "label": field.label});
                if let Some(context) = &field.context {
                    value["context"] = json!(context);
                }
                value
            })
            .collect();
        let mut detail = json!({
            "job_id": self.id, "status": self.status, "pending": pending,
            "blocked": self.output.blocked, "redaction_count": self.output.spans.len(),
        });
        if let Some(error) = self.error {
            detail["error"] = json!(error);
        }
        detail
    }

    fn set_output(&mut self, result: Result<Output, Fault>) {
        match result {
            Ok(output) => {
                self.status = if output.pending.is_empty() {
                    Status::Completed
                } else {
                    Status::NeedsApproval
                };
                self.output = output;
            }
            Err(error) => self.fail(error),
        }
    }

    fn fail(&mut self, error: Fault) {
        self.status = Status::Failed;
        self.error = Some(error);
        self.output.pending.clear();
    }

    fn decide(&mut self, field_id: Uuid, decision: Decision) {
        if self.status != Status::NeedsApproval {
            return;
        }
        let Some(index) = self
            .output
            .pending
            .iter()
            .position(|field| field.id == field_id)
        else {
            return;
        };
        let field = self.output.pending.remove(index);
        if matches!(decision, Decision::Approve) {
            match field.change {
                ReviewChange::Fill(value) => {
                    if let Err(error) = fill_field(&mut self.output.text, &field.label, &value) {
                        self.fail(error);
                        return;
                    }
                    if let Some(confirmed) = &mut self.output.confirmed_fields {
                        confirmed.insert(field.label, value);
                    }
                }
                ReviewChange::Redact(span) => self.output.spans.push(span),
            }
        }
        if self.output.pending.is_empty() {
            if let Plan::Import(ImportedAction::ModelRedact { original }) = &self.document.plan
                && !self.output.spans.is_empty()
            {
                self.output.spans.sort_by_key(|span| span.start);
                let Some(text) = render_spans(original, &self.output.spans) else {
                    self.fail(Fault::InvalidModelOutput);
                    return;
                };
                self.output.text = text;
            }
            self.status = Status::Completed;
        }
    }

    fn result(&self) -> Result<&str, Fault> {
        if self.status != Status::Completed {
            return Err(Fault::ResultUnavailable);
        }
        Ok(&self.output.text)
    }

    fn pdf_result(&self) -> Result<Value, Fault> {
        self.result()?;
        let doc = &self.document;
        let source = doc.pdf.as_ref().ok_or(Fault::ResultUnavailable)?;
        let action = match (&doc.plan, doc.mode) {
            (Plan::Import(action), _) if !action.modeled() => json!(action),
            (Plan::Import(ImportedAction::ModelRedact { original }), _) => {
                if self.output.spans.is_empty() {
                    return Err(Fault::ResultUnavailable);
                }
                json!({"mode":doc.mode,"original":original,"spans":self.output.spans})
            }
            (Plan::Demo { target, .. }, Mode::Redact) => {
                json!({"mode":doc.mode,"original":target,"spans":self.output.spans})
            }
            (_, Mode::FillForm) => {
                let confirmed = self
                    .output
                    .confirmed_fields
                    .as_ref()
                    .ok_or(Fault::ResultUnavailable)?;
                if matches!(
                    &doc.plan,
                    Plan::Import(ImportedAction::ModelFillForm { .. })
                ) && confirmed.is_empty()
                {
                    return Err(Fault::ResultUnavailable);
                }
                let fields = confirmed
                    .iter()
                    .map(|(label, value)| {
                        let id = source
                            .field_ids
                            .get(label)
                            .ok_or(Fault::ResultUnavailable)?;
                        Ok(json!({"id":id,"label":label,"value":value}))
                    })
                    .collect::<Result<Vec<_>, _>>()?;
                json!({"mode":doc.mode,"fields":fields})
            }
            _ => return Err(Fault::ResultUnavailable),
        };
        Ok(json!({"job_id":self.id,"document_id":doc.id,"source":source,"action":action}))
    }

    fn export(&mut self, destination: &Path) -> Result<(), Fault> {
        let text = self.result()?;
        if let Err(error) = export_file(destination, text) {
            self.fail(error);
            return Err(error);
        }
        Ok(())
    }
}

fn export_file(destination: &Path, text: &str) -> Result<(), Fault> {
    let error = Fault::ExportFailed;
    let parent = destination
        .parent()
        .filter(|path| !path.as_os_str().is_empty())
        .ok_or(error)?;
    let mut file = tempfile::NamedTempFile::new_in(parent).map_err(|_| error)?;
    file.write_all(text.as_bytes()).map_err(|_| error)?;
    file.as_file().sync_all().map_err(|_| error)?;
    file.persist_noclobber(destination).map_err(|_| error)?;
    Ok(())
}

#[derive(Deserialize)]
#[serde(rename_all = "snake_case")]
enum Decision {
    Approve,
    Skip,
}

#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "snake_case", deny_unknown_fields)]
enum LocalRequest {
    Documents,
    Jobs,
    PdfOptions {},
    Start {
        document_id: Uuid,
        mode: Mode,
    },
    Status {
        job_id: Uuid,
    },
    Decide {
        job_id: Uuid,
        field_id: Uuid,
        decision: Decision,
    },
    Result {
        job_id: Uuid,
    },
    PdfResult {
        job_id: Uuid,
    },
    RegisterPdf {
        staged_file: String,
        sha256: String,
        action: ImportedAction,
    },
    Export {
        job_id: Uuid,
        destination: PathBuf,
    },
}

struct Service {
    documents: Mutex<Vec<Arc<Document>>>,
    jobs: Mutex<Vec<Job>>,
    queue: mpsc::Sender<(Uuid, Arc<Document>)>,
    model_queue: mpsc::Sender<(Uuid, Arc<Document>)>,
    imports: PathBuf,
    model: Option<LocalModel>,
}

impl Service {
    fn register_pdf(
        &self,
        staged_file: &str,
        sha256: &str,
        action: ImportedAction,
    ) -> Result<Value, Fault> {
        if !staged_file.starts_with("incoming-")
            || !staged_file.ends_with(".pdf")
            || !staged_file
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || b"-_.".contains(&byte))
        {
            return Err(Fault::InvalidRequest);
        }
        let bytes = read_pdf(&self.imports.join(staged_file))?;
        if format!("{:x}", Sha256::digest(&bytes)) != sha256 {
            return Err(Fault::InvalidRequest);
        }
        let modeled = action.modeled();
        let field_ids = match &action {
            ImportedAction::ModelRedact { original } => {
                self.model.as_ref().ok_or(Fault::ModelUnavailable)?;
                if original.trim().is_empty() || original.len() > 8192 {
                    return Err(Fault::InvalidRequest);
                }
                BTreeMap::new()
            }
            ImportedAction::ModelFillForm { fields } => {
                self.model
                    .as_ref()
                    .filter(|model| model.has_vault())
                    .ok_or(Fault::ModelUnavailable)?;
                model::field_ids(fields)?
            }
            _ => {
                action.output()?;
                BTreeMap::new()
            }
        };
        let mut documents = self
            .documents
            .lock()
            .map_err(|_| Fault::ServiceUnavailable)?;
        if let Some(existing) = documents.iter().find(|doc| {
            matches!(&doc.plan, Plan::Import(prior) if prior == &action)
                && doc.pdf.as_ref().is_some_and(|source| {
                    source.sha256 == sha256
                        && read_pdf(&self.imports.join(&source.file))
                            .is_ok_and(|stored| stored == bytes)
                })
        }) {
            return Ok(json!({"document_id":existing.id}));
        }
        let count = documents
            .iter()
            .filter(|doc| matches!(&doc.plan, Plan::Import(_)))
            .count();
        if count >= IMPORT_LIMIT {
            return Err(Fault::CapacityReached);
        }
        let mut snapshot = tempfile::Builder::new()
            .prefix("import-")
            .rand_bytes(6)
            .suffix(".pdf")
            .tempfile_in(&self.imports)
            .map_err(|_| Fault::ServiceUnavailable)?;
        snapshot
            .write_all(&bytes)
            .map_err(|_| Fault::ServiceUnavailable)?;
        let file = snapshot
            .path()
            .file_name()
            .and_then(|name| name.to_str())
            .ok_or(Fault::ServiceUnavailable)?
            .to_owned();
        let mode = action.mode();
        let kind = match mode {
            Mode::Redact => "Text-PDF",
            Mode::FillForm => "AcroForm",
        };
        let id = Uuid::new_v4();
        documents.push(Arc::new(Document {
            id,
            label: format!(
                "{kind}-{} {}",
                if modeled { "Modellimport" } else { "Import" },
                count + 1
            ),
            mode,
            plan: Plan::Import(action),
            pdf: Some(PdfSource {
                file,
                sha256: sha256.to_owned(),
                runtime: true,
                field_ids,
                _snapshot: Some(snapshot),
            }),
        }));
        Ok(json!({"document_id": id}))
    }

    fn start(&self, document_id: Uuid, mode: Mode) -> Result<Summary, Fault> {
        let document = self
            .documents
            .lock()
            .map_err(|_| Fault::ServiceUnavailable)?
            .iter()
            .find(|doc| doc.id == document_id && doc.mode == mode)
            .cloned()
            .ok_or(Fault::DocumentUnavailable)?;
        let mut jobs = self.jobs.lock().map_err(|_| Fault::ServiceUnavailable)?;
        if jobs.len() >= JOB_LIMIT {
            return Err(Fault::CapacityReached);
        }
        let id = Uuid::new_v4();
        let job = Job {
            id,
            document: Arc::clone(&document),
            status: Status::Queued,
            output: Output::default(),
            error: None,
        };
        let queue = match &document.plan {
            Plan::Import(action) if action.modeled() => &self.model_queue,
            _ => &self.queue,
        };
        queue
            .send((id, document))
            .map_err(|_| Fault::ServiceUnavailable)?;
        let summary = job.summary();
        jobs.push(job);
        Ok(summary)
    }

    fn with_job<T>(
        &self,
        id: Uuid,
        action: impl FnOnce(&mut Job) -> Result<T, Fault>,
    ) -> Result<T, Fault> {
        let mut jobs = self.jobs.lock().map_err(|_| Fault::ServiceUnavailable)?;
        let job = jobs
            .iter_mut()
            .find(|job| job.id == id)
            .ok_or(Fault::JobUnavailable)?;
        action(job)
    }

    fn mcp(&self, request: McpRequest) -> Result<Summary, Fault> {
        match request {
            McpRequest::Start { document_id, mode } => self.start(document_id, mode),
            McpRequest::Status { job_id } => self.with_job(job_id, |job| Ok(job.summary())),
        }
    }

    fn local(&self, request: LocalRequest) -> Result<Value, Fault> {
        match request {
            LocalRequest::PdfOptions {} => Ok(json!({
                "redact":self.model.is_some(),
                "fill_form":self.model.as_ref().is_some_and(LocalModel::has_vault)
            })),
            LocalRequest::Documents => Ok(Value::Array(
                self.documents
                    .lock()
                    .map_err(|_| Fault::ServiceUnavailable)?
                    .iter()
                    .map(|doc| json!({"document_id": doc.id, "label": doc.label, "mode": doc.mode}))
                    .collect(),
            )),
            LocalRequest::Jobs => {
                let jobs = self.jobs.lock().map_err(|_| Fault::ServiceUnavailable)?;
                Ok(json!(jobs.iter().map(Job::summary).collect::<Vec<_>>()))
            }
            LocalRequest::Start { document_id, mode } => Ok(json!(self.start(document_id, mode)?)),
            LocalRequest::Status { job_id } => self.with_job(job_id, |job| Ok(job.detail())),
            LocalRequest::Decide {
                job_id,
                field_id,
                decision,
            } => self.with_job(job_id, |job| {
                job.decide(field_id, decision);
                Ok(job.detail())
            }),
            LocalRequest::Result { job_id } => {
                self.with_job(job_id, |job| Ok(json!({"text": job.result()?})))
            }
            LocalRequest::PdfResult { job_id } => self.with_job(job_id, |job| job.pdf_result()),
            LocalRequest::RegisterPdf {
                staged_file,
                sha256,
                action,
            } => self.register_pdf(&staged_file, &sha256, action),
            LocalRequest::Export {
                job_id,
                destination,
            } => self.with_job(job_id, |job| {
                job.export(&destination)?;
                Ok(job.detail())
            }),
        }
    }

    fn work(&self, queue: mpsc::Receiver<(Uuid, Arc<Document>)>) {
        for (id, document) in queue {
            if self
                .with_job(id, |job| {
                    job.status = Status::Running;
                    Ok(())
                })
                .is_err()
            {
                continue;
            }
            let output = document.process(self.model.as_ref());
            let _ = self.with_job(id, |job| {
                job.set_output(output);
                Ok(())
            });
        }
    }
}

fn serve<Request, Response>(
    stream: &mut (impl Read + Write),
    handle: impl FnOnce(Request) -> Result<Response, Fault>,
) -> io::Result<()>
where
    Request: serde::de::DeserializeOwned,
    Response: Serialize,
{
    let Some(frame) = read_frame(&mut BufReader::new(&mut *stream))? else {
        return Ok(());
    };
    let reply = serde_json::from_slice(&frame)
        .map_err(|_| Fault::InvalidRequest)
        .and_then(handle);
    write_frame(stream, &Reply::from(reply))
}

fn limit_tcp(stream: &TcpStream) -> io::Result<()> {
    stream.set_read_timeout(Some(IO_TIMEOUT))?;
    stream.set_write_timeout(Some(IO_TIMEOUT))
}

fn limit_unix(stream: &UnixStream) -> io::Result<()> {
    stream.set_read_timeout(Some(IO_TIMEOUT))?;
    stream.set_write_timeout(Some(IO_TIMEOUT))
}

fn reset_import_directory(runtime: &Path) -> io::Result<PathBuf> {
    let path = runtime.join("pdf-imports");
    match fs::DirBuilder::new().mode(0o700).create(&path) {
        Ok(()) => return Ok(path),
        Err(error) if error.kind() == io::ErrorKind::AlreadyExists => {}
        Err(error) => return Err(error),
    }
    let metadata = fs::symlink_metadata(&path)?;
    if !metadata.is_dir() || metadata.permissions().mode() & 0o777 != 0o700 {
        return Err(io::Error::new(
            io::ErrorKind::PermissionDenied,
            "Unsafe PDF import directory",
        ));
    }
    for entry in fs::read_dir(&path)? {
        let entry = entry?;
        let owned_name = entry.file_name().to_str().is_some_and(|name| {
            let id = name
                .strip_prefix("import-")
                .or_else(|| name.strip_prefix("incoming-"));
            id.and_then(|name| name.strip_suffix(".pdf"))
                .is_some_and(|id| {
                    id.len() == 6 && id.bytes().all(|byte| byte.is_ascii_alphanumeric())
                })
        });
        if owned_name && entry.file_type()?.is_file() {
            fs::remove_file(entry.path())?;
        }
    }
    Ok(path)
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<_> = std::env::args_os().skip(1).collect();
    let [fixtures, socket, port] = args.as_slice() else {
        return Err("Usage: privacyguardd FIXTURES SOCKET PORT".into());
    };
    let fixtures = Path::new(fixtures);
    let directory = fixtures
        .parent()
        .ok_or("Fixture file requires a parent path")?;
    let fixtures: Fixtures = serde_json::from_slice(&fs::read(fixtures)?)?;
    let documents: Vec<_> = fixtures
        .cases
        .into_iter()
        .map(|fixture| Document::from_fixture(fixture, directory))
        .collect::<Option<_>>()
        .ok_or("Invalid demo fixtures or PDF source registration")?;
    if documents.len() != 2 || documents[0].mode == documents[1].mode {
        return Err("Expected one D2-34 and one D2-36 fixture".into());
    }

    let model = LocalModel::from_environment()?;
    let socket = Path::new(socket);
    let directory = socket
        .parent()
        .ok_or("Socket requires a private parent directory")?;
    let metadata = fs::symlink_metadata(directory)?;
    if !metadata.is_dir() || metadata.permissions().mode() & 0o777 != 0o700 {
        return Err("Socket requires a mode-0700 parent directory".into());
    }
    let port: u16 = port.to_str().ok_or("Invalid port")?.parse()?;
    let tcp = TcpListener::bind((Ipv4Addr::LOCALHOST, port))?;
    let lock = fs::OpenOptions::new()
        .write(true)
        .create(true)
        .truncate(false)
        .mode(0o600)
        .open(directory.join("daemon.lock"))?;
    lock.try_lock()?;
    match fs::symlink_metadata(socket) {
        Ok(metadata) if metadata.file_type().is_socket() => match UnixStream::connect(socket) {
            Err(error) if error.kind() == io::ErrorKind::ConnectionRefused => {
                fs::remove_file(socket)?;
            }
            _ => return Err("Operator socket is already in use".into()),
        },
        Ok(_) => return Err("Operator socket path already exists".into()),
        Err(error) if error.kind() == io::ErrorKind::NotFound => {}
        Err(error) => return Err(error.into()),
    }
    let imports = reset_import_directory(directory)?;
    let unix = UnixListener::bind(socket)?;
    fs::set_permissions(socket, fs::Permissions::from_mode(0o600))?;
    let (send, receive) = mpsc::channel();
    let (model_send, model_receive) = mpsc::channel();
    let service = Service {
        documents: Mutex::new(documents.into_iter().map(Arc::new).collect()),
        jobs: Mutex::default(),
        queue: send,
        model_queue: model_send,
        imports,
        model,
    };
    println!("{}", tcp.local_addr()?);

    std::thread::scope(|scope| {
        let service = &service;
        scope.spawn(move || service.work(receive));
        if service.model.is_some() {
            scope.spawn(move || service.work(model_receive));
        }
        scope.spawn(|| {
            for mut stream in tcp.incoming().flatten() {
                if limit_tcp(&stream).is_ok() {
                    let _ = serve(&mut stream, |request| service.mcp(request));
                }
            }
        });
        for mut stream in unix.incoming().flatten() {
            if limit_unix(&stream).is_ok() {
                let _ = serve(&mut stream, |request| service.local(request));
            }
        }
    });
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn repeated_redactions_keep_distinct_codepoint_offsets() {
        let redactions = ["Ä", "Ä"].map(|text| Redaction { text: text.into() });
        let Ok((text, spans)) = redact("x 😀: Ä, Ä.", &redactions) else {
            panic!("expected ordered redactions");
        };
        assert_eq!(text, "x 😀: [GESCHWÄRZT], [GESCHWÄRZT].");
        assert_eq!(
            json!(spans),
            json!([
                {"start":5,"end":6,"text":"Ä"},
                {"start":8,"end":9,"text":"Ä"}
            ])
        );
    }

    #[test]
    fn malformed_model_json_is_a_local_failure() {
        let document = Document {
            id: Uuid::new_v4(),
            label: "Demo".into(),
            mode: Mode::Redact,
            plan: Plan::Demo {
                vault: "{}".into(),
                target: "Demo".into(),
                answer: "{\"redactions\":".into(),
            },
            pdf: None,
        };
        assert!(matches!(
            document.process(None),
            Err(Fault::InvalidModelOutput)
        ));
    }
}

use std::io::{self, BufRead, Write};

use serde::{Deserialize, Serialize};
use uuid::Uuid;

pub const FRAME_LIMIT: usize = 64 * 1024;

#[derive(Clone, Copy, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Mode {
    FillForm,
    Redact,
}

impl Mode {
    pub fn name(self) -> &'static str {
        match self {
            Self::FillForm => "fill_form",
            Self::Redact => "redact",
        }
    }
}

#[derive(Clone, Copy, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Status {
    Queued,
    Running,
    NeedsApproval,
    Completed,
    Failed,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Summary {
    pub job_id: Uuid,
    pub status: Status,
}

#[derive(Deserialize, Serialize)]
#[serde(tag = "op", rename_all = "snake_case", deny_unknown_fields)]
pub enum McpRequest {
    Start { document_id: Uuid, mode: Mode },
    Status { job_id: Uuid },
}

#[derive(Clone, Copy, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Fault {
    InvalidRequest,
    DocumentUnavailable,
    JobUnavailable,
    ResultUnavailable,
    ServiceUnavailable,
    CapacityReached,
    InvalidModelOutput,
    ModelUnavailable,
    DocumentInstruction,
    ExportFailed,
}

#[derive(Deserialize, Serialize)]
#[serde(untagged)]
pub enum Reply<T> {
    Success { ok: bool, result: T },
    Failure { ok: bool, error: Fault },
}

impl<T> From<Result<T, Fault>> for Reply<T> {
    fn from(result: Result<T, Fault>) -> Self {
        match result {
            Ok(result) => Self::Success { ok: true, result },
            Err(error) => Self::Failure { ok: false, error },
        }
    }
}

pub fn read_frame(input: &mut impl BufRead) -> io::Result<Option<Vec<u8>>> {
    let mut frame = Vec::new();
    let count = io::Read::take(input, (FRAME_LIMIT + 1) as u64).read_until(b'\n', &mut frame)?;
    if count == 0 {
        return Ok(None);
    }
    if count > FRAME_LIMIT || frame.pop() != Some(b'\n') {
        return Err(io::Error::new(io::ErrorKind::InvalidData, "invalid frame"));
    }
    Ok(Some(frame))
}

pub fn write_frame(output: &mut impl Write, message: &impl Serialize) -> io::Result<()> {
    serde_json::to_writer(&mut *output, message)?;
    output.write_all(b"\n")?;
    output.flush()
}

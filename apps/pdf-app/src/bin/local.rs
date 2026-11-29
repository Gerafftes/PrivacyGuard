use std::collections::BTreeMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::Ipv4Addr;
use std::os::unix::fs::OpenOptionsExt;
use std::os::unix::net::UnixStream;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

use axum::body::Body;
use axum::extract::{DefaultBodyLimit, Request, State, rejection::JsonRejection};
use axum::http::{HeaderMap, HeaderValue, StatusCode, header};
use axum::middleware::{self, Next};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use privacyguard_pdf_app::{Mode, Preview, Span, pdf};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use subtle::ConstantTimeEq;
use tokio::net::TcpListener;
use uuid::Uuid;

#[path = "local/import.rs"]
mod import;

const LEGACY_CSP: &str = "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; connect-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'";
const WORKSPACE_CSP: &str = "default-src 'none'; script-src 'self'; worker-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'";
const PDF_LIMIT: u64 = 4 * 1024 * 1024;

struct Gateway {
    authority: String,
    origin: String,
    bootstrap: String,
    session: String,
    assets: PathBuf,
    legacy_assets: bool,
    sources: PathBuf,
    imports: PathBuf,
    socket: PathBuf,
}

#[derive(Deserialize, Serialize)]
#[serde(tag = "op", rename_all = "snake_case", deny_unknown_fields)]
enum Operation {
    Documents {},
    Jobs {},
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
    #[serde(skip_deserializing)]
    PdfOptions {},
    #[serde(skip_deserializing)]
    PdfResult {
        job_id: Uuid,
    },
    #[serde(skip_deserializing)]
    RegisterPdf {
        staged_file: String,
        sha256: String,
        action: import::Registration,
    },
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
enum Decision {
    Approve,
    Skip,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct PdfRequest {
    job_id: Uuid,
}

type Failure = (StatusCode, &'static str);
type Result<T> = std::result::Result<T, Failure>;
type BodyJson<T> = std::result::Result<Json<T>, JsonRejection>;
const INVALID: Failure = (StatusCode::BAD_REQUEST, "invalid_request");
const UNAUTHORIZED: Failure = (StatusCode::UNAUTHORIZED, "unauthorized");
const UNAVAILABLE: Failure = (StatusCode::SERVICE_UNAVAILABLE, "service_unavailable");
const PDF_FAIL: Failure = (StatusCode::CONFLICT, "pdf_verification_failed");

fn failure((status, error): Failure) -> Response {
    (status, Json(json!({"ok": false, "error": error}))).into_response()
}

fn exact_header(headers: &HeaderMap, name: header::HeaderName, expected: &str) -> bool {
    let mut values = headers.get_all(name).iter();
    values
        .next()
        .is_some_and(|v| v.as_bytes() == expected.as_bytes())
        && values.next().is_none()
}

async fn boundary(State(state): State<Arc<Gateway>>, req: Request, next: Next) -> Response {
    let headers = req.headers();
    let post = req.method() == axum::http::Method::POST;
    let path = req.uri().path();
    let authenticated_route =
        post && (matches!(path, "/api" | "/pdf" | "/import") || path.starts_with("/inspect/"));
    let mut response = if !exact_header(headers, header::HOST, &state.authority) {
        failure((StatusCode::FORBIDDEN, "invalid_host"))
    } else if post
        && (!exact_header(headers, header::ORIGIN, &state.origin)
            || (headers.contains_key("sec-fetch-site")
                && !exact_header(
                    headers,
                    header::HeaderName::from_static("sec-fetch-site"),
                    "same-origin",
                )))
    {
        failure((StatusCode::FORBIDDEN, "invalid_origin"))
    } else if authenticated_route && !allowed(headers, &state.session) {
        failure(UNAUTHORIZED)
    } else {
        next.run(req).await
    };
    let csp = if state.legacy_assets {
        LEGACY_CSP
    } else {
        WORKSPACE_CSP
    };
    for (key, value) in [
        (header::CACHE_CONTROL, "no-store"),
        (header::CONTENT_SECURITY_POLICY, csp),
        (header::REFERRER_POLICY, "no-referrer"),
        (header::X_CONTENT_TYPE_OPTIONS, "nosniff"),
        (
            header::HeaderName::from_static("cross-origin-resource-policy"),
            "same-origin",
        ),
    ] {
        response
            .headers_mut()
            .insert(key, HeaderValue::from_static(value));
    }
    response
}

fn allowed(headers: &HeaderMap, session: &str) -> bool {
    let mut values = headers.get_all(header::AUTHORIZATION).iter();
    let bearer = values
        .next()
        .and_then(|v| v.as_bytes().strip_prefix(b"Bearer "));
    values.next().is_none() && bearer.is_some_and(|v| bool::from(v.ct_eq(session.as_bytes())))
}

async fn login(
    State(state): State<Arc<Gateway>>,
    body: BodyJson<BTreeMap<String, String>>,
) -> Response {
    let Ok(Json(auth)) = body else {
        return failure(INVALID);
    };
    let valid = auth.len() == 1
        && auth
            .get("token")
            .is_some_and(|token| bool::from(state.bootstrap.as_bytes().ct_eq(token.as_bytes())));
    if !valid {
        return failure(UNAUTHORIZED);
    }
    Json(json!({"ok":true,"result":{"token":state.session}})).into_response()
}

fn socket_rpc(path: &Path, request: &Operation) -> Result<Value> {
    let mut stream = UnixStream::connect(path).map_err(|_| UNAVAILABLE)?;
    let timeout = Some(Duration::from_secs(3));
    stream.set_read_timeout(timeout).map_err(|_| UNAVAILABLE)?;
    stream.set_write_timeout(timeout).map_err(|_| UNAVAILABLE)?;
    serde_json::to_writer(&mut stream, request).map_err(|_| UNAVAILABLE)?;
    stream.write_all(b"\n").map_err(|_| UNAVAILABLE)?;
    let mut line = Vec::new();
    BufReader::new(stream)
        .take(65_537)
        .read_until(b'\n', &mut line)
        .map_err(|_| UNAVAILABLE)?;
    if line.len() > 65_536 || !line.ends_with(b"\n") {
        return Err(UNAVAILABLE);
    }
    let answer: Value = serde_json::from_slice(&line).map_err(|_| UNAVAILABLE)?;
    match answer["ok"].as_bool() {
        Some(true) if answer.get("result").is_some() => Ok(answer),
        Some(false)
            if matches!(
                answer["error"].as_str(),
                Some(
                    "invalid_request"
                        | "document_unavailable"
                        | "job_unavailable"
                        | "result_unavailable"
                        | "service_unavailable"
                        | "capacity_reached"
                        | "invalid_model_output"
                        | "model_unavailable"
                        | "document_instruction"
                        | "export_failed"
                )
            ) =>
        {
            Ok(answer)
        }
        _ => Err(UNAVAILABLE),
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct PdfBinding {
    job_id: Uuid,
    document_id: Uuid,
    source: PdfSource,
    action: PdfAction,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct PdfSource {
    file: String,
    sha256: String,
    #[serde(default)]
    runtime: bool,
}

#[derive(Deserialize, Serialize)]
#[serde(tag = "mode", rename_all = "snake_case", deny_unknown_fields)]
enum PdfAction {
    Redact { original: String, spans: Vec<Span> },
    FillForm { fields: Vec<ConfirmedField> },
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct ConfirmedField {
    id: String,
    label: String,
    value: String,
}

fn pdf_binding(answer: &Value, job_id: Uuid) -> Result<PdfBinding> {
    if answer["ok"] != true {
        return Err(PDF_FAIL);
    }
    let binding: PdfBinding =
        serde_json::from_value(answer["result"].clone()).map_err(|_| PDF_FAIL)?;
    if binding.job_id != job_id || binding.document_id.is_nil() {
        return Err(PDF_FAIL);
    }
    Ok(binding)
}

fn source_bytes(directory: &Path, source: &PdfSource) -> Result<Vec<u8>> {
    if !source.file.ends_with(".pdf")
        || !source
            .file
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || b"-_.".contains(&byte))
    {
        return Err(PDF_FAIL);
    }
    let path = directory.join(&source.file);
    if !std::fs::symlink_metadata(&path).is_ok_and(|metadata| metadata.is_file()) {
        return Err(PDF_FAIL);
    }
    let mut bytes = Vec::new();
    std::fs::File::open(path)
        .map_err(|_| PDF_FAIL)?
        .take(PDF_LIMIT + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| PDF_FAIL)?;
    if bytes.len() as u64 > PDF_LIMIT || pdf::digest(&bytes) != source.sha256 {
        return Err(PDF_FAIL);
    }
    Ok(bytes)
}

fn source_directory<'a>(state: &'a Gateway, source: &PdfSource) -> &'a Path {
    if source.runtime {
        &state.imports
    } else {
        &state.sources
    }
}

fn verified_export(state: &Gateway, binding: &PdfBinding) -> Result<(Vec<u8>, Option<Preview>)> {
    let source = source_bytes(source_directory(state, &binding.source), &binding.source)?;
    let sha256 = &binding.source.sha256;
    match &binding.action {
        PdfAction::Redact { original, spans } => {
            let layout = pdf::inspect_text_bytes(&source).map_err(|_| PDF_FAIL)?;
            if &layout.text != original {
                return Err(PDF_FAIL);
            }
            let bytes = pdf::redact_bytes(&source, sha256, spans).map_err(|_| PDF_FAIL)?;
            let preview = Preview {
                original: original.clone(),
                spans: spans.clone(),
            };
            Ok((bytes, Some(preview)))
        }
        PdfAction::FillForm { fields } => {
            let layout = pdf::inspect_form_bytes(&source).map_err(|_| PDF_FAIL)?;
            let mut values = BTreeMap::new();
            for field in fields {
                let registered = layout.fields.get(&field.id).ok_or(PDF_FAIL)?;
                if registered.label != field.label
                    || values
                        .insert(field.id.clone(), field.value.clone())
                        .is_some()
                {
                    return Err(PDF_FAIL);
                }
            }
            let bytes = pdf::fill_form_bytes(&source, sha256, &values).map_err(|_| PDF_FAIL)?;
            Ok((bytes, None))
        }
    }
}

fn process(state: &Gateway, op: Operation) -> Result<Value> {
    let mut answer = socket_rpc(&state.socket, &op)?;
    if let Operation::Result { job_id } = op
        && answer["ok"] == true
    {
        let result = &mut answer["result"];
        let verified = socket_rpc(&state.socket, &Operation::PdfResult { job_id })
            .and_then(|reply| pdf_binding(&reply, job_id))
            .and_then(|binding| verified_export(state, &binding));
        result["pdf_verified"] = json!(verified.is_ok());
        if let Ok((_, Some(preview))) = verified {
            result["preview"] = json!(preview);
        }
    }
    Ok(answer)
}

async fn api(State(state): State<Arc<Gateway>>, body: BodyJson<Operation>) -> Response {
    let Ok(Json(op)) = body else {
        return failure(INVALID);
    };
    match tokio::task::spawn_blocking(move || process(&state, op)).await {
        Ok(Ok(reply)) => {
            let status = if reply["ok"] == true {
                StatusCode::OK
            } else {
                StatusCode::BAD_REQUEST
            };
            (status, Json(reply)).into_response()
        }
        Ok(Err(e)) => failure(e),
        Err(_) => failure(UNAVAILABLE),
    }
}

async fn export(State(state): State<Arc<Gateway>>, body: BodyJson<PdfRequest>) -> Response {
    let Ok(Json(PdfRequest { job_id })) = body else {
        return failure(INVALID);
    };
    let result = tokio::task::spawn_blocking(move || {
        let request = Operation::PdfResult { job_id };
        let answer = socket_rpc(&state.socket, &request)?;
        let binding = pdf_binding(&answer, job_id)?;
        let (bytes, _) = verified_export(&state, &binding)?;
        source_bytes(source_directory(&state, &binding.source), &binding.source)?;
        // The last I/O must recheck that the job is still completed.
        if socket_rpc(&state.socket, &request)? != answer {
            return Err(PDF_FAIL);
        }
        Ok(bytes)
    })
    .await;
    match result {
        Ok(Ok(bytes)) => (
            [
                (header::CONTENT_TYPE, "application/pdf"),
                (
                    header::CONTENT_DISPOSITION,
                    "attachment; filename=privacyguard.pdf",
                ),
            ],
            Body::from(bytes),
        )
            .into_response(),
        Ok(Err(e)) => failure(e),
        Err(_) => failure(UNAVAILABLE),
    }
}

fn asset_file(path: &str, legacy: bool) -> Option<(&str, &'static str)> {
    if path == "/" {
        return Some(("index.html", "text/html; charset=utf-8"));
    }
    if legacy {
        return match path {
            "/app.css" => Some(("app.css", "text/css; charset=utf-8")),
            "/run.js" => Some(("run.js", "text/javascript")),
            "/privacyguard_pdf_app.js" => Some(("privacyguard_pdf_app.js", "text/javascript")),
            "/privacyguard_pdf_app_bg.wasm" => {
                Some(("privacyguard_pdf_app_bg.wasm", "application/wasm"))
            }
            _ => None,
        };
    }
    if path == "/assets/privacyguard.svg" {
        return Some(("assets/privacyguard.svg", "image/svg+xml"));
    }
    let (stem, extension) = path.strip_prefix("/assets/")?.rsplit_once('.')?;
    if stem.is_empty()
        || stem.starts_with('.')
        || !stem
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.'))
    {
        return None;
    }
    let mime = match extension {
        "css" => "text/css; charset=utf-8",
        "js" | "mjs" => "text/javascript",
        _ => return None,
    };
    Some((path.strip_prefix('/')?, mime))
}

async fn assets(State(state): State<Arc<Gateway>>, uri: axum::http::Uri) -> Response {
    let Some((file, mime)) = asset_file(uri.path(), state.legacy_assets) else {
        return StatusCode::NOT_FOUND.into_response();
    };
    let path = state.assets.join(file);
    // Only serve regular files at their expected paths, never symlink targets.
    if !path.is_file() || !path.canonicalize().is_ok_and(|resolved| resolved == path) {
        return StatusCode::NOT_FOUND.into_response();
    }
    match std::fs::read(path) {
        Ok(bytes) => ([(header::CONTENT_TYPE, mime)], Body::from(bytes)).into_response(),
        Err(_) => StatusCode::NOT_FOUND.into_response(),
    }
}

#[tokio::main]
async fn main() -> std::result::Result<(), Box<dyn std::error::Error>> {
    let args: Vec<_> = std::env::args_os().skip(1).collect();
    let usage = "Usage: local SOCKET ASSETS_DIR NEW_TOKEN_FILE [PDF_DIR]";
    let [socket, assets_path, token_path, sources @ ..] = args.as_slice() else {
        return Err(usage.into());
    };
    let sources = match sources {
        [] => PathBuf::from("fixtures"),
        [directory] => PathBuf::from(directory),
        _ => return Err(usage.into()),
    };
    let assets_dir = Path::new(assets_path)
        .canonicalize()
        .map_err(|_| "Build the browser assets first (./build.sh).")?;
    let legacy_assets = assets_dir.join("privacyguard_pdf_app_bg.wasm").is_file();
    if !assets_dir.join("index.html").is_file()
        || (!legacy_assets && !assets_dir.join("assets").is_dir())
    {
        return Err("Build the browser assets first (./build.sh).".into());
    }
    // Browser storage is scoped to the origin, including the port.
    let port = if legacy_assets {
        0
    } else if let Some(port) = std::env::var_os("PRIVACYGUARD_WEB_PORT") {
        port.to_str()
            .and_then(|port| port.parse::<u16>().ok())
            .filter(|port| *port != 0)
            .ok_or("PRIVACYGUARD_WEB_PORT must be between 1 and 65535.")?
    } else {
        18765
    };
    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, port)).await?;
    let random_token = || format!("{}{}", Uuid::new_v4().simple(), Uuid::new_v4().simple());
    let state = Arc::new(Gateway {
        authority: listener.local_addr()?.to_string(),
        origin: format!("http://{}", listener.local_addr()?),
        bootstrap: random_token(),
        session: random_token(),
        socket: socket.into(),
        imports: Path::new(socket)
            .parent()
            .unwrap_or(Path::new(""))
            .join("pdf-imports"),
        assets: assets_dir,
        legacy_assets,
        sources,
    });
    let mut token = std::fs::OpenOptions::new()
        .create_new(true)
        .mode(0o600)
        .write(true)
        .open(token_path)?;
    writeln!(token, "{}", state.bootstrap)?;
    drop(token);
    println!("{}", state.origin);
    let app = Router::new()
        .route("/login", post(login))
        .route("/api", post(api))
        .route("/pdf", post(export))
        .merge(import::routes())
        .fallback(get(assets))
        .layer(DefaultBodyLimit::max(4096))
        .layer(middleware::from_fn_with_state(Arc::clone(&state), boundary))
        .with_state(state);
    axum::serve(listener, app).await?;
    Ok(())
}

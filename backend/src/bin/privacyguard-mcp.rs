use std::io::{self, BufReader};
use std::net::{Ipv4Addr, SocketAddr, TcpStream};
use std::time::Duration;

use privacyguard_pilot::{Fault, McpRequest, Mode, Reply, Summary, read_frame, write_frame};
use serde::Deserialize;
use serde_json::{Value, json};
use uuid::Uuid;

const VERSION: &str = "2025-06-18";
const TIMEOUT: Duration = Duration::from_secs(4);

fn tools() -> Value {
    let tool = |name, description, argument: &str| {
        json!({
            "name": name, "description": description,
            "inputSchema": {
                "type": "object",
                "properties": { (argument): { "type": "string", "format": "uuid" } },
                "required": [argument], "additionalProperties": false
            }
        })
    };
    json!({"tools":[
        tool("redact_document", "Start redacting a registered demo document.", "document_id"),
        tool("fill_form", "Start filling a registered demo form.", "document_id"),
        tool("get_job_status", "Read the current status of a job.", "job_id")
    ]})
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct DocumentArgs {
    document_id: Uuid,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct StatusArgs {
    job_id: Uuid,
}

#[derive(Deserialize)]
struct Call {
    name: String,
    arguments: Value,
}

fn request(params: Value) -> Result<McpRequest, Fault> {
    let invalid = |_| Fault::InvalidRequest;
    let call: Call = serde_json::from_value(params).map_err(invalid)?;
    let args = call.arguments;
    match call.name.as_str() {
        "fill_form" | "redact_document" => {
            let args: DocumentArgs = serde_json::from_value(args).map_err(invalid)?;
            let mode = if call.name == "fill_form" {
                Mode::FillForm
            } else {
                Mode::Redact
            };
            Ok(McpRequest::Start {
                document_id: args.document_id,
                mode,
            })
        }
        "get_job_status" => {
            let args: StatusArgs = serde_json::from_value(args).map_err(invalid)?;
            Ok(McpRequest::Status {
                job_id: args.job_id,
            })
        }
        _ => Err(Fault::InvalidRequest),
    }
}

fn call_service(endpoint: &SocketAddr, request: McpRequest) -> Result<Summary, Fault> {
    let unavailable = |_| Fault::ServiceUnavailable;
    let mut connection = TcpStream::connect_timeout(endpoint, TIMEOUT).map_err(unavailable)?;
    connection
        .set_read_timeout(Some(TIMEOUT))
        .map_err(unavailable)?;
    connection
        .set_write_timeout(Some(TIMEOUT))
        .map_err(unavailable)?;
    write_frame(&mut connection, &request).map_err(unavailable)?;
    let frame = read_frame(&mut BufReader::new(connection))
        .map_err(unavailable)?
        .ok_or(Fault::ServiceUnavailable)?;
    match serde_json::from_slice(&frame).map_err(|_| Fault::ServiceUnavailable)? {
        Reply::Success { ok: true, result } => Ok(result),
        Reply::Failure { ok: false, error } => Err(error),
        _ => Err(Fault::ServiceUnavailable),
    }
}

fn tool_result(result: Result<Summary, Fault>) -> Value {
    match result {
        Ok(summary) => json!({"content": [{"type":"text", "text":json!(summary).to_string()}]}),
        Err(error) => {
            let message = match error {
                Fault::InvalidRequest => "Invalid request.",
                Fault::DocumentUnavailable => "Document unavailable.",
                Fault::JobUnavailable => "Job unavailable.",
                Fault::CapacityReached => "Pilot capacity reached.",
                _ => "Service unavailable.",
            };
            json!({"isError":true, "content":[{"type":"text", "text":message}]})
        }
    }
}

fn rpc_error(id: &Value, code: i32, message: &str) -> Value {
    json!({"jsonrpc":"2.0", "id":id, "error":{"code":code,"message":message}})
}

fn main() -> io::Result<()> {
    let port: u16 = std::env::args()
        .nth(1)
        .and_then(|arg| arg.parse().ok())
        .filter(|port| *port != 0)
        .ok_or_else(|| {
            io::Error::new(io::ErrorKind::InvalidInput, "Usage: privacyguard-mcp PORT")
        })?;
    let endpoint = SocketAddr::from((Ipv4Addr::LOCALHOST, port));
    let mut input = io::stdin().lock();
    let mut output = io::stdout().lock();
    let mut initialized = false;
    while let Some(frame) = read_frame(&mut input)? {
        let mut message: Value = match serde_json::from_slice(&frame) {
            Ok(message) => message,
            Err(_) => {
                write_frame(&mut output, &rpc_error(&Value::Null, -32700, "Parse error"))?;
                continue;
            }
        };
        let Some(method) = message["method"].as_str() else {
            write_frame(
                &mut output,
                &rpc_error(&Value::Null, -32600, "Invalid request"),
            )?;
            continue;
        };
        if message["jsonrpc"] != "2.0" {
            write_frame(
                &mut output,
                &rpc_error(&Value::Null, -32600, "Invalid request"),
            )?;
            continue;
        }
        let Some(id) = message
            .get("id")
            .filter(|id| id.is_string() || id.is_number())
            .cloned()
        else {
            if method == "notifications/initialized" {
                initialized = true;
            }
            continue;
        };
        let result = match method {
            "initialize" => {
                let requested = message["params"]["protocolVersion"].as_str();
                let version = match requested {
                    Some("2024-11-05") => "2024-11-05",
                    Some("2025-03-26") => "2025-03-26",
                    _ => VERSION,
                };
                json!({
                    "protocolVersion":version, "capabilities":{"tools":{}},
                    "serverInfo":{"name":"privacyguard-pilot","version":env!("CARGO_PKG_VERSION")}
                })
            }
            "ping" => json!({}),
            "tools/list" if initialized => tools(),
            "tools/call" if initialized => {
                let request = request(message["params"].take());
                tool_result(request.and_then(|request| call_service(&endpoint, request)))
            }
            _ => {
                write_frame(&mut output, &rpc_error(&id, -32601, "Method not found"))?;
                continue;
            }
        };
        write_frame(
            &mut output,
            &json!({"jsonrpc":"2.0", "id":id, "result":result}),
        )?;
    }
    Ok(())
}

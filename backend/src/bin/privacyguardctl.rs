use std::io::{BufReader, Error, ErrorKind};
use std::os::unix::net::UnixStream;
use std::time::Duration;

use privacyguard_pilot::{Reply, read_frame, write_frame};
use serde_json::{Value, json};

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<_> = std::env::args().skip(1).collect();
    let request = match args.as_slice() {
        [command] if command == "documents" => json!({"op": "documents"}),
        [command] if command == "jobs" => json!({"op": "jobs"}),
        [command, job] if command == "status" => json!({"op": "status", "job_id": job}),
        [command, job, field] if matches!(command.as_str(), "approve" | "skip") => {
            json!({"op": "decide", "job_id": job, "field_id": field, "decision": command})
        }
        [command, job, path] if command == "export" => {
            let destination = std::path::absolute(path)?;
            json!({"op": "export", "job_id": job, "destination": destination})
        }
        _ => return Err("Usage: privacyguardctl documents | jobs | status JOB | approve JOB FIELD | skip JOB FIELD | export JOB PATH".into()),
    };
    let socket = std::env::var_os("PRIVACYGUARD_SOCKET").ok_or("Set PRIVACYGUARD_SOCKET first")?;
    let mut stream = UnixStream::connect(socket)?;
    let timeout = Some(Duration::from_secs(5));
    stream.set_read_timeout(timeout)?;
    stream.set_write_timeout(timeout)?;
    write_frame(&mut stream, &request)?;
    let reply = read_frame(&mut BufReader::new(stream))?
        .ok_or_else(|| Error::new(ErrorKind::UnexpectedEof, "Service closed the connection"))?;
    match serde_json::from_slice::<Reply<Value>>(&reply)? {
        Reply::Success { result, .. } => println!("{}", serde_json::to_string_pretty(&result)?),
        Reply::Failure { error, .. } => return Err(serde_json::to_string(&error)?.into()),
    }
    Ok(())
}

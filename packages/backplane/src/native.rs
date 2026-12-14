//! Native package freshness and snapshot semantics; process execution belongs to the host.
use crate::{
    host::NativeHost,
    storage::{digest, operation},
    Failure, Result, BAD, CONFLICT, LARGE,
};
use base64::{engine::general_purpose::STANDARD, Engine};
use serde_json::{json, Value};
use std::path::Path;
static JOBS: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(2);
pub async fn opened(root: &Path, input: &Value) -> Result<Value> {
    let root = root.to_owned();
    let input = json!({"op":"open","path":input["path"]});
    tokio::task::spawn_blocking(move || operation(&root, &input))
        .await
        .map_err(|_| Failure("500 Internal Server Error", "Artwork storage stopped."))?
}
pub fn fresh(before: &Value, expected: &Value) -> Result<()> {
    if before["sourceHash"] != expected["sourceHash"] || before["revision"] != expected["revision"]
    {
        return Err(Failure(
            CONFLICT,
            "Board or saved artwork changed. Refresh or reopen before continuing.",
        ));
    }
    Ok(())
}
pub async fn package<H: NativeHost + ?Sized>(
    host: &H,
    root: &Path,
    input: &Value,
) -> Result<Value> {
    let _slot = JOBS.try_acquire().map_err(|_| {
        Failure(
            "503 Service Unavailable",
            "Two native exports are already running. Retry shortly.",
        )
    })?;
    let before = opened(root, input).await?;
    fresh(&before, input)?;

    let live = if input["geometryHash"].is_string() {
        let snapshot = host.observe(root, &json!({"path":input["path"]})).await?;
        if snapshot["mode"] != "ipc" || snapshot["geometryHash"] != input["geometryHash"] {
            return Err(Failure(
                CONFLICT,
                "The live KiCad board changed. Wait for Silk to sync before exporting.",
            ));
        }
        Some(snapshot)
    } else {
        None
    };
    let source = live.as_ref().unwrap_or(&before)["source"]
        .as_str()
        .ok_or(Failure(BAD, "The PCB source is unavailable."))?
        .to_string();
    let original = if input["models"] == true {
        Some(crate::storage::checked_file(
            root,
            input["path"].as_str().unwrap_or(""),
            false,
        )?)
    } else {
        None
    };
    let bytes = host.export(source, original, root).await?;
    if bytes.len() > 25_000_000 || !bytes.starts_with(b"PK\x03\x04") {
        return Err(Failure(
            LARGE,
            "KiCad returned an invalid or oversized package.",
        ));
    }
    fresh(&opened(root, input).await?, &before)?;
    if let Some(snapshot) = live {
        let after = host.observe(root, &json!({"path":input["path"]})).await?;
        if after["mode"] != snapshot["mode"] || after["geometryHash"] != snapshot["geometryHash"] {
            return Err(Failure(
                CONFLICT,
                "KiCad changed during export. Sync and export again.",
            ));
        }
    }
    Ok(
        json!({"ok":true,"package":STANDARD.encode(&bytes),"sha256":digest(&bytes),"sourceHash":before["sourceHash"],"revision":before["revision"]}),
    )
}

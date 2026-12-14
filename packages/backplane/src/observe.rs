//! Stable observation identities shared by visible editors and background commands.
use crate::{
    storage::{digest, PCB_LIMIT},
    Failure, Result, BAD,
};
use serde_json::{json, Value};

/// Describe a saved board or the host's identity-checked, read-only IPC snapshot.
/// The host chooses the canonical board and captures IPC contents; this module
/// owns geometry identity, acknowledgement tokens and whether contents are sent.
pub fn describe(opened: &Value, live: Option<&str>, previous_token: Option<&str>) -> Result<Value> {
    let saved = opened["source"]
        .as_str()
        .ok_or(Failure(BAD, "The PCB source is unavailable."))?;
    let source_hash = opened["sourceHash"]
        .as_str()
        .filter(|hash| hash.len() == 64 && hash.bytes().all(|b| b.is_ascii_hexdigit()))
        .ok_or(Failure(BAD, "The saved PCB identity is unavailable."))?;
    let source = live.unwrap_or(saved);
    if live.is_some()
        && (source.len() as u64 > PCB_LIMIT || !source.trim_start().starts_with("(kicad_pcb"))
    {
        return Err(Failure(BAD, "KiCad returned an invalid or oversized PCB."));
    }
    let mode = if live.is_some() { "ipc" } else { "saved" };
    let geometry_hash = digest(source.as_bytes());
    let token = format!("{source_hash}:{mode}:{geometry_hash}");
    let changed = previous_token != Some(token.as_str());
    Ok(
        json!({"ok":true,"changed":changed,"token":token,"mode":mode,"sourceHash":source_hash,
        "revision":opened["revision"],"geometryHash":geometry_hash,"source":if changed{Some(source)}else{None}}),
    )
}

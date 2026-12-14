//! MCP command routing through one visible owner or a bounded host background executor.
use crate::{
    broker,
    host::CommandHost,
    storage::{key, operation},
    tools,
};
use serde_json::{json, Value};
use std::{
    path::{Path, PathBuf},
    sync::atomic::{AtomicU64, Ordering},
    time::Duration,
};
static SEQUENCE: AtomicU64 = AtomicU64::new(0);
fn fail(e: impl ToString) -> (bool, Value) {
    (false, json!({"ok":false,"error":e.to_string()}))
}
fn shape(mut v: Value) -> (bool, Value) {
    let ok = v["ok"] == true;
    if let Some(image) = v.as_object_mut().and_then(|o| o.remove("screenshot")) {
        if image["mimeType"] == "image/png"
            && image["data"].as_str().is_some_and(|s| s.len() <= 650000)
        {
            return (
                ok,
                json!({"$content":[{"type":"text","text":v.to_string()},{"type":"image","mimeType":"image/png","data":image["data"]}]}),
            );
        }
        return fail("Invalid artwork preview.");
    }
    (ok, v)
}
async fn storage(root: PathBuf, input: Value) -> Result<Value, String> {
    tokio::task::spawn_blocking(move || operation(&root, &input).map_err(|e| e.1.to_string()))
        .await
        .map_err(|_| "Artwork storage stopped.".to_string())?
}
pub async fn execute<H: CommandHost + ?Sized>(
    host: &H,
    namespace: &Path,
    root: &Path,
    thread: &str,
    name: &str,
    a: &Value,
) -> (bool, Value) {
    if !tools::owns(name) {
        return fail("Unknown artwork command.");
    }
    let path = a["path"].as_str().unwrap_or("");
    let k = match key(namespace, root, path) {
        Ok(k) => k,
        Err(e) => return fail(e.1),
    };
    if tools::mutating(name)
        && !a["expected_revision"]
            .as_str()
            .is_some_and(|s| !s.is_empty() && s.len() <= 256)
    {
        return fail("Inspect the document and supply its expected_revision.");
    }
    if a.to_string().len() > 4 << 20 {
        return fail("Artwork commands are limited to 4 MB.");
    }
    let deadline = broker::now() + 30_000;
    let command = json!({"tool":name,"args":a,"deadline":deadline,"id":format!("{deadline}-{}",SEQUENCE.fetch_add(1,Ordering::Relaxed))});
    let dispatch = match broker::get().dispatch(&k, command) {
        Ok(v) => v,
        Err(e) => return fail(e),
    };
    let broker::Dispatch {
        receiver,
        ownership: _ownership,
    } = dispatch;
    if let Some(rx) = receiver {
        return match tokio::time::timeout(Duration::from_secs(30), rx).await {
            Ok(Ok(v)) => shape(v),
            _ => fail("The editor disconnected or this command expired. Inspect before retrying."),
        };
    }
    let mut opened = match storage(root.to_path_buf(), json!({"op":"open","path":path})).await {
        Ok(v) => v,
        Err(e) => return fail(e),
    };
    let observed = match host.observe(root, &json!({"path":path})).await {
        Ok(v) => v,
        Err(e) => return fail(e.1),
    };
    opened["source"] = observed["source"].clone();
    opened["geometryHash"] = observed["geometryHash"].clone();
    opened["mode"] = observed["mode"].clone();
    let output = match tokio::time::timeout(
        Duration::from_millis(deadline.saturating_sub(broker::now())),
        host.background(thread, name, a, &opened, deadline),
    )
    .await
    {
        Ok(value) => match value {
            Ok(v) => v,
            Err(e) => return fail(e),
        },
        Err(_) => return fail("Background artwork timed out. Inspect before retrying."),
    };
    if broker::now() >= deadline {
        return fail("This artwork command expired. Inspect before retrying.");
    }
    let mut result = output["result"].clone();
    if result["ok"] == true && tools::mutating(name) {
        if !output["document"].is_object() {
            return fail("The artwork executor returned no document.");
        }
        let latest = match host.observe(root, &json!({"path":path})).await {
            Ok(v) => v,
            Err(e) => return fail(e.1),
        };
        if latest["geometryHash"] != opened["geometryHash"] || latest["mode"] != opened["mode"] {
            return fail("KiCad changed during this command. Inspect again before retrying.");
        }
        if broker::now() >= deadline {
            return fail("This artwork command expired. Inspect before retrying.");
        }
        let saved=match storage(root.to_path_buf(),json!({"op":"save","path":path,"sourceHash":opened["sourceHash"],"revision":opened["revision"],"document":output["document"]})).await {Ok(v)=>v,Err(e)=>return fail(e)};
        result["revision"] = json!(format!(
            "background:{}:{}:{}:0",
            opened["sourceHash"].as_str().unwrap_or(""),
            opened["geometryHash"].as_str().unwrap_or(""),
            saved["revision"].as_str().unwrap_or("empty")
        ));
    }
    shape(result)
}

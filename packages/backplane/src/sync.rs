//! Hub-side proxy for the KiCad plugin v3 discovery and explicit native approval.
//! Phones never contact their own loopback, and pairing credentials stay on the hub.
use crate::{
    host::{PluginResponse as Response, PluginTransport},
    native,
    storage::{digest, key},
    Failure, Result, BAD, CONFLICT,
};
use base64::{engine::general_purpose::STANDARD, Engine};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    path::Path,
    sync::{Mutex, OnceLock},
    time::{Duration, Instant},
};

static SYNCS: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(2);
const LIMIT: usize = 25_000_000;
#[derive(Clone)]
struct Pair {
    port: u16,
    token: String,
    origin: String,
    board_id: String,
    name: String,
    until: Instant,
}
static PAIRS: OnceLock<Mutex<HashMap<String, Pair>>> = OnceLock::new();
fn pairs() -> &'static Mutex<HashMap<String, Pair>> {
    PAIRS.get_or_init(Default::default)
}
fn error() -> Failure {
    Failure(
        "503 Service Unavailable",
        "KiCad sync is unavailable. Open the PCB and enable Overprint sync in KiCad.",
    )
}
fn json_response(response: Response) -> Result<Value> {
    if response.status != 200 {
        return Err(Failure(CONFLICT,"KiCad declined or expired this connection. Approve the connection in KiCad and try again."));
    }
    serde_json::from_slice(&response.body).map_err(|_| error())
}
fn port(input: &Value) -> Result<u16> {
    input["port"]
        .as_u64()
        .filter(|p| (43190..43200).contains(p))
        .map(|p| p as u16)
        .ok_or(Failure(BAD, "Choose a discovered KiCad connection."))
}
fn board_name(path: &str) -> &str {
    path.rsplit('/')
        .next()
        .unwrap_or("")
        .strip_suffix(".kicad_pcb")
        .unwrap_or("")
}
fn validate_status(status: &Value, selected: &Pair) -> Result<()> {
    if status["version"] != 1
        || status["boardId"] != selected.board_id
        || status["boardName"] != selected.name
        || selected.until <= Instant::now()
    {
        return Err(Failure(
            CONFLICT,
            "The selected KiCad board changed or its session expired. Pair again.",
        ));
    }
    Ok(())
}
pub async fn operation<T: PluginTransport + ?Sized>(
    namespace: &Path,
    origin: &str,
    root: &Path,
    input: &Value,
    transport: &T,
) -> Result<Value> {
    let _slot = SYNCS.try_acquire().map_err(|_| {
        Failure(
            "503 Service Unavailable",
            "KiCad sync is busy. Retry shortly.",
        )
    })?;
    let path = input["path"].as_str().unwrap_or("");
    let k = key(namespace, root, path)?;
    validate_origin(origin)?;
    if input["op"] == "discover" {
        let mut pending:Vec<_>=(43190..43200).map(|port|{
            Box::pin(async move{let response=tokio::time::timeout(Duration::from_secs(2),transport.call(port,origin,"","GET","/v1/discover",16384)).await.ok()?.ok()?;let v=json_response(response).ok()?;(v["service"]=="overprint-sync"&&v["version"]==3).then(||json!({"port":port,"requiresApproval":v["requiresApproval"],"boardName":v["boardName"]}))})
        }).map(Some).collect();
        let mut boards = vec![];
        std::future::poll_fn(|cx| {
            for item in &mut pending {
                if let Some(future) = item {
                    if let std::task::Poll::Ready(value) =
                        std::future::Future::poll(future.as_mut(), cx)
                    {
                        if let Some(board) = value {
                            boards.push(board)
                        }
                        *item = None;
                    }
                }
            }
            if pending.iter().all(Option::is_none) {
                std::task::Poll::Ready(())
            } else {
                std::task::Poll::Pending
            }
        })
        .await;
        boards.sort_by_key(|v| v["port"].as_u64());
        return Ok(json!({"ok":true,"connections":boards}));
    }
    let before = native::opened(root, input).await?;
    native::fresh(&before, input)?;
    if input["op"] == "pair" {
        let port = port(input)?;
        let discovered = json_response(
            transport
                .call(port, &origin, "", "GET", "/v1/discover", 16384)
                .await?,
        )?;
        if discovered["service"] != "overprint-sync" || discovered["version"] != 3 {
            return Err(error());
        }
        let paired = json_response(
            transport
                .call(port, &origin, "", "POST", "/v1/pair", 16384)
                .await?,
        )?;
        let token = paired["token"]
            .as_str()
            .filter(|s| {
                s.len() >= 20
                    && s.len() <= 256
                    && s.bytes()
                        .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
            })
            .ok_or_else(error)?;
        if paired["version"] != 1
            || paired["origin"] != origin
            || paired["url"] != format!("http://127.0.0.1:{port}")
        {
            return Err(error());
        }
        let status = json_response(
            transport
                .call(port, &origin, token, "GET", "/v1/status", 16384)
                .await?,
        )?;
        let name = board_name(path);
        let id = status["boardId"]
            .as_str()
            .filter(|s| !s.is_empty() && s.len() <= 256)
            .ok_or_else(error)?;
        if status["version"] != 1 || status["boardName"] != name {
            return Err(Failure(CONFLICT,"The PCB selected in KiCad does not match this board. Open the matching PCB and pair again."));
        }
        let pair = Pair {
            port,
            token: token.into(),
            origin: origin.into(),
            board_id: id.into(),
            name: name.into(),
            until: Instant::now() + Duration::from_secs(30 * 60),
        };
        native::fresh(&native::opened(root, input).await?, &before)?;
        let mut saved = pairs().lock().unwrap();
        saved.retain(|_, p| p.until > Instant::now());
        saved.insert(k, pair);
        return Ok(
            json!({"ok":true,"boardId":id,"boardName":name,"expiresAt":status["expiresAt"]}),
        );
    }
    if input["op"] != "snapshot" {
        return Err(Failure(BAD, "Unknown KiCad sync operation."));
    }
    let selected = pairs().lock().unwrap().get(&k).cloned().ok_or(Failure(
        CONFLICT,
        "Pair this board with KiCad before syncing.",
    ))?;
    let status = json_response(
        transport
            .call(
                selected.port,
                &selected.origin,
                &selected.token,
                "GET",
                "/v1/status",
                16384,
            )
            .await?,
    )?;
    validate_status(&status, &selected)?;
    let response = transport
        .call(
            selected.port,
            &selected.origin,
            &selected.token,
            "POST",
            "/v1/snapshot",
            LIMIT,
        )
        .await?;
    if response.status != 200
        || response.headers.get("x-overprint-board-id") != Some(&selected.board_id)
        || response.headers.get("x-overprint-sha256") != Some(&digest(&response.body))
        || !response.body.starts_with(b"PK\x03\x04")
    {
        return Err(Failure(
            CONFLICT,
            "KiCad returned an invalid snapshot. Sync again.",
        ));
    }
    let status = json_response(
        transport
            .call(
                selected.port,
                &selected.origin,
                &selected.token,
                "GET",
                "/v1/status",
                16384,
            )
            .await?,
    )?;
    validate_status(&status, &selected)?;
    native::fresh(&native::opened(root, input).await?, &before)?;
    Ok(
        json!({"ok":true,"package":STANDARD.encode(response.body),"source":{"boardId":selected.board_id,"boardName":selected.name,"expiresAt":status["expiresAt"]}}),
    )
}
fn validate_origin(origin: &str) -> Result<()> {
    let port = origin
        .strip_prefix("http://127.0.0.1:")
        .and_then(|n| n.parse::<u16>().ok())
        .filter(|n| *n > 0);
    if port.is_some() {
        Ok(())
    } else {
        Err(Failure(BAD, "A loopback hub origin is required."))
    }
}

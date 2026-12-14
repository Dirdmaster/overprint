use base64::{engine::general_purpose::STANDARD, Engine};
use overprint_backplane::{
    broker::{now, Broker},
    commands, fonts,
    host::{BoxFuture, CommandHost, FontTransport, NativeHost, PluginResponse, PluginTransport},
    native, resources, storage, sync, Result, CONFLICT, FORBIDDEN,
};
use serde_json::{json, Value};
use std::{
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicUsize, Ordering},
        Mutex,
    },
};
fn board() -> tempfile::TempDir {
    let d = tempfile::tempdir().unwrap();
    std::fs::write(d.path().join("board.kicad_pcb"), "(kicad_pcb test)").unwrap();
    d
}
fn document() -> Value {
    json!({"version":1,"board":{},"side":"front","artwork":[]})
}
#[test]
fn packed_resources_drive_native_policy_and_tool_contract() {
    assert_eq!(
        resources::manifest().crate_version,
        overprint_backplane::VERSION
    );
    assert_eq!(
        resources::manifest().host_protocol,
        overprint_backplane::HOST_PROTOCOL
    );
    assert!(resources::check_host_protocol(overprint_backplane::HOST_PROTOCOL + 1).is_err());
    for asset in resources::assets() {
        assert!(!asset.body.is_empty());
        assert!(resources::authenticated(
            "https://hub.test:443",
            &format!("https://hub.test{}", asset.route)
        ));
    }
    for url in [
        "https://hub.test.evil/overprint",
        "https://hub.test@evil/overprint-pane/pane.js",
        "https://hub.test/ws",
        "https://evil.test/overprint-pane/editor.js",
    ] {
        assert!(!resources::authenticated("https://hub.test", url));
    }
    assert!(resources::local(
        "https://hub.test",
        "blob:https://hub.test/id"
    ));
    assert!(!resources::authenticated(
        "https://hub.test",
        "blob:https://hub.test/id"
    ));
    assert!(resources::native_files()
        .iter()
        .any(|(name, _)| *name == "export.py"));
    assert_eq!(overprint_backplane::tools::definitions().len(), 11);
}
#[test]
fn sidecar_roundtrip_and_both_revision_conflicts_preserve_native_board() {
    let d = board();
    let path = d.path();
    let open = json!({"op":"open","path":"board.kicad_pcb"});
    let first = storage::operation(path, &open).unwrap();
    let mut save = json!({"op":"save","path":"board.kicad_pcb","sourceHash":first["sourceHash"],"revision":null,"document":document()});
    let saved = storage::operation(path, &save).unwrap();
    let before = std::fs::read(path.join("board.overprint")).unwrap();
    let reopened = storage::operation(path, &open).unwrap();
    assert_eq!(reopened["document"], document());
    assert_eq!(reopened["revision"], saved["revision"]);
    save["document"]["side"] = json!("back");
    assert_eq!(storage::operation(path, &save).unwrap_err().0, CONFLICT);
    save["revision"] = saved["revision"].clone();
    std::fs::write(path.join("board.kicad_pcb"), "(kicad_pcb changed)").unwrap();
    assert_eq!(storage::operation(path, &save).unwrap_err().0, CONFLICT);
    assert_eq!(std::fs::read(path.join("board.overprint")).unwrap(), before);
    assert_eq!(
        std::fs::read(path.join("board.kicad_pcb")).unwrap(),
        b"(kicad_pcb changed)"
    );
    assert!(!path.join("board.overprint.lock").exists());
}
#[cfg(unix)]
#[test]
fn selected_root_rejects_traversal_symlinks_and_private_paths() {
    use std::os::unix::fs::symlink;
    let a = board();
    let b = board();
    symlink(b.path(), a.path().join("link")).unwrap();
    symlink(
        b.path().join("board.kicad_pcb"),
        a.path().join("linked.kicad_pcb"),
    )
    .unwrap();
    for path in [
        "../board.kicad_pcb",
        "link/board.kicad_pcb",
        "linked.kicad_pcb",
        "secrets/board.kicad_pcb",
        "token/board.kicad_pcb",
        b.path().join("board.kicad_pcb").to_str().unwrap(),
    ] {
        assert_eq!(
            storage::operation(a.path(), &json!({"op":"open","path":path}))
                .unwrap_err()
                .0,
            FORBIDDEN,
            "{path}"
        );
    }
    assert_eq!(
        storage::operation(a.path(), &json!({"op":"list"})).unwrap()["boards"],
        json!(["board.kicad_pcb"])
    );
}
struct Host {
    changes: AtomicUsize,
    executions: AtomicUsize,
    edit_on_export: bool,
    observe_change_after: usize,
}
impl Host {
    fn new() -> Self {
        Self {
            changes: AtomicUsize::new(0),
            executions: AtomicUsize::new(0),
            edit_on_export: false,
            observe_change_after: usize::MAX,
        }
    }
    fn observed(&self) -> Value {
        let n = self.changes.fetch_add(1, Ordering::SeqCst);
        json!({"mode":"ipc","geometryHash":if n>=self.observe_change_after{"new"}else{"old"},"source":"(kicad_pcb live)"})
    }
}
impl CommandHost for Host {
    fn observe<'a>(&'a self, _root: &'a Path, _input: &'a Value) -> BoxFuture<'a, Result<Value>> {
        Box::pin(async move { Ok(self.observed()) })
    }
    fn background<'a>(
        &'a self,
        _thread: &'a str,
        _tool: &'a str,
        _args: &'a Value,
        _opened: &'a Value,
        _deadline: u64,
    ) -> BoxFuture<'a, Result<Value>> {
        Box::pin(async move {
            self.executions.fetch_add(1, Ordering::SeqCst);
            Ok(json!({"result":{"ok":true},"document":document()}))
        })
    }
}
impl NativeHost for Host {
    fn observe<'a>(&'a self, _root: &'a Path, _input: &'a Value) -> BoxFuture<'a, Result<Value>> {
        Box::pin(async move { Ok(self.observed()) })
    }
    fn export<'a>(
        &'a self,
        source: String,
        _original: Option<PathBuf>,
        root: &'a Path,
    ) -> BoxFuture<'a, Result<Vec<u8>>> {
        Box::pin(async move {
            assert!(source.starts_with("(kicad_pcb"));
            if self.edit_on_export {
                std::fs::write(root.join("board.kicad_pcb"), "changed").unwrap();
            }
            Ok(b"PK\x03\x04synthetic".to_vec())
        })
    }
}
#[tokio::test]
async fn packaged_command_executor_guards_identity_and_native_changes_before_sidecar_commit() {
    let d = board();
    let host = Host::new();
    let args = json!({"path":"board.kicad_pcb","expected_revision":"current","svg":"test"});
    let result = commands::execute(
        &host,
        Path::new("hub-a"),
        d.path(),
        "thread",
        "overprint_add_svg",
        &args,
    )
    .await;
    assert!(result.0);
    assert_eq!(host.executions.load(Ordering::SeqCst), 1);
    assert!(d.path().join("board.overprint").exists());
    let result = commands::execute(
        &host,
        Path::new("hub-a"),
        d.path(),
        "thread",
        "overprint_missing",
        &args,
    )
    .await;
    assert!(!result.0);
    assert_eq!(host.executions.load(Ordering::SeqCst), 1);
    let other = board();
    let host = Host {
        observe_change_after: 1,
        ..Host::new()
    };
    let result = commands::execute(
        &host,
        Path::new("hub-a"),
        other.path(),
        "thread",
        "overprint_add_svg",
        &args,
    )
    .await;
    assert!(!result.0);
    assert!(!other.path().join("board.overprint").exists());
}
#[tokio::test]
async fn native_export_rejects_source_changes_and_uses_live_snapshot() {
    let d = board();
    let opened = native::opened(d.path(), &json!({"path":"board.kicad_pcb"}))
        .await
        .unwrap();
    let mut input = opened.clone();
    input["geometryHash"] = json!("old");
    let host = Host::new();
    let output = native::package(&host, d.path(), &input).await.unwrap();
    assert!(STANDARD
        .decode(output["package"].as_str().unwrap())
        .unwrap()
        .starts_with(b"PK\x03\x04"));
    let host = Host {
        edit_on_export: true,
        ..Host::new()
    };
    assert_eq!(
        native::package(&host, d.path(), &input)
            .await
            .unwrap_err()
            .0,
        CONFLICT
    );
}
#[tokio::test]
async fn visible_owner_receives_packaged_command_and_cancellation_releases_it() {
    let broker = Broker::default();
    broker
        .route("board", &json!({"op":"connect","client":"visible"}))
        .unwrap();
    let dispatch = broker
        .dispatch("board", json!({"id":"one","deadline":now()+1000}))
        .unwrap();
    assert!(dispatch.receiver.is_some());
    assert_eq!(
        broker
            .route("board", &json!({"op":"poll","client":"visible"}))
            .unwrap()["command"]["id"],
        "one"
    );
    drop(dispatch);
    assert!(broker
        .route(
            "board",
            &json!({"op":"reply","client":"visible","id":"one"})
        )
        .is_err());
    assert!(broker.dispatch("board", json!({"id":"two"})).is_ok());
}
struct Fonts {
    calls: Mutex<Vec<String>>,
}
impl FontTransport for Fonts {
    fn fetch<'a>(
        &'a self,
        url: &'a str,
        key: Option<&'a str>,
        _limit: usize,
    ) -> BoxFuture<'a, Result<Vec<u8>>> {
        Box::pin(async move {
            self.calls.lock().unwrap().push(url.into());
            if url.starts_with("https://www.googleapis.com/") {
                assert_eq!(key, Some("operator-test-key"));
                Ok(json!({"items":[{"family":"Package Test","category":"sans-serif","version":"v1","subsets":["latin"],"variants":["regular"],"files":{"regular":"https://fonts.gstatic.com/s/packagetest/v1/font.ttf"}}]}).to_string().into_bytes())
            } else {
                assert!(key.is_none());
                let mut bytes = vec![0; 28];
                bytes[..6].copy_from_slice(&[0, 1, 0, 0, 0, 1]);
                bytes[12..16].copy_from_slice(b"head");
                Ok(bytes)
            }
        })
    }
}
#[tokio::test]
async fn font_catalog_and_frozen_identity_use_runtime_key_and_approved_urls_only() {
    let transport = Fonts {
        calls: Mutex::new(vec![]),
    };
    assert!(fonts::serve(&transport, "/api/fonts/catalog", None)
        .await
        .is_err());
    assert!(transport.calls.lock().unwrap().is_empty());
    let catalog = fonts::serve(
        &transport,
        "/api/fonts/catalog?q=Package+Test&offset=0",
        Some("operator-test-key".into()),
    )
    .await
    .unwrap();
    let body: Value =
        serde_json::from_slice(&STANDARD.decode(catalog["body"].as_str().unwrap()).unwrap())
            .unwrap();
    assert_eq!(body["total"], 1);
    let family = &body["families"][0];
    let target = format!(
        "/api/fonts/file?family=Package+Test&variant=regular&version=v1&id={}",
        family["variants"][0]["id"].as_str().unwrap()
    );
    let font = fonts::serve(&transport, &target, Some("operator-test-key".into()))
        .await
        .unwrap();
    assert_eq!(font["contentType"], "font/ttf");
    assert!(transport
        .calls
        .lock()
        .unwrap()
        .iter()
        .all(|url| !url.contains("operator-test-key")));
}
struct Plugin;
impl PluginTransport for Plugin {
    fn call<'a>(
        &'a self,
        port: u16,
        _origin: &'a str,
        _token: &'a str,
        _method: &'a str,
        path: &'a str,
        _limit: usize,
    ) -> BoxFuture<'a, Result<PluginResponse>> {
        Box::pin(async move {
            assert!((43190..43200).contains(&port));
            assert_eq!(path, "/v1/discover");
            Ok(PluginResponse {
                status: 200,
                headers: Default::default(),
                body: json!({"service":"overprint-sync","version":3,"boardName":"board"})
                    .to_string()
                    .into_bytes(),
            })
        })
    }
}
#[tokio::test]
async fn plugin_discovery_is_confined_to_fixed_loopback_ports() {
    let d = board();
    let result = sync::operation(
        Path::new("hub"),
        "http://127.0.0.1:3800",
        d.path(),
        &json!({"op":"discover","path":"board.kicad_pcb"}),
        &Plugin,
    )
    .await
    .unwrap();
    assert_eq!(result["connections"].as_array().unwrap().len(), 10);
    assert_eq!(
        sync::operation(
            Path::new("hub"),
            "https://evil.test",
            d.path(),
            &json!({"op":"discover","path":"board.kicad_pcb"}),
            &Plugin
        )
        .await
        .unwrap_err()
        .0,
        "400 Bad Request"
    );
}

struct PairedPlugin {
    changed: std::sync::atomic::AtomicBool,
    change_during_snapshot: bool,
}
impl PluginTransport for PairedPlugin {
    fn call<'a>(
        &'a self,
        port: u16,
        origin: &'a str,
        token: &'a str,
        method: &'a str,
        path: &'a str,
        _limit: usize,
    ) -> BoxFuture<'a, Result<PluginResponse>> {
        Box::pin(async move {
            assert_eq!(port, 43190);
            assert_eq!(origin, "http://127.0.0.1:3800");
            let mut headers = std::collections::HashMap::new();
            let body = match (method, path) {
                ("GET", "/v1/discover") => {
                    json!({"service":"overprint-sync","version":3,"boardName":"board"})
                        .to_string()
                        .into_bytes()
                }
                ("POST", "/v1/pair") => {
                    assert!(token.is_empty());
                    json!({"version":1,"origin":origin,"url":"http://127.0.0.1:43190","token":"operator-approved-session"}).to_string().into_bytes()
                }
                ("GET", "/v1/status") => {
                    assert_eq!(token, "operator-approved-session");
                    json!({"version":1,"boardId":if self.changed.load(Ordering::SeqCst){"other"}else{"selected"},"boardName":"board","expiresAt":"future"}).to_string().into_bytes()
                }
                ("POST", "/v1/snapshot") => {
                    assert_eq!(token, "operator-approved-session");
                    let bytes = b"PK\x03\x04snapshot".to_vec();
                    headers.insert("x-overprint-board-id".into(), "selected".into());
                    headers.insert("x-overprint-sha256".into(), storage::digest(&bytes));
                    if self.change_during_snapshot {
                        self.changed.store(true, Ordering::SeqCst);
                    }
                    bytes
                }
                _ => panic!("unexpected plugin operation"),
            };
            Ok(PluginResponse {
                status: 200,
                headers,
                body,
            })
        })
    }
}
#[tokio::test]
async fn paired_snapshot_keeps_credentials_private_and_rejects_board_switches() {
    for change in [false, true] {
        let d = board();
        let opened = native::opened(d.path(), &json!({"path":"board.kicad_pcb"}))
            .await
            .unwrap();
        let plugin = PairedPlugin {
            changed: std::sync::atomic::AtomicBool::new(false),
            change_during_snapshot: change,
        };
        let mut input = opened;
        input["op"] = json!("pair");
        input["port"] = json!(43190);
        let paired = sync::operation(d.path(), "http://127.0.0.1:3800", d.path(), &input, &plugin)
            .await
            .unwrap();
        assert!(!paired.to_string().contains("operator-approved-session"));
        input["op"] = json!("snapshot");
        let result =
            sync::operation(d.path(), "http://127.0.0.1:3800", d.path(), &input, &plugin).await;
        if change {
            assert_eq!(result.unwrap_err().0, CONFLICT);
        } else {
            let value = result.unwrap();
            assert!(!value.to_string().contains("operator-approved-session"));
            assert_eq!(
                STANDARD.decode(value["package"].as_str().unwrap()).unwrap(),
                b"PK\x03\x04snapshot"
            );
        }
    }
}
#[tokio::test]
async fn visible_mcp_command_uses_the_connected_editor_and_shapes_its_png_response() {
    let d = board();
    let host = Host::new();
    let namespace = d.path().join("hub");
    let key = storage::key(&namespace, d.path(), "board.kicad_pcb").unwrap();
    let broker = overprint_backplane::broker::get();
    broker
        .route(&key, &json!({"op":"connect","client":"visible"}))
        .unwrap();
    let args = json!({"path":"board.kicad_pcb"});
    let execute = commands::execute(
        &host,
        &namespace,
        d.path(),
        "thread",
        "overprint_preview",
        &args,
    );
    let editor = async {
        let mut command = Value::Null;
        for _ in 0..100 {
            command = broker
                .route(&key, &json!({"op":"poll","client":"visible"}))
                .unwrap()["command"]
                .clone();
            if !command.is_null() {
                break;
            }
            tokio::time::sleep(std::time::Duration::from_millis(2)).await;
        }
        assert_eq!(command["tool"], "overprint_preview");
        broker.route(&key,&json!({"op":"reply","client":"visible","id":command["id"],"result":{"ok":true,"screenshot":{"mimeType":"image/png","data":"iVBORw0KGgo="}}})).unwrap();
    };
    let (result, _) = tokio::join!(execute, editor);
    assert!(result.0);
    assert_eq!(result.1["$content"][1]["type"], "image");
    assert_eq!(host.executions.load(Ordering::SeqCst), 0);
    broker
        .route(&key, &json!({"op":"disconnect","client":"visible"}))
        .unwrap();
}

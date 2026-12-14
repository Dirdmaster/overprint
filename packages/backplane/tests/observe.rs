use overprint_backplane::{observe::describe, storage::digest};
use serde_json::json;

#[test]
fn acknowledgement_and_live_identity_preserve_saved_source_and_artwork_revision() {
    let (saved, live) = ("(kicad_pcb saved)", "(kicad_pcb unsaved)");
    let opened =
        json!({"source":saved,"sourceHash":digest(saved.as_bytes()),"revision":"saved-artwork"});
    let initial = describe(&opened, None, None).unwrap();
    assert_eq!(initial["mode"], "saved");
    assert_eq!(initial["source"], saved);
    let unchanged = describe(&opened, None, initial["token"].as_str()).unwrap();
    assert_eq!(unchanged["changed"], false);
    assert!(unchanged["source"].is_null());
    let moved = describe(&opened, Some(live), initial["token"].as_str()).unwrap();
    assert_eq!(moved["mode"], "ipc");
    assert_eq!(moved["sourceHash"], initial["sourceHash"]);
    assert_eq!(moved["revision"], "saved-artwork");
    assert_eq!(moved["geometryHash"], digest(live.as_bytes()));
    assert_eq!(moved["changed"], true);
    let disconnected = describe(&opened, None, moved["token"].as_str()).unwrap();
    assert_eq!(disconnected["changed"], true);
    assert_eq!(disconnected["mode"], "saved");
}

#[test]
fn malformed_native_source_is_refused_without_an_observation_token() {
    let opened =
        json!({"source":"(kicad_pcb)","sourceHash":digest(b"(kicad_pcb)"),"revision":null});
    assert!(describe(&opened, Some("wrong document"), None).is_err());
    assert!(describe(
        &json!({"source":"(kicad_pcb)","sourceHash":"missing"}),
        None,
        None
    )
    .is_err());
}

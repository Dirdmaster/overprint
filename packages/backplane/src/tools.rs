//! MCP declarations shipped in lockstep with the editor executor.
use serde_json::Value;
pub fn definitions() -> Vec<Value> {
    serde_json::from_slice(include_bytes!("../assets/tools.json")).expect("packaged tool schemas")
}
pub fn owns(name: &str) -> bool {
    definitions().iter().any(|v| v["name"] == name)
}
pub fn mutating(name: &str) -> bool {
    name.starts_with("overprint_") && !matches!(name, "overprint_inspect" | "overprint_preview")
}

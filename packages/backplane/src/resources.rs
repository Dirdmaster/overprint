//! The distribution manifest is the single inventory for serving and native policy.
use serde::Deserialize;
use std::sync::OnceLock;
include!(concat!(env!("CARGO_MANIFEST_DIR"), "/resources.rs"));
pub const SKILL: &str = include_str!("../skills/overprint.md");
pub const SDK: (&[u8], &[u8]) = (
    include_bytes!("../assets/editor.js"),
    include_bytes!("../assets/notices.txt"),
);
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Manifest<'a> {
    pub format: u32,
    #[serde(borrow)]
    pub crate_version: &'a str,
    pub editor_version: &'a str,
    pub host_protocol: u32,
    pub resources: Vec<Metadata<'a>>,
}
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Metadata<'a> {
    #[serde(borrow)]
    pub path: &'a str,
    pub route: Option<&'a str>,
    pub content_type: &'a str,
    pub sha256: &'a str,
    pub size: usize,
}
pub struct Resource {
    pub path: &'static str,
    pub route: &'static str,
    pub content_type: &'static str,
    pub body: &'static [u8],
}
pub fn manifest() -> &'static Manifest<'static> {
    static MANIFEST: OnceLock<Manifest<'static>> = OnceLock::new();
    MANIFEST.get_or_init(|| {
        serde_json::from_str(include_str!("../manifest.json")).expect("packaged resource manifest")
    })
}
pub fn assets() -> &'static [Resource] {
    static ASSETS: OnceLock<Vec<Resource>> = OnceLock::new();
    ASSETS.get_or_init(|| {
        manifest()
            .resources
            .iter()
            .filter_map(|entry| {
                let route = entry.route?;
                let body = FILES
                    .iter()
                    .find(|(path, _)| *path == entry.path)
                    .expect("resource present in package")
                    .1;
                Some(Resource {
                    path: entry.path,
                    route,
                    content_type: entry.content_type,
                    body,
                })
            })
            .collect()
    })
}
pub fn asset(route: &str) -> Option<&'static Resource> {
    assets().iter().find(|entry| entry.route == route)
}
pub fn native_files() -> &'static [(&'static str, &'static [u8])] {
    static NATIVE: OnceLock<Vec<(&'static str, &'static [u8])>> = OnceLock::new();
    NATIVE.get_or_init(|| {
        FILES
            .iter()
            .filter_map(|(p, b)| {
                p.strip_prefix("native/")
                    .filter(|n| n.ends_with(".py"))
                    .map(|name| (name, *b))
            })
            .collect()
    })
}
fn origin(base: &str) -> &str {
    base.strip_suffix(":443")
        .filter(|_| base.starts_with("https://"))
        .or_else(|| {
            base.strip_suffix(":80")
                .filter(|_| base.starts_with("http://"))
        })
        .unwrap_or(base)
}
/// Requests receiving the hub credential must be fixed, packaged same-origin routes.
pub fn authenticated(base: &str, url: &str) -> bool {
    url.strip_prefix(origin(base)).is_some_and(|path| {
        let path = path.split(['?', '#']).next().unwrap_or("");
        path == "/overprint" || path == "/overprint-pane/theme.css" || asset(path).is_some()
    })
}
/// Local in-memory assets and downloads never receive a bearer token.
pub fn local(base: &str, url: &str) -> bool {
    url.strip_prefix("blob:")
        .and_then(|u| u.strip_prefix(origin(base)))
        .is_some_and(|p| p.starts_with('/'))
        || [
            "data:image/png;",
            "data:image/jpeg;",
            "data:image/webp;",
            "data:image/svg+xml;",
        ]
        .iter()
        .any(|p| url.starts_with(p))
}
/// Reject unsupported host contracts before mounting an editor or accepting work.
pub fn check_host_protocol(protocol: u32) -> crate::Result<()> {
    if protocol == crate::HOST_PROTOCOL {
        Ok(())
    } else {
        Err(crate::Failure(
            "409 Conflict",
            "The Silk package requires a different Backplane host protocol.",
        ))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn manifest_is_complete_and_hashes_the_actual_packaged_bytes() {
        assert_eq!(manifest().format, 1);
        assert_eq!(manifest().crate_version, crate::VERSION);
        assert_eq!(manifest().host_protocol, crate::HOST_PROTOCOL);
        assert_eq!(manifest().resources.len(), FILES.len());
        let mut paths = std::collections::HashSet::new();
        let mut routes = std::collections::HashSet::new();
        for entry in &manifest().resources {
            assert!(paths.insert(entry.path));
            let bytes = FILES
                .iter()
                .find(|(path, _)| *path == entry.path)
                .expect("manifest file")
                .1;
            assert_eq!(bytes.len(), entry.size, "{}", entry.path);
            assert_eq!(
                crate::storage::digest(bytes),
                entry.sha256,
                "{}",
                entry.path
            );
            if let Some(route) = entry.route {
                assert!(routes.insert(route));
                assert!(route.starts_with("/overprint-pane/"));
                assert!(!route.contains(".."));
            }
        }
    }
}

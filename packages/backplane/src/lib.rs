//! Versioned Silk integration for Backplane hosts.
//!
//! The host supplies authentication, canonical project selection and guarded
//! runtime capabilities. This crate owns artwork behavior and its distribution.
pub mod broker;
pub mod commands;
pub mod fonts;
pub mod host;
pub mod native;
pub mod observe;
pub mod resources;
pub mod storage;
pub mod sync;
pub mod tools;

/// HTTP-compatible failure with stable, non-secret messages.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Failure(pub &'static str, pub &'static str);
pub type Result<T> = std::result::Result<T, Failure>;
pub const BAD: &str = "400 Bad Request";
pub const FORBIDDEN: &str = "403 Forbidden";
pub const MISSING: &str = "404 Not Found";
pub const CONFLICT: &str = "409 Conflict";
pub const LARGE: &str = "413 Payload Too Large";
pub const BUSY: Failure = Failure(
    "503 Service Unavailable",
    "Overprint storage is busy. Retry shortly.",
);
pub const HOST_PROTOCOL: u32 = 1;
pub const VERSION: &str = env!("CARGO_PKG_VERSION");
impl std::fmt::Display for Failure {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(self.1)
    }
}
impl std::error::Error for Failure {}

//! Capabilities supplied by Backplane. These never authorize a thread themselves.
use crate::Result;
use serde_json::Value;
use std::{
    collections::HashMap,
    future::Future,
    path::{Path, PathBuf},
    pin::Pin,
};
pub type BoxFuture<'a, T> = Pin<Box<dyn Future<Output = T> + Send + 'a>>;

/// Native process execution remains subject to the host's sandbox/process policy.
pub trait NativeHost: Send + Sync {
    fn observe<'a>(&'a self, root: &'a Path, input: &'a Value) -> BoxFuture<'a, Result<Value>>;
    fn export<'a>(
        &'a self,
        source: String,
        original: Option<PathBuf>,
        root: &'a Path,
    ) -> BoxFuture<'a, Result<Vec<u8>>>;
}
/// Only URLs approved by the font domain logic are supplied to this transport.
pub trait FontTransport: Send + Sync {
    fn fetch<'a>(
        &'a self,
        url: &'a str,
        key: Option<&'a str>,
        limit: usize,
    ) -> BoxFuture<'a, Result<Vec<u8>>>;
}
pub struct PluginResponse {
    pub status: u16,
    pub headers: HashMap<String, String>,
    pub body: Vec<u8>,
}
/// The host owns bounded network I/O. The crate fixes the plugin ports and routes.
pub trait PluginTransport: Send + Sync {
    fn call<'a>(
        &'a self,
        port: u16,
        origin: &'a str,
        token: &'a str,
        method: &'a str,
        path: &'a str,
        limit: usize,
    ) -> BoxFuture<'a, Result<PluginResponse>>;
}
/// Background execution reuses the host browser helper; no new daemon is required.
pub trait CommandHost: Send + Sync {
    fn observe<'a>(&'a self, root: &'a Path, input: &'a Value) -> BoxFuture<'a, Result<Value>>;
    fn background<'a>(
        &'a self,
        thread: &'a str,
        tool: &'a str,
        args: &'a Value,
        opened: &'a Value,
        deadline: u64,
    ) -> BoxFuture<'a, Result<Value>>;
}

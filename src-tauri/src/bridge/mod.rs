//! Local IPC bridge: lets local helpers (the yerminal MCP servers) talk to the running app.
//!
//! Transport: a named pipe on Windows (`\\.\pipe\yerminal-bridge-<user>`, local clients only, one
//! owner: a second yerminal that cannot create it runs without the bridge and retries in the
//! background) and a Unix socket on Linux (`$XDG_RUNTIME_DIR/yerminal/bridge.sock`, folder `0700`;
//! no `XDG_RUNTIME_DIR`: no bridge). Dev builds use the `-dev` endpoint (`yerminal-bridge-<user>-dev`,
//! `bridge-dev.sock`), so they never collide with an installed release.
//! Every connection is served by its own task. Wire format and error codes: [`protocol`].
//!
//! # Adding a method
//!
//! A method is a name and an async handler `Fn(ctx, params) -> Result<serde_json::Value,
//! BridgeError>`. The context is a clone of the app's [`tauri::AppHandle`] in the running app, so a
//! handler can reach any managed state. Register it in [`app_methods`]:
//!
//! ```ignore
//! async fn rename_app(app: tauri::AppHandle, params: serde_json::Value) -> MethodResult {
//!     let args: RenameAppParams = serde_json::from_value(params)
//!         .map_err(|e| BridgeError::bad_request(e.to_string()))?;
//!     // ... use `app` ...
//!     Ok(serde_json::json!({ "id": "custom-1" }))
//! }
//!
//! pub fn app_methods() -> MethodRegistry<tauri::AppHandle> {
//!     let mut registry = MethodRegistry::new();
//!     register_core(&mut registry);
//!     registry.register("rename_app", rename_app);
//!     registry
//! }
//! ```
//!
//! `hello` lists every registered name, so a client can tell which methods this build has.
//! Handlers that only need something the [`BridgeContext`] trait offers can be written generic
//! over it (like `list_apps`), which keeps them testable without a running app. Blocking work
//! (file or process I/O) belongs in `tokio::task::spawn_blocking`. A panicking handler is
//! answered with `internal_error`; the connection stays open.

pub mod agents;
pub mod approval;
pub mod approval_app;
pub mod design;
pub mod protocol;
mod server;

#[cfg(test)]
mod tests;
#[cfg(test)]
mod agents_tests;
#[cfg(test)]
mod approval_tests;
#[cfg(test)]
mod design_tests;
#[cfg(test)]
mod design_skill_tests;

use std::collections::BTreeMap;
use std::future::Future;
use std::pin::Pin;
use std::sync::{Arc, Mutex};

use serde_json::{json, Value};

use crate::app_panel_apps::{list_all, CustomApp};
pub use protocol::{codes, BridgeError, PROTOCOL_VERSION};

/// What a method returns: the `result` value, or the `error` object.
pub type MethodResult = Result<Value, BridgeError>;
/// A boxed method future.
pub type MethodFuture = Pin<Box<dyn Future<Output = MethodResult> + Send + 'static>>;
type Handler<C> = Arc<dyn Fn(C, Value) -> MethodFuture + Send + Sync>;

/// Name of the method that lists the apps of the dock.
pub const LIST_APPS: &str = "list_apps";

/// Method names to async handlers. `C` is the context each call gets a clone of
/// (`tauri::AppHandle` in the app).
pub struct MethodRegistry<C> {
    methods: BTreeMap<&'static str, Handler<C>>,
}

impl<C: Clone + Send + Sync + 'static> MethodRegistry<C> {
    pub fn new() -> Self {
        Self { methods: BTreeMap::new() }
    }

    /// Registers `handler` under `name`.
    ///
    /// # Panics
    /// When `name` is `hello` or is already registered (a programming error, caught by the tests).
    pub fn register<F, Fut>(&mut self, name: &'static str, handler: F)
    where
        F: Fn(C, Value) -> Fut + Send + Sync + 'static,
        Fut: Future<Output = MethodResult> + Send + 'static,
    {
        assert!(name != protocol::HELLO, "`hello` is handled by the bridge itself");
        let boxed: Handler<C> = Arc::new(move |ctx, params| Box::pin(handler(ctx, params)));
        let previous = self.methods.insert(name, boxed);
        assert!(previous.is_none(), "bridge method `{name}` registered twice");
    }

    /// Registered names, sorted.
    pub fn names(&self) -> Vec<&'static str> {
        self.methods.keys().copied().collect()
    }

    pub(crate) fn get(&self, name: &str) -> Option<Handler<C>> {
        self.methods.get(name).cloned()
    }
}

impl<C: Clone + Send + Sync + 'static> Default for MethodRegistry<C> {
    fn default() -> Self {
        Self::new()
    }
}

/// What the built-in methods need from the app. Implemented by `tauri::AppHandle`; tests use a fake.
pub trait BridgeContext: Clone + Send + Sync + 'static {
    /// The user's own apps from the app registry (ready-made apps are added by `list_apps`).
    fn custom_apps(&self) -> Result<Vec<CustomApp>, String>;
}

impl BridgeContext for tauri::AppHandle {
    fn custom_apps(&self) -> Result<Vec<CustomApp>, String> {
        crate::app_panel_apps::load_for(self)
    }
}

/// Registers the built-in methods (`list_apps`).
pub fn register_core<C: BridgeContext>(registry: &mut MethodRegistry<C>) {
    registry.register(LIST_APPS, list_apps::<C>);
}

/// Every method the running app serves. New methods are registered here.
pub fn app_methods() -> MethodRegistry<tauri::AppHandle> {
    let mut registry = MethodRegistry::new();
    register_core(&mut registry);
    approval::register_add_app(&mut registry);
    design::register(&mut registry);
    agents::register(&mut registry);
    registry
}

/// Client name (`hello.client`) of the connection the running method was called from; empty
/// outside a bridge call.
pub fn current_client() -> String {
    server::CLIENT.try_with(Clone::clone).unwrap_or_default()
}

/// Process id of the client of the connection the running method was called from, as the OS
/// reported it when the connection opened; `None` outside a bridge call or when unknown.
pub fn current_peer_pid() -> Option<u32> {
    server::PEER_PID.try_with(|p| *p).ok().flatten()
}

/// `list_apps`: the apps of the dock, ready-made first. Result: `{"apps": [{id, name, kind,
/// args, exe_name}]}` (the same view the page gets: never an executable path). Params are ignored.
async fn list_apps<C: BridgeContext>(ctx: C, _params: Value) -> MethodResult {
    let custom = tokio::task::spawn_blocking(move || ctx.custom_apps())
        .await
        .map_err(|_| BridgeError::internal("Reading the app list failed"))?
        .map_err(|e| BridgeError::internal(format!("Cannot read the app list: {e}")))?;
    Ok(json!({ "apps": list_all(&custom) }))
}

/// Whether the bridge listens, and on which endpoint (pipe name or socket path; empty when none).
#[derive(Debug, Clone, Default, PartialEq, Eq, serde::Serialize)]
pub struct BridgeStatus {
    pub listening: bool,
    pub endpoint: String,
}

static STATUS: Mutex<BridgeStatus> = Mutex::new(BridgeStatus { listening: false, endpoint: String::new() });

fn set_status(status: BridgeStatus) {
    *STATUS.lock().unwrap_or_else(|p| p.into_inner()) = status;
}

/// Whether the bridge is up, for the "Add with AI" dialog.
#[tauri::command]
pub fn bridge_status() -> BridgeStatus {
    STATUS.lock().unwrap_or_else(|p| p.into_inner()).clone()
}

/// The endpoint this build serves; the one every terminal gets in `YERMINAL_BRIDGE`. Empty when
/// the platform has none. Dev builds (`npm run dev`) use a separate endpoint from release builds.
pub fn endpoint() -> String {
    server::default_endpoint()
}

/// Starts the bridge for the running app. Never fails the app: while the endpoint is taken (another
/// yerminal owns it) or cannot be opened, yerminal runs without the bridge and retries in the
/// background; the status turns to listening when a try succeeds.
pub fn start(app: tauri::AppHandle) {
    let app_version = app.package_info().version.to_string();
    let shared = Arc::new(server::Shared { registry: app_methods(), ctx: app, app_version });
    let endpoint = endpoint();
    set_status(BridgeStatus { listening: false, endpoint: endpoint.clone() });
    let listening_endpoint = endpoint.clone();
    tauri::async_runtime::spawn(async move {
        server::listen_default(endpoint, shared, move || {
            set_status(BridgeStatus { listening: true, endpoint: listening_endpoint });
        });
    });
}

# yerminal local bridge protocol

The bridge lets a local helper, such as the MCP server `@yerminal/apps-mcp` (server name
`yerminal-apps`), talk to a running yerminal. This document is the contract for authors of such
helpers. It is written from `src-tauri/src/bridge/`.

## Scope and transport

The bridge is local only. It never listens on the network.

| Platform | Endpoint | Notes |
| --- | --- | --- |
| Windows | Named pipe `\\.\pipe\yerminal-bridge-<user>` | `<user>` is `%USERNAME%` with every character outside `[A-Za-z0-9._-]` replaced by `_` (`user` when empty). Remote clients are rejected. One yerminal owns the pipe; a second instance runs without the bridge. |
| Linux | Unix socket `$XDG_RUNTIME_DIR/yerminal/bridge.sock` | The `yerminal` folder is `0700`, the socket `0600`. Without `XDG_RUNTIME_DIR` there is no bridge. |

`add_app` is available on Windows only for now. On Linux it answers `unsupported_platform`.

If the endpoint cannot be opened, the client sees a connect failure: yerminal is not running, runs
without the bridge, or the bridge is unsupported on that platform.

## Framing

- One JSON value per line, UTF-8, each line ended by `\n` (a trailing `\r` is ignored). Blank lines are skipped.
- A line is at most 64 KiB (65536 bytes, without the `\n`). A longer line is answered with
  `line_too_long` (id `null`) and the connection is closed.
- Requests on one connection are answered in order, one at a time. Open a second connection for
  parallel work.

Request:

```json
{"id": 1, "method": "list_apps", "params": {}}
```

`id` is required (string or number). `method` is required (string). `params` is optional.

Reply on success, with the same `id`:

```json
{"id": 1, "result": {}}
```

Reply on failure. `id` is the request's id, or `null` when it could not be read. Some errors add
extra fields next to `code` and `message`:

```json
{"id": 1, "error": {"code": "bad_request", "message": "Human-readable text"}}
```

`message` is for people and may change. Clients must branch on `code` (and the extra fields).

## Handshake

The first request of a connection must be `hello`. Any other method before it fails with
`hello_required`. A second `hello` on the same connection fails with `bad_request`.

```json
{"id": 1, "method": "hello", "params": {"protocol": 1, "client": "yerminal-apps", "client_version": "0.1.0"}}
```

```json
{"id": 1, "result": {"protocol": 1, "app_version": "1.2.3", "methods": ["add_app", "list_apps"]}}
```

- `client` is shown to the user in the approval window.
- `methods` lists every method this build serves, sorted (`hello` itself is not listed). Use it to
  detect features; do not call a method that is not listed.
- The protocol version is `1`. If `protocol` differs, the reply is `protocol_mismatch` and the
  server closes the connection:

```json
{"id": 1, "error": {"code": "protocol_mismatch", "message": "...", "update": "mcp", "protocol": 1}}
```

`update` says which side to update: `"yerminal"` when the client's protocol is newer than the app's,
`"mcp"` when it is older. `protocol` is the app's version.

## Methods

### `list_apps`

Lists the apps of the dock, ready-made apps first. Params are ignored.

```json
{"id": 2, "method": "list_apps"}
```

```json
{"id": 2, "result": {"apps": [
  {"id": "terminal", "name": "Terminal", "kind": "builtin", "args": "", "exe_name": ""},
  {"id": "custom-1", "name": "Notepad", "kind": "custom", "args": "--flag", "exe_name": "notepad.exe"},
  {"id": "custom-2", "name": "Docs", "kind": "web", "args": "", "exe_name": ""}
]}}
```

`AppInfo` fields: `id`, `name`, `kind` (`builtin`, `custom` for an executable, or `web`), `args`
(one text, as stored), `exe_name` (file name only; the path is never exposed). The ids above are
illustrative.

### `add_app`

Asks the user to add an app to the dock. Params (unknown fields are rejected):

| Field | Type | Meaning |
| --- | --- | --- |
| `kind` | `"exe"` or `"web"` | Executable or web app. |
| `name` | string | Display name. For `exe` an empty name falls back to the file name. |
| `target` | string | `exe`: full path of an existing local `.exe` (remote drives are refused). `web`: an `http` or `https` address. |
| `args` | string array, optional | `exe` only; a `web` app takes none. Control characters are refused. |

```json
{"id": 3, "method": "add_app", "params": {"kind": "exe", "name": "Notepad", "target": "C:\\Windows\\notepad.exe", "args": ["notes.txt"]}}
```

```json
{"id": 3, "result": {"app": {"id": "custom-3", "name": "Notepad", "kind": "custom", "args": "notes.txt", "exe_name": "notepad.exe"}}}
```

The reply comes only after the user has answered (see below), so allow a read timeout above 60
seconds. Nothing is started by `add_app`: approval only saves the entry.

### `design_get_round`

Params: `project` (absolute path), `n` (optional round number; default the newest open round).
Answers `{"round": {...}}`, and `"skill_name"` (string) next to it when the project has a UI design
skill attached. Without `skill_name` there is no skill. Fails with `not_found` when there is no such
round.

### `design_get_skill`

Params: `project` (absolute path; unknown fields are rejected). Answers the UI design skill of the
project, `{"name": "...", "content": "..."}`, or `null` when none is attached. `content` is the
skill text, or the contents of the skill file read at call time. A file over 64 KB (or not UTF-8
text) fails with `bad_request`; a missing file fails with `not_found`.

```json
{"id": 4, "method": "design_get_skill", "params": {"project": "C:\\work\\app"}}
```

```json
{"id": 4, "result": {"name": "Brand", "content": "Use 8px spacing."}}
```

## Approval flow

1. yerminal validates the params and checks for a duplicate. Failures answer immediately.
2. yerminal opens a small always-on-top approval window that shows the kind, name, target,
   arguments and the `client` name from `hello`.
3. The user approves or cancels. Closing the window counts as cancelling.
4. On approval the entry is saved and returned. On cancel, or after 60 seconds without an answer,
   the call fails with `rejected`.

Only one request waits at a time; a second one gets `busy` at once. Nothing is executed during
approval, and a late click after the timeout cannot approve the request.

## Error codes

| Code | When | Extra fields |
| --- | --- | --- |
| `bad_request` | Line is not valid JSON, is not an object, lacks `id` or `method`, params have the wrong shape or fail validation, or `hello` was sent twice. | |
| `unknown_method` | No method with that name is registered. | |
| `hello_required` | A method other than `hello` came before the handshake. | |
| `protocol_mismatch` | Client protocol differs from the app's. The connection is closed. | `update` (`yerminal` or `mcp`), `protocol` |
| `line_too_long` | Line exceeds 64 KiB. The connection is closed. | |
| `internal_error` | The method failed inside yerminal (including a panic or an approval window that could not open). The connection stays open. | |
| `unsupported_platform` | `add_app` on a platform other than Windows. | |
| `busy` | Another `add_app` is waiting for approval. Retry later. | |
| `rejected` | The user cancelled or closed the window, or nobody answered in time. | `reason`: `cancelled` or `timeout` |
| `duplicate` | The same executable or the same address is already in the list. | |

Clients should treat an unknown `code` as a generic failure.

## Versioning and compatibility

- The protocol version (`1`) is raised only for a breaking change: the wire format or the meaning
  of an existing method or error code.
- Adding a method, an optional param, a result field or an error code does not raise it. Clients
  must ignore unknown result fields and discover methods through `hello.methods`.
- On `protocol_mismatch`, show the user which side to update (`update`) and do not retry.

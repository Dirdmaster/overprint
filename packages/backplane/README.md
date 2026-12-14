# Overprint for Backplane

`overprint-backplane` packages Silk's prebuilt editor, artwork/MCP behaviour,
sidecar storage, session ownership, export resources and agent skill. Backplane
provides authenticated project access, its KiCad IPC connection and guarded
browser, process and network capabilities.

Consumers use an exact Cargo dependency and commit the lockfile:

```toml
[dependencies]
overprint-backplane = "=0.1.0"
```

The qualified Rust baseline is 1.95. The Cargo archive includes its browser assets. Consuming it requires no Bun,
Node.js, separate Overprint checkout or build-time downloads. The private
`@overprint/backplane` workspace package coordinates release versions; it is not
an npm distribution.

## Host interface

Use `resources::check_host_protocol` before registering the integration.
`resources::assets` and `resources::authenticated` derive their inventory from
the same manifest, keeping served modules and native request policy together.
Backplane supplies its theme-token stylesheet at `/overprint-pane/theme.css`.

The host adapters in `host` retain control of project access, sandboxed native
exports, plugin/font transport and isolated browser execution. `commands` runs
the same packaged editor in a visible pane or through Backplane's existing
browser helper. No additional persistent daemon is installed. The packaged tool
definitions are shared by MCP registration and the background executor.

Runtime requirements depend on the requested operation:

- Closed-pane artwork commands need Backplane's browser helper and installed
  Chrome/Chromium. An open pane executes commands in its own editor.
- Native STEP/model and fabrication export needs the supported KiCad/Python
  runtime supplied by Backplane. These runtimes are not part of this crate.
- New Google Fonts text needs the operator's runtime API key and network access.
  Existing frozen text outlines continue to display and export offline.

No font files, credentials, private PCB files or operator settings are packaged.
The native exporter uses private source copies and does not save the board.
Manufacturing output still requires fabricator review and physical validation.

## Produce the Cargo archive

From an installed Overprint source checkout:

```sh
bun install --frozen-lockfile
bun run --cwd packages/backplane build
bun run --cwd packages/backplane test
bun run --cwd packages/backplane package
```

The package command builds the editor, verifies all resource hashes and versions,
and runs `cargo package --offline` including its clean archive build check. Its
output directory contains the `.crate`, `manifest.json` and `SHA256SUMS`.
`--output /absolute/output/directory` selects another directory. For a previously
built distribution use `--skip-build`; stale or modified resources are refused.
`--no-verify` is for inventory-only test fixtures and omits Cargo's compile check.
Nothing is published by these commands.

A source checkout must run the producer build before Cargo compilation because
its generated bundle, manifest and embedding table are intentionally ignored by
Git. Published Cargo archives contain those completed files.

Changesets versions `@overprint/backplane`; `version:packages` updates the Cargo
version to match. Rebuild and qualify the archive after versioning. Releases
must verify the packaged consumer and open/closed-pane MCP paths before registry
publication. A routine consumer update changes the version and lockfile only;
a host-protocol change also requires an explicit adapter update.

The manifest records crate/editor versions, host protocol and SHA-256/size/MIME
for every resource. `LICENSE` covers Overprint, `LICENSE.backplane` retains the
extracted Backplane code's MIT notice, and `assets/notices.txt` includes browser
runtime notices. `native/LICENSE` covers the original exporter code.

`verify-backplane.yml` defines a separate CI check for the crate, distribution
inventory and dependency-only upgrade fixture. It has read-only permissions and
publishes no artifacts or packages. Its hosted execution remains separate from
local validation.

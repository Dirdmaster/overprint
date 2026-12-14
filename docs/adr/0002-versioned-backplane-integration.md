# Distribute the Backplane integration as a versioned Rust crate

Status: accepted for the Backplane package extraction.

## Context

Silk previously required Backplane to copy editor assets, MCP/session/storage logic, an agent skill and native export resources. Updating Overprint also required a sibling source checkout and a compatibility patch. Resource allowlists could drift from the modules actually served, and fixes to artwork behavior were spread between repositories.

## Decision

Maintain `overprint-backplane` in Overprint. Its Cargo distribution includes the prebuilt editor, bridge, resource manifest, tool definitions, skill, native helper resources and portable artwork/session/export orchestration. Build these producer assets before creating the Cargo package. Consumers compile the packaged resources directly, without Bun, a sibling checkout or build-time downloads.

Backplane supplies host capabilities for authenticated project access, canonical hardware roots, review/copy restrictions, KiCad IPC, bounded process/network execution and viewer mounting. The crate does not depend on Backplane's binary crate. It reuses Backplane's existing browser helper for closed-pane commands. The helper checks the bounded execution envelope; the crate and packaged executor own the supported artwork command inventory.

A single resource manifest drives served editor resources and native request policy. An explicit host protocol describes compatibility. Backplane pins the crate version and commits its Cargo lockfile. Compatible updates preserve artwork and frozen text; a host protocol change requires an adapter update and must fail clearly when unsupported.

The generic JavaScript editor remains a separate package. Its compatibility with the Backplane bridge is established by building and testing the complete Cargo distribution. Changesets coordinates producer versions. Registry publication is an explicit release action; creating a local archive never publishes it.

No font files, API keys, private boards or operator settings enter the distribution. Python/KiCad runtime dependencies remain host requirements where native export or assembled model fallback needs them.

## Alternatives

An assets-only crate removes the JavaScript build requirement but leaves session and MCP fixes in Backplane. A crate depending directly on Backplane's hub creates a dependency cycle and ties releases to its internal implementation. A runtime download hides version selection and makes offline builds unreliable.

## Consequences

Routine compatible Silk updates can change only Backplane's dependency version and lockfile. Host capability or UI changes still require Backplane code changes. The producer must verify the exact packed artifact, resource closure, licenses, protocol compatibility and data preservation before release. Cargo packaging increases artifact size because the tested editor is included. Local source builds must prepare generated assets; consumers of the Cargo distribution do not.

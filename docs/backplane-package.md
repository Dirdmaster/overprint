# Backplane package

`overprint-backplane` packages Silk's editor and integration behavior for the Rust Backplane host. Its source lives in `packages/backplane`; the generic JavaScript editor remains `@overprint/editor`.

The first release is being qualified locally. A package archive is not a public registry release.

## Producer workflow

Build the generic editor and the Backplane distribution, run the package checks, then create the `.crate` archive with its manifest and SHA256 checksum using the package's build/package commands. The complete artifact must contain its JavaScript modules, native Python resources, tool definitions, skill and notices. Its inventory rejects missing modules, credential-shaped literals, private home paths and font files.

The Cargo consumer needs no JavaScript build toolchain. Package construction happens in the Overprint release workflow. Neither Cargo compilation nor installation downloads an editor or invokes Bun.

Use Changesets to version `@overprint/backplane`; the version tooling synchronizes the Cargo version. The generated manifest records the crate version, editor version and host protocol. Rebuild the distribution after versioning. Review the exact archive and checksum before publishing.

## Backplane consumer

Backplane uses an exact Cargo dependency:

```toml
[dependencies]
overprint-backplane = "=0.1.0"
```

Commit `Cargo.lock` with the dependency change. Routine compatible updates require only that version and lockfile. A host protocol change needs a corresponding adapter update. Backplane has separate hub and desktop Cargo workspaces; its `scripts/bump-silk.py VERSION` command updates both pins and both lockfiles together and rolls back if either resolution fails.

Backplane retains authentication, project/thread resolution, canonical board selection, read-only review and copied-hub restrictions, native KiCad IPC, process/network guards and client mounting. The package owns artwork commands, storage/revision checks, session leases, resource inventory and exporter orchestration. Board geometry continues to belong to KiCad.

Closed-pane commands reuse the existing Backplane browser helper and an installed supported Chromium runtime. Native export/model fallback still requires the host's supported KiCad/Python installation. These runtime requirements are separate from compiling the crate. The package adds no daemon.

New Google Fonts text uses an operator key supplied at runtime through `BACKPLANE_GOOGLE_FONTS_API_KEY`. Do not commit a key or include it in the archive. Existing frozen outlines remain viewable and exportable without fetching their font again.

## Before publication

Verify the extracted Cargo archive rather than only a path dependency. Run the package test suite and a two-version consumer upgrade; check that the consumer source and saved PCB/artwork remain unchanged while only `Cargo.toml` and `Cargo.lock` change. Then qualify the integrated host through actual MCP with an open pane, a closed pane and unsaved native KiCad geometry.

Local qualification can use a private registry stand-in and cached dependencies. The upgrade script accepts `--fetch` to prepare every target-platform dependency from the packed archive before its offline checks, including on a clean CI worker. Keep its source-replacement configuration outside the repository. This proves package consumption without uploading anything; it does not prove registry publication or physical fabrication acceptance.

### Local qualification commands

```sh
bun run --cwd packages/backplane build
bun run --cwd packages/backplane test
bun run --cwd packages/backplane package
node scripts/test-backplane-upgrade.mjs /path/to/overprint-backplane-0.1.0.crate /path/to/fresh/scratch --fetch
node scripts/test-backplane-browser-upgrade.mjs /path/to/fresh/scratch
```

The browser proof restores SVG artwork and previously saved outlined Google Fonts text through both packed versions with font/network access blocked. It compares both sides' PNG output and saved metadata. This validates frozen-text compatibility without packaging a font or requiring an operator key. The Cargo proof checks the actual archive checksum recorded in the consumer lockfile and preserves PCB/artwork bytes.

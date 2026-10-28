# Backplane integration

This local patch series embeds the real Overprint SDK in Backplane v0.12.3. It provides live and closed-tab AI artwork editing, real PNG previews, native manufacturing ZIP export, paired unsaved KiCad snapshots, placement guides, conflict backups and responsive desktop/mobile-web controls. Native PCB files remain read only.

## Apply and build

```sh
git clone https://github.com/i2cjak/Backplane.git backplane
cd backplane
git checkout -b feat/backplane-integration 82e17d2a08a899ba3221c18c5c71674c2ace544f
git am /absolute/path/to/overprint/integrations/backplane/backplane-overprint.patch
node scripts/prepare-overprint.mjs --archive /absolute/path/to/overprint-source.tar.gz
scripts/build.sh
```

The local handoff includes the exact SDK source archive because its commits have not been published. The lock verifies both its SHA-256 and Git commit. Published pins can be fetched by preparation without an archive. A built development checkout can be selected with `OVERPRINT_SOURCE`. The patch's `docs/overprint-build.md` documents frozen dependencies, licensed offline fonts, build provenance, browser preflight and CI configuration.

Chrome/Chromium is required for background editing; KiCad 10's `pcbnew` Python is required for native fabrication export. Missing dependencies produce explicit errors. Board editing never downloads a browser or installs packages.

## Use it

Ask in the project thread with or without an open Overprint tab. AI tools inspect/add/place/transform/remove graphics, atomically replace SVGs, recolour, edit text/layers/background and return a rendered PNG for review. Live operations share the visible controller; background sessions save the existing sidecar but do not retain Undo between requests.

Every AI command checks source/artwork freshness. Clean views reload newer artwork; dirty conflicts retain local changes and expose **Back up & reopen**. **Refresh PCB** preserves millimetre positions, with confirmation for changed bounds and clearance review afterward. Move the PCB and matching `.overprint` together when transferring between thread worktrees.

**Manufacturing ZIP** exports native files from an isolated source copy and combines them with current artwork, guarded against source or artwork changes. **Sync KiCad snapshot** uses the plugin's paired loopback service for unsaved geometry, persists credential-free provenance and never saves the native PCB. Bundled Geist regular/bold works offline; a host Google Fonts key optionally enables the wider catalogue.

## Verification

- SDK build/typecheck, eight unit tests and 56 browser tests passed.
- All 19 isolated Backplane workflows passed, including live/background rich edits and image blocks, native ZIPs, paired snapshot/reopen, conflict backups, board bounds changes and mobile touch save/reconnect at 390/768 pixels.
- 41 storage, broker, native, packaging, archive, store-promotion and fail-closed verdict checks passed. Four actual KiCad plugin export tests passed.
- A clean build from the exact source archive passed. The helper's local Chrome/PNG probe and input validation passed.
- Sidebar cache inputs were requalified with draft and actual Overprint full-output comparisons; the build guard remains enabled.
- The actual orange coupon exported seven Gerbers, two drills and colour/registration files while native PCB and saved artwork bytes stayed unchanged. Private boards/artifacts are excluded from this patch.

These counts describe the completed local runs. CI definitions cover hosted platform checks, but those hosted jobs and physical-phone/native-mobile parity have not been executed here. Physical print acceptance and fabricator review remain necessary.

The upstream proof parser was repaired. One specifically approved running-post law correction was committed; further existing worktree/plane law mismatches have separate review drafts. Full proof success is not claimed. See the patch's `docs/overprint.md` for boundaries and the isolated test runner.

All commits and handoff artifacts are local. The provisional branch has no public issue/PR/release, and this handoff publishes nothing.

Keyboard follow-up: the pinned SDK now handles shortcuts within embedded roots so Backplane can contain events without blocking Delete/Backspace, undo/redo, tool switching, Hand or Escape. The new SDK passed 57 browser tests and eight unit tests. Six Backplane workflows passed with this bundle (keyboard, save/reopen, conflict recovery, board switching and two mobile layouts); the full 19-workflow qualification above predates this fix. The running local app uses this bundle.

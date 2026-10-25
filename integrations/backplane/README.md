# Backplane integration

This patch series embeds the real `@overprint/editor` in Backplane's desktop/web workspace. It adds a PCB picker, SVG/paint/shape editing, portable sidecar saves, download, conflict recovery and safe refresh. KiCad PCB files remain read only.

Apply the five Backplane commits to the official v0.12.3 source:

```sh
git clone https://github.com/i2cjak/Backplane.git backplane
cd backplane
git checkout -b feat/backplane-integration 82e17d2a08a899ba3221c18c5c71674c2ace544f
git am /absolute/path/to/overprint/integrations/backplane/backplane-overprint.patch
```

Build this Overprint checkout's editor first, then follow Backplane's normal toolchain instructions with `OVERPRINT_SOURCE` set to the absolute Overprint checkout. The patch adds `docs/overprint.md` with build commands, verification and current boundaries. Bend 2.0.36 was used for this milestone.

## Local verification

- Editor package: build, typecheck and 25 browser tests passed.
- Backplane: six storage tests, pairing/auth checks, targeted web/server root checks and authenticated real-service tests passed.
- Three actual Backplane browser workflows passed: artwork import/save/reopen/reload, conflict recovery, and independent PCBs with bounds-change protection.
- The modified v0.12.3 macOS app was opened and its Overprint save was verified.
- Full upstream proof/check scripts fail parsing the late `CONTENTEQ` import in `PROOF.bend`; the unchanged v0.12.3 baseline reproduces it. These gates are not claimed as passed.

This initial desktop/web milestone excludes mobile parity, unsaved KiCad IPC snapshots and agent artwork operations. Raw PCB imports lack native Gerbers/drills, so manufacturing ZIP is disabled. New font-based text requires the font service, which this host does not configure yet. PCB refresh preserves artwork only when coordinate bounds match.

The local branch name is provisional pending an approved public issue. Nothing in this handoff publishes a branch, issue, PR or release.

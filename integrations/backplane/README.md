# Backplane integration

This patch series embeds the real `@overprint/editor` in Backplane's desktop/web workspace. It adds a PCB picker, SVG/paint/shape editing, portable sidecar saves, download, conflict recovery and safe refresh. KiCad PCB files remain read only.

Apply the Backplane patch series to the official v0.12.3 source:

```sh
git clone https://github.com/i2cjak/Backplane.git backplane
cd backplane
git checkout -b feat/backplane-integration 82e17d2a08a899ba3221c18c5c71674c2ace544f
git am /absolute/path/to/overprint/integrations/backplane/backplane-overprint.patch
```

Build this Overprint checkout's editor first, then follow Backplane's normal toolchain instructions with `OVERPRINT_SOURCE` set to the absolute Overprint checkout. The patch adds `docs/overprint.md` with build commands, verification and current boundaries. Bend 2.0.36 was used for this milestone.

## Local verification

- Editor package: build, typecheck and 28 browser tests passed.
- Backplane: 15 storage/broker tests, pairing/auth checks, targeted web/server root checks and authenticated real-service tests passed.
- Four actual Backplane browser workflows passed: artwork save/reopen, conflict recovery, independent PCBs and the live MCP Swiss flag/Undo workflow.
- 100/500 KB artwork saves and MCP command/reply round trips passed after fixing a recursive HTTP body slice.
- A real configured agent loaded the skill and added an 8 mm Swiss flag to a private copy of the current NFC board through chat. A fresh reopen verified the saved flag and unchanged original/copied PCB hashes. Private files remain outside this patch.
- The modified v0.12.3 macOS app was opened and its Overprint save was verified.
- Full upstream proof/check scripts fail parsing the late `CONTENTEQ` import in `PROOF.bend`; the unchanged v0.12.3 baseline reproduces it. These gates are not claimed as passed.

This desktop/web milestone includes live agent artwork operations through the existing thread MCP connection. It excludes mobile parity and unsaved KiCad IPC snapshots. Raw PCB imports lack native Gerbers/drills, so manufacturing ZIP is disabled. New font-based text requires the font service, which this host does not configure yet. PCB refresh preserves artwork only when coordinate bounds match.

The local branch name is provisional pending an approved public issue. Nothing in this handoff publishes a branch, issue, PR or release.

## Ask an agent to edit artwork

Open a PCB in the thread's Overprint tab and wait for **AI connected**, then ask it to add a graphic. The bundled skill explains how to inspect the document, supply the current revision, add self-contained SVG and verify the result. The tools are `overprint_inspect`, `overprint_add_svg`, `overprint_transform` and `overprint_remove`. Edits use the open editor and its normal save/Undo path. One window owns a thread/PCB connection at a time; keep that editor open while the agent works.

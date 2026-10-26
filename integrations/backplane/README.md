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

- Editor package: build, typecheck, eight unit tests and 37 browser tests passed, including cancellation during asynchronous document restore.
- Backplane: 19 storage/broker tests, pairing/auth checks, targeted web/server root checks and authenticated real-service tests passed.
- Thirteen actual Backplane browser workflows passed: save/reopen, conflicts, independent PCBs, live MCP/Undo, placement guides, closed-tab edits, opening during background work, preserving manual edits during automatic reload, and five live-session freshness regressions.
- 100/500 KB artwork saves and MCP command/reply round trips passed after fixing a recursive HTTP body slice.
- A real configured agent loaded the skill and added an 8 mm Swiss flag to a private copy of the current NFC board through chat. A fresh reopen verified the saved flag and unchanged original/copied PCB hashes. Private files remain outside this patch.
- The original 5 mm Swiss flag request completed through a real agent chat on a private 555 timer board with the tab closed. A fresh reopen verified exactly one flag and an unchanged native PCB hash.
- The modified v0.12.3 macOS app was opened and its Overprint save was verified. Hub and background helper SIGTERM/SIGINT cleanup checks passed.
- Full upstream proof/check scripts fail parsing the late `CONTENTEQ` import in `PROOF.bend`; the unchanged v0.12.3 baseline reproduces it. These gates are not claimed as passed.

This desktop/web milestone includes live agent artwork operations through the existing thread MCP connection. It excludes mobile parity and unsaved KiCad IPC snapshots. Raw PCB imports lack native Gerbers/drills, so manufacturing ZIP is disabled. New font-based text requires the font service, which this host does not configure yet. PCB refresh preserves artwork only when coordinate bounds match.

The local branch name is provisional pending an approved public issue. Nothing in this handoff publishes a branch, issue, PR or release.

## Ask an agent to edit artwork

Ask in the project thread, with or without the Overprint tab open. The bundled skill explains how to inspect the document, supply the current revision, add self-contained SVG and verify the saved result. The tools are `overprint_inspect`, `overprint_add_svg`, `overprint_transform`, `overprint_remove` and `overprint_place`.

A connected editor receives edits live with normal Undo. Otherwise the hub runs a disposable local background editor and saves the existing sidecar. Background requests do not retain Undo across sessions. Every live AI operation checks current saved artwork and PCB hashes. Newer artwork automatically reloads into a clean editor and invalidates older AI revision tokens. Unsaved or concurrent local edits are preserved and reported as a conflict instead of returning stale successful inspection. A changed PCB requires explicit refresh. Saves retain their final source/revision conflict checks. Existing desktop/browser windows need one reload to receive this client update.

Background editing requires installed Chrome (or `BACKPLANE_CHROME`) and the rebuilt bundled `backplane-browser` helper. It sends no board data outside the hub. Requests are bounded to 30 seconds, four concurrent documents and one operation per thread/PCB. Inspect before retrying a timeout.

## Place artwork by reference

The Backplane editor starts with the labelled grid visible. Ask “Centre the flag in C4 on the back”, “Place it inside B3:D5”, or use **Regions & scale** to drag and name a region, then ask “Place the logo inside Logo area”. Cell labels follow the viewed side; the agent receives those same cells, millimetre rectangles, named regions and bounded outline/hole geometry. Guide settings travel with the portable document and never become manufacturing artwork.

A single cell chooses a centre. A range or named region additionally requires the rotated graphic to fit. This rectangular check does not prove clearance from holes, pads or irregular outlines. Grid changes invalidate earlier revision tokens. A real chat moved the NFC-copy flag to C4, and a fresh reopen verified its saved 8 mm size and unchanged original/copied PCB hashes.

## Backplane appearance

The integration maps the SDK palette and font to Backplane's live theme variables, with square controls, a compact toolbar and a docked inspector. Light and dark modes were checked on the real-board copy, including computed theme/font styles and saved artwork reopening. These are host-level choices; standalone Overprint keeps its existing appearance.

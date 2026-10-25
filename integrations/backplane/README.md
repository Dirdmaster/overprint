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

- Editor package: build, typecheck, eight unit tests and the browser suite passed; eight focused placement regressions also passed after review fixes.
- Backplane: 17 storage/broker tests, pairing/auth checks, targeted web/server root checks and authenticated real-service tests passed.
- Five actual Backplane browser workflows passed: artwork save/reopen, conflict recovery, independent PCBs the live MCP Swiss flag/Undo workflow, and front/back grid and named-region placement.
- 100/500 KB artwork saves and MCP command/reply round trips passed after fixing a recursive HTTP body slice.
- A real configured agent loaded the skill and added an 8 mm Swiss flag to a private copy of the current NFC board through chat. A fresh reopen verified the saved flag and unchanged original/copied PCB hashes. Private files remain outside this patch.
- The modified v0.12.3 macOS app was opened and its Overprint save was verified.
- Full upstream proof/check scripts fail parsing the late `CONTENTEQ` import in `PROOF.bend`; the unchanged v0.12.3 baseline reproduces it. These gates are not claimed as passed.

This desktop/web milestone includes live agent artwork operations through the existing thread MCP connection. It excludes mobile parity and unsaved KiCad IPC snapshots. Raw PCB imports lack native Gerbers/drills, so manufacturing ZIP is disabled. New font-based text requires the font service, which this host does not configure yet. PCB refresh preserves artwork only when coordinate bounds match.

The local branch name is provisional pending an approved public issue. Nothing in this handoff publishes a branch, issue, PR or release.

## Ask an agent to edit artwork

Open a PCB in the thread's Overprint tab and wait for **AI connected**, then ask it to add a graphic. The bundled skill explains how to inspect the document, supply the current revision, add self-contained SVG and verify the result. The tools are `overprint_inspect`, `overprint_add_svg`, `overprint_transform`, `overprint_remove` and `overprint_place`. Edits use the open editor and its normal save/Undo path. One window owns a thread/PCB connection at a time; keep that editor open while the agent works.

## Place artwork by reference

The Backplane editor starts with the labelled grid visible. Ask “Centre the flag in C4 on the back”, “Place it inside B3:D5”, or use **Regions & scale** to drag and name a region, then ask “Place the logo inside Logo area”. Cell labels follow the viewed side; the agent receives those same cells, millimetre rectangles, named regions and bounded outline/hole geometry. Guide settings travel with the portable document and never become manufacturing artwork.

A single cell chooses a centre. A range or named region additionally requires the rotated graphic to fit. This rectangular check does not prove clearance from holes, pads or irregular outlines. Grid changes invalidate earlier revision tokens. A real chat moved the NFC-copy flag to C4, and a fresh reopen verified its saved 8 mm size and unchanged original/copied PCB hashes.

## Backplane appearance

The integration maps the SDK palette and font to Backplane's live theme variables, with square controls, a compact toolbar and a docked inspector. Light and dark modes were checked on the real-board copy, including computed theme/font styles and saved artwork reopening. These are host-level choices; standalone Overprint keeps its existing appearance.

## Printed colour and surface preview

Board properties now separate printed colour (over white solder mask) from the local **3D surface finish** selector. **Matte black** selects neutral black and a matte preview; the earlier green-black colour is retained. Matte/gloss is illustrative view state and never selects a manufacturing finish or changes saved artwork by itself. The updated SDK passed 38 browser tests, including isolated finish state and a visible 3D material change without a document change.

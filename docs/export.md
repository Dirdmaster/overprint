# Export behavior and limits

The preview background is **printed ink over white solder mask**. Export combines it with visible KiCad silkscreen and artwork, then removes board holes and exposed-pad openings.

Hiding native silkscreen removes it from the export. When the color image contains native silkscreen, the ZIP keeps an empty conventional silkscreen layer on that side so a separate black print pass cannot cover the artwork. Copper, mask, and outline keep their KiCad geometry with compatibility metadata. Drill file contents stay the same.

ENIG Live Paint adds a solder-mask opening for each gold region and clears the color file above it. In clear space, Overprint also adds isolated decorative copper. When one continuous native copper region fully covers the painted shape, it opens the mask over that copper without adding copper for that shape. Partial copper overlaps are rejected. Enclosed cutouts stay mask-covered, without added copper. Overprint checks 0.25 mm clearance from board edges, holes, mask openings and other gold regions, plus existing copper clearance where it adds decorative copper. Select ENIG as the surface finish at JLCPCB; finish applies to all exposed copper, including ordinary pads. Extra exposed gold area may affect pricing. [JLCPCB describes the exposed-copper finish](https://jlcpcb.com/blog/basic-design-of-solder-mask) and [ENIG area charges](https://jlcpcb.com/help/article/in-what-cases-will-there-be-charged-extra).

Rear color PNGs face the back of the board, including pad and hole cutouts. The rear SVG reflects each image into native PCB coordinates and reflects the whole group back into the rear print orientation, following EasyEDA Pro. Inspect both sides in JLCPCB's Gerber Viewer.

## Panels

Choose **New panel** from Projects or **Create panel** in the editor. Select saved Overprint projects. Their PCB geometry is enough for preview; manufacturing export uses existing Gerbers and drills or generates them from the retained original PCB. Older projects without either can select their original PCB on the panel page while keeping artwork. A single design uses a rows-and-columns grid. Mixed panels pack the requested quantities automatically, preserving each board’s orientation. The search fills available space beside taller boards and compares bounded candidate layouts to reduce full-frame area. Older mixed panels are repacked when opened; pinned source revisions and artwork are retained.

![Full-frame panel with V-cut lines and rail fiducials](screenshots/panel-builder.png)

The builder checks the copper layer count and offers an optional confirmation of the other fabrication settings for mixed designs. It supports two- and four-layer boards, up to 36 copies and ten designs. It adds 5 mm rails and routed gaps from 2 to 5 mm, with at least two breakaway connections per board. Each perforated edge has five 0.60 mm nonplated holes with 0.95 mm center spacing (0.35 mm between hole edges on a straight edge). Copper/drill clearance and generated-feature findings are advisory. Geometry findings appear in the preview; full source-clearance findings appear after export and in PANEL_WARNINGS.txt inside the ZIP, and do not disable Download or Send. Color ink stays within the original boards.

Set **Routing radius** to round inside corners in the routed profile. Panel routes use at least 0.5 mm inside radii, including legacy saved values of zero. A 1 mm radius models a 2 mm cutter. Both generators check the final profile against the selected circular cutter (at least 1 mm diameter; preferably 1.6 mm for V-cut pockets) with 0.02 mm geometric tolerance and report unreachable panel pockets or notches as exportable warnings. This is an explicit tooling assumption, not confirmation of the manufacturer’s chosen cutter or complete DFM approval. Existing enclosed PCB cutouts retain their source geometry and are excluded from this panel-routing check because they may use separate tooling.

Use **Rail fiducials** to add three 1 mm copper dots with 2 mm solder-mask openings on the front, back, or both sides. The marks sit on the frame. Use 8 mm or wider rails to center them across the rail width and offset one mark for orientation.

The preview updates as you edit and shows the generated routed outline and breakaway holes. Manufacturing files and full source-clearance checks are deferred until Download or Send. Save the panel to keep its placement and pinned artwork and fabrication revisions. You can review a newer source revision before applying it. Workspace backups include saved panels and their pinned files.

Use **Choose tab edges** to place evenly spaced rows on selected sides. The sides refer to each PCB before rotation. Use **Per-copy tab edges** to override the allowed edges for individual copies. Tabs between two copies need allowed facing edges and aligned rows. Turn on **Optimize tabs** to let Overprint search for fewer bridges while keeping every board connected and requiring at least two bridges to the frame. It limits unsupported spans along the board’s bounding axes, samples clear positions on allowed edges, and favors balanced support. For unusual outlines or sensitive connector areas, use per-copy edge restrictions or set the count yourself. If a row cannot fit safely, change the edges, count, or spacing before downloading.

Choose **V-cuts with routed corners** to use straight scores with 2 mm sacrificial strips between neighboring boards. Each side of a strip has its own full-panel score; no bridges or mouse-bite drills are generated. Corner pockets prefer a 1.6 mm diameter cutter where the generated geometry fits it, extending into the strips or rails while preserving each original PCB outline and the panel size. A 1 mm cutter target is used with a visible warning when the preferred cutter does not fit. The preview and outline Gerber identify the selected target. This follows [JLCPCB’s sacrificial-strip strategy for rounded panels](https://jlcpcb.com/blog/how-to-avoid-incomplete-milling). The final pockets are checked for cutter accessibility and the scores for copper/drill clearance and 2 mm parallel spacing. Enclosed source cutouts retain their original fabrication tooling.

Each V-cut must span the entire panel and clear every source PCB interior. Mixed-size boundaries that cannot be scored safely use rounded routed slots instead; safe scored edges retain the boards without mouse bites. Automatically packed V-cut boards keep at least two edges available for full-panel scoring. Original board material and source cutouts are preserved. Unsupported old layouts may need to be repacked or changed to routed separation.

The preview and exported GKO include the same routed pockets, slots and safe full-length score lines; `V_Cuts.gbr` repeats the scores for inspection. JLCPCB’s scored-panel minimum remains 70 × 70 mm, separate from the space required for the corner routes. Add copies or enable frame padding to reach it. Mixed panels are packed with these strips automatically. Legacy zero-gap single-design panels may need to be recreated with the current grid settings. Use at least 0.6 mm board thickness and Standard Assembly when ordering assembly.

Choose **Send to JLCPCB**, then **Send ZIP** to upload the panel and open its quote. At JLCPCB, select **Panel by Customer** and **EasyEDA multi-color silkscreen**. Set the number of distinct designs for mixed panels. This workflow exports bare-board fabrication files. [JLCPCB’s full-color settings](https://jlcpcb.com/help/article/how-to-design-multi-color-silkscreen-using-easyeda) · [JLCPCB’s panel capabilities](https://jlcpcb.com/capabilities/Capab)

## Size limits

| Item | Limit |
| --- | --- |
| Color resolution | 1200 DPI |
| Single image | 8192 pixels per axis or 40 megapixels; larger boards use adjacent tiles |
| Total color image area | 256 megapixels per side |
| Saved project | 20 MB |
| JLCPCB ZIP upload | 20 MB |
| Local ZIP download | No JLC upload-size restriction |
| SVG artwork | 2 MB per graphic, 100 graphics |
| Component models | 8 MB uncompressed |
| Undo history | 50 edits, current session only |

Browser storage quotas vary. Download a `.overprint` file to keep a backup.

## Alpha limitations

- Check both sides in JLCPCB’s **Gerber Viewer** before ordering. Its ordinary quote preview does not show the colors.
- Physical colors, registration, rear-side printing and JLCPCB’s handling of tiled exports still need validation.
- JLCPCB’s upload and color-file interfaces are undocumented and may change.
- Live Paint supports closed native regions, filled SVG shapes and compound-path cutouts. It does not subdivide intersecting paths, paint clipped/masked SVGs, or flood-fill raster images. See [Live Paint](live-paint.md).
- Assembled preview requires WebGL. Model failures leave the 2D editor available.
- Native plugin testing has focused on macOS with KiCad 10. Windows and Linux still need testing.

### Local KiKit adapter

Choose **KiKit (local)** under **Panel generator** to build the substrate, tabs and cuts with the installed KiKit library. Overprint sends the PCB outline and placements pinned in each saved project to its local server. Native preview does not load browser Python or parse and merge the source Gerbers. Original KiCad PCB files are not needed. The KiKit sheet and scores pass through the same final corner-routing and validation step for the live preview, drill output and outline Gerbers; artwork remains in Overprint's existing full-color pipeline.

This requires the local standalone/dev server and a Python interpreter that can import both `pcbnew` and `kikit`. On macOS, Overprint detects KiCad's bundled Python. Set `NUXT_KIKIT_PYTHON` before starting Overprint to choose another environment. The native adapter is unavailable on the Cloudflare-hosted app; selecting it there reports an error rather than substituting a different generator. Native jobs have request/output limits, a 30-second timeout and cancellation. No files are sent to KiKit's maintainers or another service.

Run real-engine integration checks with `OVERPRINT_KIKIT_TEST_PYTHON` set to that interpreter. Ordinary CI runs the browser engine and transport checks without requiring a system KiCad installation.

All panels use a **full frame on all four sides**, with adjustable frame width. This applies to both generators, both separation modes, and exports. Saved frameless or two-rail layouts reopen with a full frame while preserving their PCB placements and rotations. Use **Tabs per facing edge** for KiKit's fixed tab placement; its positions are checked against saved copper and drills. Generated-feature conflicts are reported as warnings; the requested output remains available. Source slots, holes and corner reliefs are restored after KiKit's milling fillets. Mouse-bite centers sit 0.28 mm outside the source outline in the sacrificial tabs, matching browser panels; the 0.60 mm holes overlap the finished edge by only 0.02 mm. Native hole centers inside a source PCB are reported as warnings.

Minimum-size padding is optional for KiKit panels. A smaller V-cut layout shows a minimum-size warning while Download/Send remain available. Mouse-bite panels do not need that V-cut minimum. Frame width, padding and engine settings survive save, reopen and workspace backups.

The native adapter has been exercised with KiKit 1.7.2 and KiCad 10. Hosted-browser use through a local KiCad plugin bridge is not implemented; native generation currently requires local Overprint. Existing panels keep the browser generator unless KiKit is explicitly selected.

### Testing from another computer

Use HTTPS for a network preview. Plain HTTP on a LAN IP is not a secure browser context, so browser UUID and encryption APIs are unavailable. Merely exposing the dev port does not make project editing and color export work remotely.

A trusted HTTPS proxy can forward to the standalone server on loopback. Set `NUXT_KIKIT_TRUSTED_ORIGIN` to the exact HTTPS origin before starting that server. KiKit still requires a loopback peer and rejects other browser origins or direct remote requests, even when the caller spoofs the configured hostname. This setting does not expose KiKit on the hosted Cloudflare app. Keep the backend loopback-bound when using a private preview proxy.

New panels prefer KiKit when its capability check succeeds; otherwise they use the browser generator. Saved panels retain their original generator, including legacy browser panels with no engine field. The preview and its dimensions appear only after generation returns actual geometry. Pending or failed jobs cannot display a synthetic frame or enable Download/Send.

Download and Send generate manufacturing files from the displayed geometry snapshot, preserving the outline, mouse bites, scores and fiducials without running KiKit again. Successful ZIPs are cached for that snapshot; changing settings or applying a source revision creates a new snapshot. Packaging failures leave the geometry visible and can be retried. Full source-clearance findings appear after packaging and are included in the ZIP.

The browser generator still uses browser Python for its geometry preview, but defers panel Gerber and drill writing until export. Once needed, the panel builder reuses its loaded Python runtime and up to ten validated source fabrication datasets. Prepared files and board bounds form the cache key, so copper/mask edits and PCB revisions still trigger validation. Leaving the builder releases the runtime. Obsolete native requests are cancelled; a blocked synchronous CAM job is interrupted and the latest pending settings are retried.

### Advisory findings and generation errors

Manufacturing findings do not gate generated panel exports. Copper/drill edge clearance, score clearance and spacing, cutter access, KiKit diagnostics and manufacturer panel dimensions are shown as warnings and included in `PANEL_WARNINGS.txt`. Mixed-board fabrication confirmation is optional. The copper-edge check uses its stated 0.25 mm distance, without an extra hidden margin.

Missing or unreadable fabrication data, resource limits, incompatible layer formats and failures to construct or serialize the requested geometry still report their actual generation error. Overprint does not substitute invented manufacturing files. Downloading a ZIP has no JLC upload-size restriction; the separate Send service retains its upload limit.

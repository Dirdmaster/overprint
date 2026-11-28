# Export behavior and limits

The preview background is **printed ink over white solder mask**. Export combines it with visible KiCad silkscreen and artwork, then removes board holes and exposed-pad openings.

Hiding native silkscreen removes it from the export. When the color image contains native silkscreen, the ZIP keeps an empty conventional silkscreen layer on that side so a separate black print pass cannot cover the artwork. Copper, mask, and outline keep their KiCad geometry with compatibility metadata. Drill file contents stay the same.

ENIG Live Paint adds a solder-mask opening for each gold region and clears the color file above it. In clear space, Overprint also adds isolated decorative copper. When one continuous native copper region fully covers the painted shape, it opens the mask over that copper without adding copper for that shape. Partial copper overlaps are rejected. Enclosed cutouts stay mask-covered, without added copper. Overprint checks 0.25 mm clearance from board edges, holes, mask openings and other gold regions, plus existing copper clearance where it adds decorative copper. Select ENIG as the surface finish at JLCPCB; finish applies to all exposed copper, including ordinary pads. Extra exposed gold area may affect pricing. [JLCPCB describes the exposed-copper finish](https://jlcpcb.com/blog/basic-design-of-solder-mask) and [ENIG area charges](https://jlcpcb.com/help/article/in-what-cases-will-there-be-charged-extra).

Rear color PNGs face the back of the board, including pad and hole cutouts. The rear SVG reflects each image into native PCB coordinates and reflects the whole group back into the rear print orientation, following EasyEDA Pro. Inspect both sides in JLCPCB's Gerber Viewer.

## Panels

Choose **New panel** from Projects or **Create panel** in the editor. Select saved Overprint projects that include Gerbers and drills. A single design uses a rows-and-columns grid. Mixed panels let you set each design’s quantity and adjust the position or quarter-turn rotation of each copy.

The builder checks the copper layer count and asks you to confirm the other fabrication settings for mixed designs. It supports two- and four-layer boards, up to 36 copies and ten designs. It adds 5 mm rails and routed gaps from 2 to 5 mm, with at least two breakaway connections per board. Each perforated edge has five 0.60 mm nonplated holes with 0.95 mm center spacing (0.35 mm between hole edges on a straight edge). Clearance checks may reject boards with copper, drilled features, or unsafe tab positions at a routed edge. Color ink stays within the original boards.

Set **Routing radius** to round inside corners in the routed profile. Panel routes use at least 0.5 mm inside radii, including legacy saved values of zero. A 1 mm radius models a 2 mm cutter. Both generators check the final profile against the selected circular cutter (at least 1 mm diameter; 1 mm for V-cut pockets) with 0.02 mm geometric tolerance and reject unreachable panel pockets or notches before preview/export. This is an explicit tooling assumption, not confirmation of the manufacturer’s chosen cutter or complete DFM approval. Existing enclosed PCB cutouts retain their source geometry and are excluded from this panel-routing check because they may use separate tooling.

Use **Rail fiducials** to add three 1 mm copper dots with 2 mm solder-mask openings on the front, back, or both sides. The marks sit on the frame. Use 8 mm or wider rails to center them across the rail width and offset one mark for orientation.

The preview updates as you edit and shows the routed outline and breakaway holes once the fabrication check passes. Save the panel to keep its placement and pinned artwork and fabrication revisions. You can review a newer source revision before applying it. Workspace backups include saved panels and their pinned files.

Use **Choose tab edges** to place evenly spaced rows on selected sides. The sides refer to each PCB before rotation. Use **Adjust placements** to override the allowed edges for individual copies. Tabs between two copies need allowed facing edges and aligned rows. Turn on **Optimize tabs** to let Overprint search for fewer bridges while keeping every board connected and requiring at least two bridges to the frame. It limits unsupported spans along the board’s bounding axes, samples clear positions on allowed edges, and favors balanced support. For unusual outlines or sensitive connector areas, use per-copy edge restrictions or set the count yourself. If a row cannot fit safely, change the edges, count, or spacing before downloading.

Choose **V-cuts with routed corners** to use straight scores with 2 mm sacrificial strips between neighboring boards. Each side of a strip has its own full-panel score; no bridges or mouse-bite drills are generated. Corner pockets are routed with a 1 mm diameter cutter, extending into the strips or rails as needed while preserving each original PCB outline. This follows [JLCPCB’s sacrificial-strip strategy for rounded panels](https://jlcpcb.com/blog/how-to-avoid-incomplete-milling). The final pockets are checked for cutter accessibility and the scores for copper/drill clearance and 2 mm parallel spacing. Enclosed source cutouts retain their original fabrication tooling.

The preview and exported GKO include the same routed pockets and full-length score lines; `V_Cuts.gbr` repeats the scores for inspection. JLCPCB’s scored-panel minimum remains 70 × 70 mm, separate from the space required for the corner routes. Add copies or enable frame padding to reach it. Existing manually placed zero-gap panels may need **Auto-layout** under **Adjust placements** to make room for strips. Use at least 0.6 mm board thickness and Standard Assembly when ordering assembly.

Choose **Send to JLCPCB**, then **Send ZIP** to upload the panel and open its quote. At JLCPCB, select **Panel by Customer** and **EasyEDA multi-color silkscreen**. Set the number of distinct designs for mixed panels. This workflow exports bare-board fabrication files. [JLCPCB’s full-color settings](https://jlcpcb.com/help/article/how-to-design-multi-color-silkscreen-using-easyeda) · [JLCPCB’s panel capabilities](https://jlcpcb.com/capabilities/Capab)

## Size limits

| Item | Limit |
| --- | --- |
| Color resolution | 1200 DPI |
| Single image | 8192 pixels per axis or 40 megapixels; larger boards use adjacent tiles |
| Total color image area | 256 megapixels per side |
| Manufacturing ZIP / saved project | 20 MB each |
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

Choose **KiKit (local)** under **Panel generator** to build the substrate, tabs and cuts with the installed KiKit library. Overprint reads the native fabrication outlines already pinned in each saved project and sends only their placed geometry to its local server. Original KiCad PCB files are not needed. The KiKit sheet and scores pass through the same final corner-routing and validation step for the live preview, drill output and outline Gerbers; artwork remains in Overprint's existing full-color pipeline.

This requires the local standalone/dev server and a Python interpreter that can import both `pcbnew` and `kikit`. On macOS, Overprint detects KiCad's bundled Python. Set `NUXT_KIKIT_PYTHON` before starting Overprint to choose another environment. The native adapter is unavailable on the Cloudflare-hosted app; selecting it there reports an error rather than substituting a different generator. Native jobs have request/output limits, a 30-second timeout and cancellation. No files are sent to KiKit's maintainers or another service.

Run real-engine integration checks with `OVERPRINT_KIKIT_TEST_PYTHON` set to that interpreter. Ordinary CI runs the browser engine and transport checks without requiring a system KiCad installation.

KiKit offers **None**, **Top and bottom rails**, **Left and right rails**, or **Full frame**. Native panels start without a frame. Frame changes preserve manually placed and rotated copies. Use **Tabs per facing edge** for KiKit's fixed tab placement; its positions are checked against saved copper and drills. A conflicting layout is rejected rather than silently moved or exported. Source slots, holes and corner reliefs are restored after KiKit's milling fillets. Mouse-bite centers sit 0.28 mm outside the source outline in the sacrificial tabs, matching browser panels; the 0.60 mm holes overlap the finished edge by only 0.02 mm. Export rejects native hole centers inside a source PCB.

Minimum-size padding is optional for KiKit panels. A smaller V-cut layout remains visible, but Download/Send stay disabled until both dimensions reach JLCPCB's 70 mm minimum. Two rails can enlarge only their own axis; use more copies or a full frame if the other dimension also needs padding. Mouse-bite panels do not need that V-cut minimum. Centered fiducials on two-rail panels require rails at least 8 mm wide. Framing and engine choices survive save, reopen and workspace backups.

The native adapter has been exercised with KiKit 1.7.2 and KiCad 10. Hosted-browser use through a local KiCad plugin bridge is not implemented; native generation currently requires local Overprint. Existing panels keep the browser generator unless KiKit is explicitly selected.

### Testing from another computer

Use HTTPS for a network preview. Plain HTTP on a LAN IP is not a secure browser context, so browser UUID and encryption APIs are unavailable. Merely exposing the dev port does not make project editing and color export work remotely.

A trusted HTTPS proxy can forward to the standalone server on loopback. Set `NUXT_KIKIT_TRUSTED_ORIGIN` to the exact HTTPS origin before starting that server. KiKit still requires a loopback peer and rejects other browser origins or direct remote requests, even when the caller spoofs the configured hostname. This setting does not expose KiKit on the hosted Cloudflare app. Keep the backend loopback-bound when using a private preview proxy.

New panels prefer KiKit when its capability check succeeds; otherwise they use the browser generator. Saved panels retain their original generator, including legacy browser panels with no engine field. The preview and its dimensions appear only after generation returns actual geometry. Pending or failed jobs cannot display a synthetic frame or enable Download/Send.

While the panel builder is open, generation reuses its loaded Python runtime and up to ten validated source fabrication datasets. Prepared files and board bounds form the cache key, so copper/mask edits and PCB revisions still trigger validation. Leaving the builder releases the runtime. Obsolete native requests are cancelled; a blocked synchronous CAM job is interrupted and the latest pending settings are retried.

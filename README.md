# Overprint

**Make your KiCad boards more colorful.**

Overprint is a browser-based artwork editor for full-color silkscreen on JLCPCB boards. Bring in your PCB from KiCad, add graphics or recolor the existing silkscreen, then export a manufacturing ZIP.

Your circuit stays in KiCad. Overprint handles the artwork.

**[Open Overprint](https://overprint.ink)** · [Install the KiCad plugin](https://overprint.ink/setup) · [Report a bug](https://github.com/Dirdmaster/overprint/issues)

![Overprint: make your board less boring](apps/web/public/brand/social-card.png)

See the [artwork workflow guide](docs/editor-workflows.md) for drawing, palettes, placement, print review and PCB revisions.

## What you can do

- Place SVG artwork on either side of your board.
- Draw editable shapes and outlined text with a searchable Google Fonts catalogue.
- Use [grouped canvas tools](docs/canvas-tools.md) with familiar shortcuts, marquee selection and direct node editing.
- Organize named local projects in a gallery and back up projects and libraries together.
- Paint silkscreen regions and artwork with Live Paint.
- Arrange designs with layers, folders, pad anchors, grid snapping and repeat previews.
- Edit pen nodes and combine, subtract or intersect filled shapes.
- Save named colors in Live Paint and recolor selected fills or strokes.
- Inspect print warnings on the board and review PCB changes before applying an update.
- Save reusable front/back compositions as linked instances or editable copies. See [artwork libraries](docs/artwork-libraries.md).
- Preview the board in 2D or with its 3D component models.
- Sync board changes from KiCad while keeping your artwork.
- Download a ZIP or send it to JLCPCB from the editor.
- Build repeated or mixed bare-board panels from saved projects and export one full-color ZIP. [Panel fabrication](docs/export.md#panels)

**Currently in alpha.** Expect rough edges. Physical print results still need validation; check both sides in JLCPCB’s Gerber Viewer before ordering. See [export details and limitations](docs/export.md).

## Try it locally

You’ll need **Bun 1.3.14**, **Node.js 22.18+** and **Python 3**. To bring in a board, you’ll also need **KiCad 10**.

```sh
git clone https://github.com/Dirdmaster/overprint.git
cd overprint
bun install --frozen-lockfile
bun start
```

Open **http://127.0.0.1:4317**.

### Bring in your board

1. In KiCad’s **Plugin and Content Manager**, open **Manage… → +**.
2. Add `https://overprint.ink/pcm/repository.json` and save.
3. Select the **Overprint** repository, install **Overprint**, then **Apply Pending Changes**.
4. Save your work and restart the PCB Editor. Open your board in KiCad 10.
5. Click **Scan for boards** in Overprint and choose your board.

The [setup guide](https://overprint.ink/setup) includes a screenshot and a manual ZIP fallback.

You can also **drop a `.kicad_pcb` file into Overprint** or select it through **Import PCB**. Geometry and embedded models are processed in your browser. The saved project retains the original PCB. **Download ZIP** and **Send ZIP** generate Gerbers and drills in your browser only when needed, including on overprint.ink. Import and panel preview do not run that conversion. See [browser import support and limits](docs/browser-pcb-import.md). For assembled previews, use **Tools → Collect and Embed 3D Models** in KiCad 10, save the PCB, then import it. Embedded STEP/STP and static WRL models are processed locally.

You can also export a file with **Tools → External Plugins → Export to Overprint** and import it manually.

The [KiCad plugin guide](packages/kicad/README.md) covers live sync and 3D models.

## Your files stay yours

Named projects autosave in your browser. Download a `.overprint` project, or use **Projects → Export everything** to back up projects and libraries together. See the [local workspace guide](docs/local-workspace.md) for drawing tools, restore behavior and storage limits.

There’s no account or cloud project storage. **Download ZIP** stays local. **Send ZIP** sends your manufacturing files to JLCPCB through a relay; in standalone mode, that relay runs on your own machine. [More about privacy](docs/privacy.md).

## Working on Overprint

Run `bun run dev` instead of `bun start` for development. Bun manages dependencies and tasks; Node.js runs the local HTTP server.

- [Contributing](CONTRIBUTING.md): setup, checks and pull requests.
- [Codebase guide](docs/codebase.md): where things live and how they fit together.
- [Backplane package](docs/backplane-package.md): versioned Rust integration and release qualification.
- [Hosting](docs/hosting.md): standalone and Cloudflare Pages.
- [DevOps](docs/devops.md): CI, deployment and releases.

## License

[MIT](LICENSE). Your PCB designs and artwork remain yours. See [third-party notices](THIRD_PARTY_NOTICES.md) for asset licenses.

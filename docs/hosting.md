# Hosting and standalone use

Both versions generate manufacturing ZIPs in the browser. **Send ZIP** posts to the same origin's `/api/jlcpcb/upload`, which streams to JLCPCB and returns a quote URL. There is no hardcoded hosted Overprint endpoint and no storage service or account requirement.

## Standalone: run it on your own machine

Install Bun (tested with 1.3.14), Node.js 22.18+ and Python 3, then from the source directory:

```sh
bun install --frozen-lockfile
bun start
```

Open **http://127.0.0.1:4317**. `bun start` builds the current source and the KiCad plugin, then runs the production server under Node.js. It listens only on loopback by default. Ctrl+C stops it. No Cloudflare login or credentials are needed. Installation needs an internet connection to download dependencies; a startup build uses installed dependencies. Editor assets are served locally. Drawing new text and changing fonts requires the Google Fonts configuration below.

Choose a different port if another copy is running:

```sh
PORT=4321 bun start
```

On shells without inline environment assignments, set `PORT` through the shell's environment-variable syntax first. `HOST` or `NITRO_HOST` can explicitly change the listening interface. Keep the default for personal use; binding `0.0.0.0` exposes the server to your network.

For repeat launches without rebuilding:

```sh
HOST=127.0.0.1 PORT=4317 node apps/web/.output/standalone/server/index.mjs
```

Keep the explicit host and port for direct launches: Nitro's own defaults differ from the launcher.

Local Send ZIP goes **browser → your local process → JLCPCB**. It never uses our hosted relay. JLCPCB still receives files you choose to send. Download ZIP makes no upload. Projects remain in browser storage, which is separate for each origin/port: download and open a `.overprint` project to move between hosted and local copies.

## Cloudflare Pages

Production uses Cloudflare Pages Git integration on `main`. GitHub Actions runs verification separately; `DEPLOY_ENABLED=false` disables the alternative Actions deployment job. Pages Git deployments do **not** wait for Actions. Require the verification check on pull requests and protect `main` if you want it to gate changes before deployment.

Do not enable both deployment methods. See [DevOps setup](devops.md) for the optional deployment of verified artifacts through Actions.

Build and preview locally:

```sh
bun install --frozen-lockfile
bun run build:cloudflare
bun run preview:cloudflare
```

Open **http://127.0.0.1:4318**. Preview uses local workerd; it does not deploy or publish anything. Its Send ZIP route contacts real JLCPCB if clicked.

Pages project settings:

| Setting | Value |
| --- | --- |
| Build command | `bun install --frozen-lockfile && bun run build:cloudflare` |
| Output directory | `apps/web/.output/cloudflare` |
| Build dependencies | Bun 1.3.14, Node.js 22.18+ and Python 3 |
| Build environment | `BUN_VERSION=1.3.14`, `NODE_VERSION=22.18.0`, `SKIP_DEPENDENCY_INSTALL=1` |
| Compatibility date | `2026-09-16` |
| Compatibility flag | `nodejs_compat` |
| Storage bindings / secrets | No storage bindings; optional `NUXT_GOOGLE_FONTS_API_KEY` secret |

Bun is the package manager for both targets; `bun.lock` is the only dependency lockfile. The Pages build explicitly runs a frozen Bun install, with automatic dependency installation disabled using the [documented build variables](https://developers.cloudflare.com/pages/configuration/build-image/). Set these variables in the Pages build settings, not Worker runtime bindings.

The committed `wrangler.jsonc` contains the output directory and runtime settings. The two builds use separate output directories, so building one does not replace the other. Static assets use Nitro's generated `_routes.json`; the upload bypasses Nitro's body-buffering adapter. Keep the generated `_worker.js` directory and `_routes.json` together with the public files.

For manual deployment, authenticate Wrangler and run `wrangler pages deploy apps/web/.output/cloudflare --project-name <your-project>`.

Before public traffic, configure a Cloudflare rate-limiting rule for **POST `/api/jlcpcb/upload`** on the chosen hostname. The origin check is a browser protection, not authentication or an abuse limit. The standalone concurrency limit does not apply across Workers. Review request logging and avoid payload logging, storage bindings, or caches for the relay.

After deployment, verify one synthetic ZIP reaches JLCPCB from Cloudflare's production network and opens its quote, then check KiCad sync permissions from the real HTTPS origin. Keep Download ZIP available if JLCPCB changes or blocks the undocumented upload endpoint.

The relay allows 20 MB per ZIP and times out after 60 seconds. Standalone admits four simultaneous uploads and can queue up to 80 MB of ZIP data in memory, plus runtime overhead.

## Google Fonts

Create a key for the [Google Fonts Developer API](https://developers.google.com/fonts/docs/developer_api) and enable that API in the corresponding Google Cloud project. Set **`NUXT_GOOGLE_FONTS_API_KEY`** in the server environment before starting the standalone app or development server. On Cloudflare Pages, configure it as an encrypted runtime environment variable for the intended preview/production environment. Restart local processes after changing their environment. Do not put the key in public runtime config, browser code or committed files.

Without a key, `/api/fonts/catalog` returns 503 and drawing new text is unavailable. Rendering and exporting existing projects do not require the key. There is no live Google dependency in CI: API tests use synthetic catalogues and font fixtures.

Both targets expose same-origin GET endpoints:

- `/api/fonts/catalog?q=Inter&offset=0`: case-insensitive family search, up to 40 results, with `families`, `total` and `offset`. Families include `family`, `category`, `version`, and `variants` containing `variant` and opaque `id`.
- `/api/fonts/file?family=Inter&variant=regular&version=...&id=...`: resolve a static TrueType file only when all fields match the current catalogue. Arbitrary URLs, redirects, stale identities and variable font files are rejected.

Only Latin-subset static variants are listed. Catalogue cache lifetime is one hour. Font cache lifetime is 24 hours, bounded to eight files and 8 MB per process/isolate. Responses are limited to 10 MB for the catalogue and 4 MB per font, with a 10-second upstream deadline. Client byte digests detect changes even when an upstream identity is reused. A catalogue update can make an older pinned font unavailable for editing; its saved outlines still work.

Origin checks prevent cross-site browser requests; they are not authentication. Configure rate limiting for `/api/fonts/*` on public hosts to protect Google API quota. Restrict the key to the Fonts Developer API and review hosting request logs. Never log the upstream catalogue URL because it contains the key.

## Integration documentation

Website builds include Storybook at `/integrations/`. Opening `/integrations`
redirects to the trailing-slash path while preserving story and framework query
parameters. Storybook assets and its preview run under this path on the same
origin as the website.

The workspace build first builds the editor package and Storybook, then copies
the resulting static files into the web app before Nuxt builds either target.
The default demo is the public LoRa snapshot documented in
`apps/editor-workbench/fixtures/README.md`. No private fixture or environment
variable is needed in CI or Pages settings. Generated website assets are ignored
by Git and refreshed on every web build.

For a local website preview, use `bun start` and open
`http://127.0.0.1:4317/integrations/`. For Storybook development alone, use
`bun run --cwd apps/editor-workbench storybook` after building the editor.

## Runtime checks

```sh
bun run build
bun run build:cloudflare
bun run test:server
bun run test:standalone
bun run test:cloudflare
```

Standalone checks exercise the built server under Bun and Node with a test-only JLC mock. The Pages test uses the built Worker in workerd, checks rejected origins/content types/oversized files, and pauses the incoming upload until its first bytes reach a mock upstream. Neither suite sends a board to JLCPCB.

### Why these adapters exist

The installed Nitro 2.13.4 native Bun and Pages adapters buffer incoming bodies. Standalone uses the Node.js server. Pages uses a small entry wrapper for the upload and font endpoints; other routes still use Nitro. The shared relay uses Web Streams and Cloudflare's `FixedLengthStream` so JLCPCB receives a multipart Content-Length without collecting the whole ZIP. Redirects are handled manually and rejected; Workers does not implement `redirect: "error"`.

References: [Pages configuration](https://developers.cloudflare.com/pages/functions/wrangler-configuration/), [Nitro Cloudflare deployment](https://nitro.build/deploy/providers/cloudflare), [FixedLengthStream](https://developers.cloudflare.com/workers/runtime-apis/streams/transformstream/#fixedlengthstream).

## Browser PCB manufacturing export

Raw PCB import and export use the browser on both Cloudflare Pages and standalone hosts. Serve `/kicad-wasm/` assets prepared by the normal build. Pages `_headers`, standalone route rules and development Vite headers set `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp` so the plotter can use WebAssembly threads in a secure context. No plotting runs until Download or Send. Existing plugin fabrication is reused.

The legacy optional native API remains available for development diagnostics. Install compatible KiCad and optionally set `NUXT_KICAD_CLI` to its `kicad-cli` executable. On macOS, discovery prefers the installed Backplane hub shim, then standard KiCad; other platforms use PATH. Backplane-format boards require compatible Backplane KiCad.

`/api/kicad` GET probes capability; POST accepts a raw PCB only on the existing local peer/origin boundary, including an explicitly configured `NUXT_KIKIT_TRUSTED_ORIGIN` private HTTPS proxy. Do not expose native jobs through a public reverse proxy. Requests are capped at 25 MB, output at 15 MB, concurrency at two jobs and total request time at 60 seconds. Temporary input/output is removed after success, failure or cancellation. Proxy/request-body logging must remain disabled for PCB requests. Cloudflare Pages rejects these endpoints before reading request bodies.

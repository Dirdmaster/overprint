// Qualify saved artwork through two extracted Cargo distributions, not producer sources.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { access, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import { chromium } from 'playwright-core';

const [directoryArg] = process.argv.slice(2);
if (!directoryArg) throw new Error('Usage: node scripts/test-backplane-browser-upgrade.mjs <packed-upgrade-output>');
const directory = resolve(directoryArg);
const output = join(directory, 'browser-upgrade');
await mkdir(output, { recursive: true });
const hash = value => createHash('sha256').update(value).digest('hex');

async function releaseIn(folder) {
  const candidates = (await readdir(folder, { withFileTypes: true })).filter(entry => entry.isDirectory() && entry.name.startsWith('overprint-backplane-'));
  assert.equal(candidates.length, 1, 'Expected one extracted Cargo release');
  const root = join(folder, candidates[0].name);
  const manifest = JSON.parse(await readFile(join(root, 'manifest.json'), 'utf8'));
  const resources = new Map();
  for (const resource of manifest.resources) {
    if (!resource.route) continue;
    const file = resolve(root, resource.path);
    assert.ok(file.startsWith(root + sep), 'Resource stays within its extracted package');
    assert.match(resource.route, /^\/overprint-pane\/(?:[-\w.]+)?$/, 'Only packaged editor paths are served');
    assert.ok(!resources.has(resource.route), 'Package resource routes are unique');
    const bytes = await readFile(file);
    assert.equal(hash(bytes), resource.sha256, `Packed resource checksum: ${resource.path}`);
    resources.set(resource.route, { ...resource, bytes });
  }
  assert.ok(resources.has('/overprint-pane/editor.js'), 'The packed release includes its editor');
  return { root, manifest, resources };
}
const releases = await Promise.all([releaseIn(join(directory, 'first')), releaseIn(join(directory, 'second-extracted'))]);
assert.notEqual(releases[0].manifest.crateVersion, releases[1].manifest.crateVersion);
assert.equal(releases[0].manifest.hostProtocol, releases[1].manifest.hostProtocol);

// This represents a previously saved Google-font label. Only its frozen vector
// outlines and font identity are stored. No font file or font service is needed.
const fixture = {
  version: 1,
  board: {
    name: 'Packed upgrade fixture',
    bounds: { x: 0, y: 0, width: 40, height: 30 },
    outline: 'M0 0L40 0L40 30L0 30Z',
    holes: '',
    layers: Object.fromEntries(['front', 'back'].flatMap(side => ['silkscreen', 'mask', 'copper', 'fabrication'].map(layer => [`${side}-${layer}`, []])))
  },
  side: 'front', silk: true, mask: '#161616', fabrication: false,
  artwork: [
    { id: 'svg-front', name: 'Orange SVG', source: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 5 5"><path fill="#ff6600" d="M0 0H5V5H0Z"/></svg>', side: 'front', x: 2, y: 3, width: 5, height: 5, rotation: 0, visible: true },
    { id: 'frozen-text', name: 'Saved outlined H', source: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 3 5"><path fill="#ffffff" d="M0 0H1V2H2V0H3V5H2V3H1V5H0Z"/></svg>', side: 'front', x: 12, y: 3, width: 3, height: 5, rotation: 0, visible: true,
      drawing: { type: 'text', font: 'google-fonts-v1', weight: 400, google: { family: 'Previously Saved Typeface', variant: 'regular', version: 'v1', id: 'a'.repeat(64) }, content: 'H', size: 5, fill: '#ffffff', align: 'left', letterSpacing: 0, lineHeight: 1.2 } },
    { id: 'svg-back', name: 'Back cyan SVG', source: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 4 4"><path fill="#00ccff" d="M0 0H4V4H0Z"/></svg>', side: 'back', x: 30, y: 5, width: 4, height: 4, rotation: 0, visible: true }
  ]
};
await writeFile(join(output, 'prior-project.overprint'), JSON.stringify(fixture, null, 2) + '\n');

const html = index => `<!doctype html><meta charset="utf-8"><title>Packed Silk upgrade</title><style>html,body{margin:0;background:#101216}overprint-editor{display:block;height:850px}</style><script type="module">import * as sdk from '/release/${index}/overprint-pane/editor.js';window.packedSdk=sdk;window.packedRelease=${JSON.stringify(releases[index].manifest)};sdk.registerEditor();window.packedReady=true;</script>`;
const server = createServer((request, response) => {
  const path = new URL(request.url, 'http://127.0.0.1').pathname;
  const match = path.match(/^\/release\/([01])(\/.*)$/);
  if (!match) { response.writeHead(404).end(); return; }
  const index = Number(match[1]), route = match[2];
  if (route === '/') { response.writeHead(200, { 'Content-Type': 'text/html', 'Cache-Control': 'no-store' }).end(html(index)); return; }
  const resource = releases[index].resources.get(route);
  if (!resource) { response.writeHead(404).end(); return; }
  response.writeHead(200, { 'Content-Type': resource.contentType, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }).end(resource.bytes);
});
await new Promise((resolveListen, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolveListen); });
const origin = `http://127.0.0.1:${server.address().port}`;
let browser;
try {
  let executablePath = process.env.OVERPRINT_CHROMIUM_PATH || process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;
  if (!executablePath && process.platform === 'darwin') {
    const chrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
    try { await access(chrome); executablePath = chrome; } catch {}
  }
  browser = await chromium.launch({ headless: true, ...(executablePath ? { executablePath } : {}) });
  const results = [];
  let persisted = fixture;
  for (const [index, release] of releases.entries()) {
    const context = await browser.newContext({ viewport: { width: 1400, height: 900 }, locale: 'en-US' });
    const forbidden = [], errors = [];
    await context.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin === origin && url.pathname.startsWith(`/release/${index}/`)) return route.continue();
      forbidden.push(url.pathname.includes('/fonts') ? 'font request' : url.origin);
      return route.abort();
    });
    const page = await context.newPage();
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(`${origin}/release/${index}/`);
    await page.waitForFunction(() => window.packedReady === true);
    const result = await page.evaluate(async ({ document: saved, version }) => {
      if (window.packedRelease.crateVersion !== version) throw new Error('Wrong packed release loaded');
      const editor = window.packedSdk.createEditor(saved.board);
      if (!await editor.restore(saved)) throw new Error('Saved project did not restore');
      const element = document.createElement('overprint-editor'); element.controller = editor; document.body.append(element);
      const restored = editor.getDocument();
      const png = {}, pixels = {};
      for (const side of ['front', 'back']) {
        const blob = await editor.renderPreview({ side, width: 400 });
        const bytes = new Uint8Array(await blob.arrayBuffer());
        png[side] = btoa(String.fromCharCode(...bytes));
        const image = new Image(), url = URL.createObjectURL(blob);
        try {
          image.src = url; await image.decode();
          const canvas = document.createElement('canvas'); canvas.width = image.width; canvas.height = image.height;
          const ctx = canvas.getContext('2d'); ctx.drawImage(image, 0, 0);
          const points = side === 'front' ? [[30, 40], [125, 35]] : [[80, 70]];
          pixels[side] = points.map(([x, y]) => [...ctx.getImageData(x, y, 1, 1).data]);
        } finally { URL.revokeObjectURL(url); }
      }
      if (JSON.stringify(editor.getDocument()) !== JSON.stringify(restored)) throw new Error('PNG export changed saved artwork');
      return { version: window.packedRelease.crateVersion, editorVersion: window.packedRelease.editorVersion, document: restored, png, pixels };
    }, { document: persisted, version: release.manifest.crateVersion });
    assert.deepEqual(result.document.artwork.find(item => item.id === 'frozen-text').drawing, fixture.artwork[1].drawing);
    assert.deepEqual(result.pixels.front, [[255, 102, 0, 255], [255, 255, 255, 255]]);
    assert.deepEqual(result.pixels.back, [[0, 204, 255, 255]]);
    assert.deepEqual(forbidden, [], 'Saved outlines must render without font or external requests');
    assert.deepEqual(errors, [], 'The packed editor must load without page errors');
    await page.screenshot({ path: join(output, `${result.version}-editor.png`) });
    for (const side of ['front', 'back']) await writeFile(join(output, `${result.version}-${side}.png`), Buffer.from(result.png[side], 'base64'));
    await writeFile(join(output, `${result.version}-restored.overprint`), JSON.stringify(result.document, null, 2) + '\n');
    results.push(result);
    persisted = JSON.parse(await readFile(join(output, `${result.version}-restored.overprint`), 'utf8'));
    await context.close();
  }
  assert.deepEqual(results[1].document.artwork, results[0].document.artwork, 'Upgrade preserves frozen outlines, metadata, placement and both sides');
  assert.deepEqual(results[1].document.board, results[0].document.board, 'Upgrade preserves board geometry');
  assert.deepEqual(results[1].png, results[0].png, 'Front and back PNG exports remain identical across the package bump');
  const result = { ok: true, from: results[0].version, to: results[1].version, checks: ['valid saved SVG and frozen Google-font text restored by both packed editors', 'font and external network requests: zero', 'front and mirrored back artwork have known output pixels', 'front/back exported PNG bytes identical across upgrade', 'board geometry, artwork paths, editable frozen-text metadata and placement preserved'], exports: Object.fromEntries(['front', 'back'].map(side => [side, { sha256: hash(Buffer.from(results[1].png[side], 'base64')), bytes: Buffer.from(results[1].png[side], 'base64').length }])) };
  await writeFile(join(output, 'result.json'), JSON.stringify(result, null, 2) + '\n');
  console.log(JSON.stringify({ ...result, output }, null, 2));
} finally {
  if (browser) await browser.close();
  await new Promise(resolveClose => server.close(resolveClose));
}

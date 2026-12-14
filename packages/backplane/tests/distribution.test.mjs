import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { crateVersion, validatePublicResource, verifyDistribution, writeManifest } from '../scripts/distribution.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
async function fixture(t) {
  const path = await mkdtemp(join(tmpdir(), 'overprint-distribution-'))
  t.after(() => rm(path, { recursive: true, force: true }))
  for (const directory of ['assets', 'native', 'skills']) await mkdir(join(path, directory))
  await Promise.all(Object.entries({
    'package.json': '{"version":"0.1.0"}',
    'Cargo.toml': '[package]\nname = "fixture"\nversion = "0.1.0"\n',
    LICENSE: 'MIT fixture', 'LICENSE.backplane': 'MIT fixture',
    'assets/editor.js': 'export const version = 1;', 'assets/index.html': '<script type="module" src="./pane.js"></script>',
    'assets/pane.js': 'import {version} from "./editor.js"; console.log(version);',
    'assets/tools.json': '[]', 'assets/notices.txt': 'License notice',
    'native/export.py': 'print("fixture")\n', 'skills/overprint.md': 'Inspect before editing.',
  }).map(([file, content]) => writeFile(join(path, file), content)))
  return path
}

test('Cargo and workspace package versions must agree before producing assets', async t => {
  assert.equal(crateVersion('[package]\nversion = "1.2.3"\n[dependencies]\nthing = "9"\n'), '1.2.3')
  const path = await fixture(t)
  await writeFile(join(path, 'package.json'), '{"version":"0.1.1"}')
  await assert.rejects(writeManifest(path, '0.1.0'), /versions differ/)
})

test('manifest and generated Rust resources are deterministic and include MIME and hashes', async t => {
  const path = await fixture(t)
  const manifest = await writeManifest(path, '0.1.0')
  const first = await readFile(join(path, 'manifest.json'), 'utf8')
  const code = await readFile(join(path, 'resources.rs'), 'utf8')
  await writeManifest(path, '0.1.0')
  assert.equal(await readFile(join(path, 'manifest.json'), 'utf8'), first)
  assert.equal(await readFile(join(path, 'resources.rs'), 'utf8'), code)
  assert.equal(manifest.hostProtocol, 1)
  assert.equal(manifest.resources.find(r => r.path === 'assets/editor.js').contentType, 'text/javascript; charset=utf-8')
  assert.ok(manifest.resources.every(r => /^[0-9a-f]{64}$/.test(r.sha256)))
})

test('tampered and stale distributions refuse packaging', async t => {
  const path = await fixture(t)
  await writeManifest(path, '0.1.0')
  await writeFile(join(path, 'assets/editor.js'), 'changed')
  await assert.rejects(verifyDistribution(path), /differs from manifest/)
  await writeManifest(path, '0.1.0')
  await writeFile(join(path, 'Cargo.toml'), '[package]\nname="fixture"\nversion="0.1.1"\n')
  await writeFile(join(path, 'package.json'), '{"version":"0.1.1"}')
  await assert.rejects(verifyDistribution(path), /stale/)
})

test('modified generated Rust embedding tables refuse packaging', async t => {
  const path = await fixture(t)
  await writeManifest(path, '0.1.0')
  await writeFile(join(path, 'resources.rs'), '// modified embedding table')
  await assert.rejects(verifyDistribution(path), /resource table differs/)
})

test('missing transitive editor modules cannot enter a release', async t => {
  const path = await fixture(t)
  await writeFile(join(path, 'assets/pane.js'), 'import {missing} from "./missing.js";')
  await assert.rejects(writeManifest(path, '0.1.0'), /Missing editor module/)
})

test('fonts, credential-shaped literals and private paths are refused', () => {
  assert.throws(() => validatePublicResource('assets/font.woff2', Buffer.from('font')), /Font files/)
  assert.throws(() => validatePublicResource('assets/leak.js', Buffer.from('AIza' + 'a'.repeat(35))), /Credential-shaped/)
  assert.throws(() => validatePublicResource('assets/leak.js', Buffer.from('/Users/example/private')), /Private absolute/)
})

test('the real release distribution contains complete editor, MCP, helper and license resources', async () => {
  const manifest = await verifyDistribution(root)
  const names = manifest.resources.map(r => r.path)
  for (const path of ['assets/editor.js', 'assets/agent.js', 'assets/background.js', 'assets/board-sync.js', 'assets/fonts.js', 'assets/source.js', 'assets/geometry.js', 'native/export.py', 'native/secure_models.py', 'native/compat.py', 'skills/overprint.md', 'LICENSE.backplane']) assert.ok(names.includes(path), path)
  const tools = JSON.parse(await readFile(join(root, 'assets/tools.json'), 'utf8'))
  assert.equal(tools.length, 11)
  assert.ok(tools.every(tool => tool.name.startsWith('overprint_')))
  assert.ok(names.every(name => !/\.(ttf|otf|woff2?)$/i.test(name)))
})

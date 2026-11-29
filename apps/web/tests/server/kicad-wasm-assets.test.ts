import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { browserGlue, digest } from '../../scripts/lib/kicad-wasm.mjs'

const vendor = new URL('../../vendor/kicad-wasm/', import.meta.url)
test('browser KiCad artifacts match the pinned upstream executable and loader', () => {
  const manifest = JSON.parse(readFileSync(new URL('manifest.json', vendor), 'utf8'))
  assert.equal(digest(gunzipSync(readFileSync(new URL('kicad_tools.wasm.gz', vendor)))), manifest.files['kicad_tools.wasm'])
  const original = readFileSync(new URL('kicad_tools.js', vendor))
  assert.equal(digest(original), manifest.files['kicad_tools.js'])
  const adapted = browserGlue(original.toString('utf8'))
  assert.match(adapted, /if\(ENVIRONMENT_IS_NODE\)\{var VFS=/)
  assert.match(adapted, /globalThis\.OverprintPath/)
  assert.doesNotMatch(adapted, /NODERAWFS is currently only supported/)
  assert.throws(() => browserGlue('unexpected new loader'), /Unexpected pinned/)
})

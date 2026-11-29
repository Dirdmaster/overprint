import { readFileSync, writeFileSync, mkdirSync, copyFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { browserGlue, digest } from './lib/kicad-wasm.mjs'
import { buildSync } from 'esbuild'

const source = fileURLToPath(new URL('../vendor/kicad-wasm/', import.meta.url))
const target = fileURLToPath(new URL('../public/kicad-wasm/', import.meta.url))
const manifest = JSON.parse(readFileSync(join(source, 'manifest.json'), 'utf8'))
const compressed = readFileSync(join(source, 'kicad_tools.wasm.gz'))
const glue = readFileSync(join(source, 'kicad_tools.js'))
if (digest(gunzipSync(compressed)) !== manifest.files['kicad_tools.wasm'] || digest(glue) !== manifest.files['kicad_tools.js']) {
  throw new Error('KiCad WASM artifact does not match its pinned source manifest.')
}
mkdirSync(target, { recursive: true })
writeFileSync(join(target, 'kicad_tools.browser.js'), browserGlue(glue.toString('utf8')))
for (const name of ['kicad_tools.wasm.gz', 'manifest.json', 'LICENSE-GPL-3.0.txt', 'README.md']) copyFileSync(join(source, name), join(target, name))
const require = createRequire(import.meta.url)
const pathSource = require.resolve('path-browserify')
const path = readFileSync(pathSource, 'utf8')
writeFileSync(join(target, 'path.js'), `(function(){var module={exports:{}};var process={cwd:()=>"/"};\n${path}\nself.OverprintPath=module.exports;})();\n`)
copyFileSync(join(dirname(pathSource), 'LICENSE'), join(target, 'LICENSE-path-browserify.txt'))
buildSync({
  entryPoints: [fileURLToPath(new URL('../app/utils/kicad/plotter.worker.ts', import.meta.url))],
  outfile: join(target, 'worker.js'), bundle: true, format: 'iife', platform: 'browser', target: 'es2022',
})

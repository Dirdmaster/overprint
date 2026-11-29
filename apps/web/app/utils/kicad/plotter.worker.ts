// SPDX-License-Identifier: GPL-3.0-or-later
// Browser host for the separately executed KiCad WASM plotting program.
import path from 'path-browserify'
import manifest from '../../../vendor/kicad-wasm/manifest.json'
import { plottingSource } from './plotterCompatibility'

declare const importScripts: (...urls: string[]) => void
type MemoryFS = {
  mkdir: (path: string) => void
  writeFile: (path: string, bytes: Uint8Array) => void
  readdir: (path: string) => string[]
  stat: (path: string) => { mode: number }
  isDir: (mode: number) => boolean
  readFile: (path: string) => Uint8Array
}
const scope = globalThis as unknown as { name: string; OverprintPath: typeof path; Module: object; FS: MemoryFS }
scope.OverprintPath = path
const base = new URL('/kicad-wasm/', self.location.href)
const glue = new URL('kicad_tools.browser.js', base).href
if (scope.name === 'em-pthread') importScripts(glue)
else {
  let started = false, finished = false
  const logs: string[] = []
  const fail = (error: unknown) => {
    if (finished) return
    finished = true
    self.postMessage({ error: error instanceof Error ? error.message : String(error) })
  }
  self.onmessage = async ({ data }: MessageEvent<{ bytes: Uint8Array }>) => {
    if (started) return fail(new Error('A plotter worker accepts one PCB at a time.'))
    started = true
    try {
      const source = plottingSource(new TextDecoder('utf-8', { fatal: true }).decode(data.bytes))
      self.postMessage({ progress: 'loading' })
      const response = await fetch(new URL('kicad_tools.wasm.gz', base))
      if (!response.ok || !response.body) throw new Error('The browser KiCad plotter could not be loaded. Reload Overprint and try again.')
      // Some static hosts apply Content-Encoding to .gz files, so fetch has
      // already decoded them. Other hosts return the gzip wrapper verbatim.
      let bytes = await response.arrayBuffer()
      const magic = new Uint8Array(bytes, 0, Math.min(2, bytes.byteLength))
      if (magic[0] === 0x1f && magic[1] === 0x8b) bytes = await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()
      const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map(value => value.toString(16).padStart(2, '0')).join('')
      if ('sha256:' + hash !== manifest.files['kicad_tools.wasm']) throw new Error('The browser KiCad plotter failed its integrity check.')
      const compiled = await WebAssembly.compile(bytes)
      scope.Module = {
        arguments: ['--fab-batch', '/input/board.kicad_pcb', '/output', 'gerbers,drill'],
        locateFile: (name: string) => new URL(name, base).href,
        instantiateWasm: (imports: WebAssembly.Imports, receive: (instance: WebAssembly.Instance, module: WebAssembly.Module) => void) => {
          void WebAssembly.instantiate(compiled, imports).then(instance => receive(instance, compiled)).catch(fail)
          return {}
        },
        preRun: [() => {
          scope.FS.mkdir('/input')
          scope.FS.writeFile('/input/board.kicad_pcb', new TextEncoder().encode(source.text))
          self.postMessage({ progress: 'plotting' })
        }],
        print: (value: string) => { if (logs.length < 100) logs.push(value) },
        printErr: (value: string) => { if (logs.length < 100) logs.push(value) },
        onAbort: fail,
        onExit: (code: number) => {
          if (code !== 0 || !logs.includes('FAB-BATCH gerbers 0') || !logs.includes('FAB-BATCH drill 0')) return fail(new Error('KiCad could not generate fabrication from this PCB. Check that its file format is supported.'))
          try {
            const files: Record<string, string> = {}
            let size = 0
            const walk = (directory: string) => {
              for (const name of scope.FS.readdir(directory)) {
                if (name === '.' || name === '..') continue
                const filename = directory + '/' + name
                if (scope.FS.isDir(scope.FS.stat(filename).mode)) walk(filename)
                else {
                  const bytes = scope.FS.readFile(filename)
                  size += bytes.byteLength
                  if (size > 15_000_000 || Object.keys(files).length >= 80) throw new Error('Generated manufacturing files exceed the browser import limit.')
                  files[filename] = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
                }
              }
            }
            walk('/output')
            finished = true
            self.postMessage({ files, converted: source.converted })
          } catch (error) { fail(error) }
        },
      }
      importScripts(glue)
    } catch (error) { fail(error) }
  }
}

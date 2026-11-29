import { gzipSync } from 'fflate'
import type { BoardPackage } from './boardPackage'

export type PcbSource = {
  version: 1
  encoding: 'gzip-base64'
  byteLength: number
  sha256: string
  copperLayers: number
  data: string
}
const sha256 = async (bytes: Uint8Array<ArrayBuffer>) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map(value => value.toString(16).padStart(2, '0')).join('')

export const validatePcbSource = (value: unknown): PcbSource => {
  const source = value as PcbSource
  if (!source || source.version !== 1 || source.encoding !== 'gzip-base64' || !Number.isInteger(source.byteLength) || source.byteLength < 1 || source.byteLength > 25_000_000 || !/^[0-9a-f]{64}$/.test(source.sha256) || !Number.isInteger(source.copperLayers) || source.copperLayers < 2 || source.copperLayers > 32 || source.copperLayers % 2 || typeof source.data !== 'string' || !source.data.length || source.data.length > 16_000_000 || source.data.length % 4 || !/^[A-Za-z0-9+/]*={0,2}$/.test(source.data)) throw new Error('Invalid retained PCB source.')
  return source
}

export const retainPcbSource = async (board: BoardPackage, file: File, signal?: AbortSignal): Promise<BoardPackage> => {
  if (!/\.kicad_pcb$/i.test(file.name)) return board
  signal?.throwIfAborted()
  if (file.size > 25_000_000) throw new Error('This KiCad PCB exceeds the 25 MB limit.')
  const bytes = new Uint8Array(await file.arrayBuffer())
  const compressed = gzipSync(bytes, { level: 6, mtime: 0 })
  let data = ''
  for (let i = 0; i < compressed.length; i += 32768) data += String.fromCharCode(...compressed.subarray(i, i + 32768))
  const source = validatePcbSource({ version: 1, encoding: 'gzip-base64', byteLength: bytes.length, sha256: await sha256(bytes), copperLayers: board.copperLayers, data: btoa(data) })
  signal?.throwIfAborted()
  const next = { ...board, pcbSource: source }
  if (new TextEncoder().encode(JSON.stringify(next)).length > 15_000_000) {
    delete next.models
    if (new TextEncoder().encode(JSON.stringify(next)).length > 15_000_000) throw new Error('The PCB source and preview exceed the 15 MB import limit.')
    next.browserImport = { warnings: [...(board.browserImport?.warnings ?? []), 'Component models were omitted to keep the original PCB and preview within the saved-project size budget.'] }
  }
  return next
}

export const readPcbSource = async (value: PcbSource, signal?: AbortSignal): Promise<Uint8Array<ArrayBuffer>> => {
  const source = validatePcbSource(value)
  signal?.throwIfAborted()
  const compressed = Uint8Array.from(atob(source.data), char => char.charCodeAt(0))
  const reader = new Blob([compressed]).stream().pipeThrough(new DecompressionStream('gzip')).getReader()
  const bytes = new Uint8Array(source.byteLength)
  let size = 0
  try {
    for (;;) {
      signal?.throwIfAborted()
      const { value, done } = await reader.read()
      if (done) break
      if (size + value.length > source.byteLength) throw new Error('The retained PCB exceeds its declared size.')
      bytes.set(value, size); size += value.length
    }
  } finally { await reader.cancel().catch(() => {}) }
  if (size !== source.byteLength || await sha256(bytes) !== source.sha256) throw new Error('The retained PCB failed its integrity check. Select the original PCB again.')
  signal?.throwIfAborted()
  return bytes
}

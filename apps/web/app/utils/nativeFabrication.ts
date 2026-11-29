import type { BoardPackage } from './boardPackage'
import { validateFabrication } from './fabrication.ts'

/** Probe before sending a PCB: hosted apps never receive native import bodies. */
export const attachNativeFabrication = async (board: BoardPackage, file: File, signal?: AbortSignal, onGenerating?: () => void): Promise<BoardPackage> => {
  if (!/\.kicad_pcb$/i.test(file.name)) return board
  signal?.throwIfAborted()
  let available = false
  try {
    const response = await fetch('/api/kicad', { cache: 'no-store', signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(5000)]) : AbortSignal.timeout(5000) })
    available = response.ok && (await response.json()).available === true
  } catch { signal?.throwIfAborted() }
  if (!available) return board
  onGenerating?.()
  try {
    const response = await fetch('/api/kicad', {
      method: 'POST', body: file, headers: { 'Content-Type': 'application/x-kicad-pcb' },
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(65_000)]) : AbortSignal.timeout(65_000),
    })
    if (!response.ok) {
      const result = await response.json().catch(() => ({}))
      throw new Error(result.statusMessage || 'KiCad could not generate manufacturing files.')
    }
    const fabrication = validateFabrication(await response.json())
    const next = { ...board, fabrication }
    const size = () => new TextEncoder().encode(JSON.stringify(next)).byteLength
    if (size() > 15_000_000) {
      delete next.models
      if (size() > 15_000_000) throw new Error('Combined board and manufacturing files exceed the 15 MB import limit.')
      next.browserImport = { warnings: [...(board.browserImport?.warnings ?? []), 'Component models were omitted to keep the board and manufacturing files within the saved-project size budget.'] }
    }
    return next
  } catch (error) {
    signal?.throwIfAborted()
    board.browserImport ??= { warnings: [] }
    board.browserImport.warnings.push(`Manufacturing files were not generated: ${error instanceof Error ? error.message : 'Native export failed.'} The board remains available for editing and preview.`)
  }
  return board
}

import type { Composition } from './project'
import { readPcbSource } from './pcbSource'
import { generateBrowserFabrication } from './kicad/browserFabrication'

/** Called only by Download/Send. Import and preview retain circuit source. */
export const ensureFabrication = async (project: Composition, signal?: AbortSignal): Promise<Composition> => {
  if (project.board.fabrication) return project
  const source = project.board.pcbSource
  if (!source) throw new Error('Select the original PCB for this saved project before exporting manufacturing files.')
  const bytes = await readPcbSource(source, signal)
  const fabrication = await generateBrowserFabrication(new File([bytes.buffer], 'board.kicad_pcb'), signal)
  if (fabrication.copperLayers !== source.copperLayers) throw new Error('The saved PCB and generated manufacturing files have different copper layer counts.')
  signal?.throwIfAborted()
  return { ...project, board: { ...project.board, fabrication } }
}

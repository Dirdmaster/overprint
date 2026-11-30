import type { Composition } from './project'
import type { BoardPackage } from './boardPackage'

/** Attaching a missing source must not silently swap the saved board revision. */
export const attachMatchingPcbSource = (project: Composition, candidate: BoardPackage): Composition => {
  if (!candidate.pcbSource) throw new Error('Select the original .kicad_pcb file.')
  const before = project.board
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
  if (!same(before.bounds, candidate.bounds) || before.outline !== candidate.outline || before.holes !== candidate.holes ||
      ['front-copper', 'back-copper', 'front-mask', 'back-mask', 'front-silkscreen', 'back-silkscreen'].some(name => !same(before.layers[name] ?? [], candidate.layers[name] ?? []))) {
    throw new Error('This PCB differs from the saved design. Review it as a PCB update in the editor instead.')
  }
  return { ...project, board: { ...before, copperLayers: candidate.copperLayers, pcbSource: candidate.pcbSource } }
}

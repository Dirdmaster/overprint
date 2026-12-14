import type { BoardPackage } from '../boardPackage'
import { atom, child, children, number, parseSExpr, type SExpr } from './sexpr.ts'
import { createBoardGeometry } from './boardGeometry.ts'
import { collectBoardItems } from './boardItems.ts'
import { point, unsupported } from './shapes.ts'

const backplaneVersion = 20261031

const readBoard = (text: string): SExpr => {
  if (new TextEncoder().encode(text).length > 25_000_000) throw new Error('This KiCad PCB exceeds the 25 MB limit.')
  const board = parseSExpr(text)
  // KiCad 6 introduced three-point arcs; legacy and future formats need explicit support.
  const version = Number(atom(child(board, 'version')))
  if (version === backplaneVersion) {
    for (const footprint of children(board, 'footprint')) {
      const transform = child(footprint, 'transform')
      if (!transform.length) continue
      const [scaleX, scaleY] = point(child(transform, 'scale'))
      if (scaleX !== 1 || scaleY !== 1) unsupported('scaled footprints')
      const [x, y] = point(child(transform, 'translate'))
      const angle = number(child(transform, 'rotate'))
      // Use the same placement for the 2D geometry and the embedded models.
      footprint[footprint.indexOf(transform)] = ['at', String(x), String(y), String(angle)]
    }
  } else if (!Number.isInteger(version) || version < 20211014 || version > 20260206) {
    throw new Error('Browser import supports KiCad 6–10 PCB files and Backplane KiCad format 20261031. Save this PCB in a supported version or use the plugin.')
  }
  return board
}

const extractGeometry = (board: SExpr, filename: string): BoardPackage => {
  const geometry = createBoardGeometry()
  collectBoardItems(board, geometry)
  const copperLayers = children(child(board, 'layers')).filter(layer => /^(?:F|B|In\d+)\.Cu$/.test(atom(layer))).length
  return { ...geometry.finish(filename), copperLayers }
}

/** Extract a saved PCB without dependencies on KiCad, network access, or DOM APIs. */
export const extractKicadBoard = (text: string, filename: string): BoardPackage => extractGeometry(readBoard(text), filename)

/** Model conversion is optional: publish geometry first so its timeout can fall back safely. */
export const extractKicadBoardWithModels = async (text: string, filename: string, onGeometry: (board: BoardPackage) => void, reader?: import('./stepModels.ts').StepReader): Promise<BoardPackage> => {
  const board = readBoard(text)
  const result = extractGeometry(board, filename)
  onGeometry(result)
  const { importEmbeddedModels } = await import('./embeddedModels.ts')
  try {
    result.models = await importEmbeddedModels(board, reader)
  } catch (error) {
    result.browserImport!.warnings.push(error instanceof Error ? error.message : 'Unable to read embedded models.')
  }
  if (new TextEncoder().encode(JSON.stringify(result)).length > 15_000_000) {
    delete result.models
    result.browserImport!.warnings.push('Component models were omitted because the imported project exceeds the 15 MB limit.')
  }
  return result
}

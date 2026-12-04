import type { BoardPackage } from '../boardPackage'

export const REQUIRED_PANEL_FRAME = 'frame' as const
export const PANEL_FRAMES = ['none', 'railstb', 'railslr', 'frame'] as const
export type PanelFrame = (typeof PANEL_FRAMES)[number]
export const PANEL_ENGINES = ['browser', 'kikit'] as const
export type PanelEngine = (typeof PANEL_ENGINES)[number]
export const PANEL_RAIL = 8
export const VCUT_STRIP_WIDTH = 2
export const validRailWidth = (width: number) => Number.isFinite(width) && width >= 5 && width <= 20
export const MAX_ROUTING_RADIUS = 1
export const validRoutingRadius = (radius: number) =>
  Number.isFinite(radius) && radius >= 0 && radius <= MAX_ROUTING_RADIUS
export const SEPARATION_MODES = ['mousebites', 'vcuts'] as const
export type SeparationMode = (typeof SEPARATION_MODES)[number]
export const FIDUCIAL_SIDES = ['none', 'front', 'back', 'both'] as const
export type FiducialSide = (typeof FIDUCIAL_SIDES)[number]
export const MAX_PANEL_DESIGNS = 10
export const MAX_PANEL_COPIES = 36
export const MAX_PANEL_PIXELS = 256_000_000
export const ROTATIONS = [0, 90, 180, 270] as const
export type Rotation = (typeof ROTATIONS)[number]
export const TAB_EDGES = ['top', 'right', 'bottom', 'left'] as const
export type TabEdge = (typeof TAB_EDGES)[number]
export type PanelTabs =
  | { edges: TabEdge[]; count: number; mode?: 'fixed' }
  | { edges: TabEdge[]; mode: 'optimized' }
export type PanelPlacement = { source: number; x: number; y: number; rotation: Rotation; tabEdges?: TabEdge[] }
export const validTabEdges = (edges: unknown): edges is TabEdge[] =>
  Array.isArray(edges) && new Set(edges).size === edges.length && edges.every(edge => TAB_EDGES.includes(edge))
export const validPanelTabs = (tabs: PanelTabs) =>
  validTabEdges(tabs?.edges) && (tabs.mode === 'optimized' ||
    ((tabs.mode === undefined || tabs.mode === 'fixed') &&
      Number.isInteger(tabs.count) && tabs.count >= 1 && tabs.count <= 4))
export type PanelSourceLayout = { bounds: BoardPackage['bounds']; quantity: number }
export type PanelSettings = { columns: number; gap: number; railWidth?: number; separation?: SeparationMode; frame?: PanelFrame }

export const layoutPanel = (sources: PanelSourceLayout[], { columns, gap, railWidth = PANEL_RAIL, separation = 'mousebites', frame = 'frame' }: PanelSettings): PanelPlacement[] => {
  if (!Number.isInteger(columns) || columns < 1 || columns > MAX_PANEL_COPIES) {
    throw new Error('Choose between 1 and 36 columns.')
  }
  if (separation === 'vcuts') gap = VCUT_STRIP_WIDTH
  if (separation !== 'vcuts' && (!Number.isFinite(gap) || gap < 2 || gap > 5)) throw new Error('Choose a routing gap between 2 and 5 mm.')
  const quantity = sources.reduce((sum, source) => sum + source.quantity, 0)
  if (quantity < 1 || quantity > MAX_PANEL_COPIES || sources.some(s => !Number.isInteger(s.quantity) || s.quantity < 1)) {
    throw new Error('Use between 1 and 36 total copies.')
  }
  if (!validRailWidth(railWidth)) throw new Error('Choose a rail width between 5 and 20 mm.')
  const margin = railWidth + (separation === 'vcuts' ? 0 : gap)
  const marginX = frame === 'frame' || frame === 'railslr' ? margin : 0
  const marginY = frame === 'frame' || frame === 'railstb' ? margin : 0
  const placements: PanelPlacement[] = []
  let x = marginX, y = marginY, rowHeight = 0
  for (const [source, { bounds, quantity }] of sources.entries()) {
    for (let copy = 0; copy < quantity; copy++) {
      placements.push({ source, x: x - bounds.x, y: y - bounds.y, rotation: 0 })
      x += bounds.width + gap
      rowHeight = Math.max(rowHeight, bounds.height)
      if (placements.length % columns === 0) {
        x = marginX
        y += rowHeight + gap
        rowHeight = 0
      }
    }
  }
  return placements
}

export const placedBounds = (bounds: BoardPackage['bounds'], placement: PanelPlacement) => {
  const { x, y, width, height } = bounds
  const cos = Math.round(Math.cos(placement.rotation * Math.PI / 180))
  const sin = Math.round(Math.sin(placement.rotation * Math.PI / 180))
  return {
    x: placement.x + cos * x - sin * y + Math.min(cos * width, 0) + Math.min(-sin * height, 0),
    y: placement.y + sin * x + cos * y + Math.min(sin * width, 0) + Math.min(cos * height, 0),
    width: Math.abs(cos) * width + Math.abs(sin) * height,
    height: Math.abs(sin) * width + Math.abs(cos) * height,
  }
}

export const panelBounds = (sources: PanelSourceLayout[], placements: PanelPlacement[], gap: number, railWidth = PANEL_RAIL, separation: SeparationMode = 'mousebites', frame: PanelFrame = 'frame', _padToMinimum = true) => {
  const rectangles = placements.map(placement => placedBounds(sources[placement.source]!.bounds, placement))
  if (!validRailWidth(railWidth)) throw new Error('Choose a rail width between 5 and 20 mm.')
  const margin = railWidth + (separation === 'vcuts' ? 0 : gap)
  const marginX = frame === 'frame' || frame === 'railslr' ? margin : 0
  const marginY = frame === 'frame' || frame === 'railstb' ? margin : 0
  const x = Math.min(...rectangles.map(rect => rect.x)) - marginX
  const y = Math.min(...rectangles.map(rect => rect.y)) - marginY
  const width = Math.max(...rectangles.map(rect => rect.x + rect.width)) + marginX - x
  const height = Math.max(...rectangles.map(rect => rect.y + rect.height)) + marginY - y
  // Retain the legacy argument for callers restoring older saved panels.
  // A framed V-cut panel always meets the machine's minimum dimensions.
  const extraX = separation === 'vcuts' ? Math.max(0, 70 - width) : 0
  const extraY = separation === 'vcuts' ? Math.max(0, 70 - height) : 0
  return { x: x - extraX / 2, y: y - extraY / 2, width: width + extraX, height: height + extraY }
}

export const assertPanelSize = ({ width, height }: BoardPackage['bounds']) => {
  const scale = 1200 / 25.4
  if (Math.ceil(width * scale) * Math.ceil(height * scale) > MAX_PANEL_PIXELS) {
    throw new Error('This layout exceeds 256 megapixels at 1200 DPI. Reduce the number of copies or change the layout.')
  }
}

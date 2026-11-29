import type { BoardPackage } from '../boardPackage'
import { makeManufacturingZip, placedPath, prepareFabrication, type InkPlacement } from '../manufacturingZip'
import type { Composition } from '../project'
import { buildPanelCam, type PanelRings } from './panelCam'
import { assertPanelSize, panelBounds, REQUIRED_PANEL_FRAME, PANEL_RAIL, validPanelTabs, validRoutingRadius, validRailWidth, type PanelFrame, type PanelEngine, type SeparationMode, type FiducialSide, type PanelPlacement, type PanelTabs } from './panelLayout'

const ringPath = (rings: PanelRings) => rings.map(ring => `M${ring.map(point => point.join(',')).join(' L')} Z`).join(' ')

export const buildPanel = async (name: string, projects: Composition[], placements: PanelPlacement[], options: { engine?: PanelEngine; frame?: PanelFrame; padToMinimum?: boolean; kikitTabCount?: number; gap: number; railWidth?: number; separation?: SeparationMode; routingRadius?: number; fiducialSide?: FiducialSide; signal?: AbortSignal; tabs?: PanelTabs }) => {
  const { engine = 'browser', padToMinimum = false, kikitTabCount = 2, gap, separation = 'mousebites', railWidth = PANEL_RAIL, routingRadius = 0, fiducialSide = 'none', signal, tabs } = options
  const frame = REQUIRED_PANEL_FRAME
  if (!validRailWidth(railWidth)) throw new Error('Choose a rail width between 5 and 20 mm.')
  if (separation === 'mousebites' && !validRoutingRadius(routingRadius)) throw new Error('Choose a routing radius between 0 and 1 mm.')
  if (separation === 'mousebites' && tabs && !validPanelTabs(tabs)) throw new Error('Choose between one and four tabs per selected edge.')
  assertPanelSize(panelBounds(projects.map(project => ({ bounds: project.board.bounds, quantity: 1 })), placements, gap, railWidth, separation, engine === 'kikit' ? frame : 'frame', engine === 'kikit' ? padToMinimum : true))
  const fabrications = projects.map(project => {
    try { return prepareFabrication(project) } catch (error) {
      throw new Error(`${project.board.name}: ${error instanceof Error ? error.message : String(error)}`)
    }
  })
  const copperLayers = fabrications[0]!.copperLayers
  if (fabrications.some(fab => fab.copperLayers !== copperLayers)) throw new Error('All designs must have the same number of copper layers.')
  const cam = await buildPanelCam({
    engine, frame, padToMinimum, kikitTabCount, copperLayers, gap, placements, rail: railWidth, separation, routingRadius, fiducialSide, tabs,
    sources: projects.map((project, i) => ({
      name: project.board.name,
      bounds: project.board.bounds,
      files: fabrications[i]!.files,
    })),
  }, signal)
  const [x, y, right, bottom] = cam.bounds
  assertPanelSize({ x, y, width: right - x, height: bottom - y })
  const biteRadius = cam.biteDiameter / 2
  const biteHoles = ringPath(cam.bites.map(([cx, cy]) => Array.from({ length: 32 }, (_, i) => {
    const theta = i * 2 * Math.PI / 32
    return [cx + biteRadius * Math.cos(theta), cy + biteRadius * Math.sin(theta)]
  })))
  const ink: InkPlacement[] = placements.map((placement, i) => ({
    ...placement,
    project: projects[placement.source]!,
    outline: ringPath(cam.boardOutlines[i]!),
    localOutline: ringPath(cam.localOutlines[placement.source]!),
  }))
  const board: BoardPackage = {
    name,
    bounds: { x, y, width: right - x, height: bottom - y },
    outline: ringPath(cam.outline),
    holes: [biteHoles, ...ink.map(placement => placedPath(placement.project.board.holes, placement))].join(' '),
    layers: {},
    fabrication: { version: 1, originMm: [0, 0], copperLayers, files: cam.files },
  }
  const project: Composition = {
    version: 1, board, artwork: [], mask: '#101820', side: 'front', silk: false, fabrication: true,
  }
  const minimumSizeWarning = engine === 'kikit' && separation === 'vcuts' && (right - x < 70 || bottom - y < 70)
    ? 'JLCPCB requires V-cut panels of at least 70 × 70 mm. Add copies, add minimum-size padding, or use mouse bites.' : ''
  const warnings = [...(cam.warnings ?? []), ...(minimumSizeWarning ? [minimumSizeWarning] : [])]
  const color = { placements: ink, biteHoles, warnings }
  return { board, biteHoles, warnings, cornerRoutingDiameter: cam.cornerRoutingDiameter, engine: cam.engine, scores: cam.scores, fiducials: cam.fiducials, download: () => makeManufacturingZip(project, color) }
}

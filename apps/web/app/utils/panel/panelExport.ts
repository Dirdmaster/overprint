import type { BoardPackage } from '../boardPackage'
import { makeManufacturingZip, placedPath, prepareFabrication, type InkPlacement } from '../manufacturingZip'
import type { Composition } from '../project'
import { buildPanelCam, type PanelCamJob, type PanelCamResult, type PanelRings } from './panelCam'
import { nativePanelPreview } from './nativePreview'
import { polygonRings } from '../enigPaint'
import { ensureFabrication } from '../ensureFabrication'
import { assertPanelSize, panelBounds, REQUIRED_PANEL_FRAME, PANEL_RAIL, validPanelTabs, validRoutingRadius, validRailWidth, type PanelFrame, type PanelEngine, type SeparationMode, type FiducialSide, type PanelPlacement, type PanelTabs } from './panelLayout'

const ringPath = (rings: PanelRings) => rings.map(ring => `M${ring.map(point => point.join(',')).join(' L')} Z`).join(' ')

export const buildPanel = async (name: string, projects: Composition[], placements: PanelPlacement[], options: { engine?: PanelEngine; frame?: PanelFrame; padToMinimum?: boolean; kikitTabCount?: number; gap: number; railWidth?: number; separation?: SeparationMode; routingRadius?: number; fiducialSide?: FiducialSide; signal?: AbortSignal; tabs?: PanelTabs }) => {
  const { engine = 'browser', padToMinimum = false, kikitTabCount = 2, gap, separation = 'mousebites', railWidth = PANEL_RAIL, routingRadius = 0, fiducialSide = 'none', signal, tabs } = options
  const frame = REQUIRED_PANEL_FRAME
  if (!validRailWidth(railWidth)) throw new Error('Choose a rail width between 5 and 20 mm.')
  if (separation === 'mousebites' && !validRoutingRadius(routingRadius)) throw new Error('Choose a routing radius between 0 and 1 mm.')
  if (separation === 'mousebites' && tabs && !validPanelTabs(tabs)) throw new Error('Choose between one and four tabs per selected edge.')
  assertPanelSize(panelBounds(projects.map(project => ({ bounds: project.board.bounds, quantity: 1 })), placements, gap, railWidth, separation, engine === 'kikit' ? frame : 'frame', engine === 'kikit' ? padToMinimum : true))
  // A pinned input snapshot owns both this preview and its later package.
  const frozenProjects = JSON.parse(JSON.stringify(projects)) as Composition[]
  const frozenPlacements = JSON.parse(JSON.stringify(placements)) as PanelPlacement[]
  const layers = (project: Composition) => project.board.fabrication?.copperLayers ?? project.board.pcbSource?.copperLayers ?? project.board.copperLayers
  const copperLayers = frozenProjects.map(layers).find(value => value !== undefined) ?? 2
  if (!copperLayers || ![2, 4].includes(copperLayers)) throw new Error('Native fabrication with two or four copper layers is required.')
  if (frozenProjects.some(project => layers(project) !== undefined && layers(project) !== copperLayers)) throw new Error('All designs must have the same number of copper layers.')
  const settings = JSON.parse(JSON.stringify({ engine, frame, padToMinimum, kikitTabCount, copperLayers, gap, placements: frozenPlacements, rail: railWidth, separation, routingRadius, fiducialSide, tabs })) as Omit<PanelCamJob, 'sources'>
  let sources: Promise<PanelCamJob['sources']> | undefined
  const fabricationSources = (operationSignal?: AbortSignal) => sources ??= (async () => {
    const result: PanelCamJob['sources'] = []
    // Each plotter owns a KiCad WASM heap and pthreads. Bound memory by
    // plotting one unique design at a time, regardless of its copy count.
    for (const project of frozenProjects) {
      try {
        const complete = await ensureFabrication(project, operationSignal)
        if (complete.board.fabrication!.copperLayers !== copperLayers) throw new Error('All designs must have the same number of copper layers.')
        result.push({ name: project.board.name, bounds: project.board.bounds, files: prepareFabrication(complete).files })
      } catch (error) { throw new Error(`${project.board.name}: ${error instanceof Error ? error.message : String(error)}`) }
    }
    return result
  })().catch(error => { sources = undefined; throw error })
  const cam = engine === 'kikit'
    ? await nativePanelPreview({ ...settings, sources: frozenProjects.map(project => ({ name: project.board.name, outline: project.board.outline })) }, signal)
    : await buildPanelCam({ ...settings, preview: true, sources: frozenProjects.map(project => ({
      name: project.board.name, bounds: project.board.bounds,
      outline: polygonRings(project.board.outline).map(ring => ring.map(({ X, Y }) => [X / 100000, Y / 100000])),
    })) }, signal)
  const [x, y, right, bottom] = cam.bounds
  assertPanelSize({ x, y, width: right - x, height: bottom - y })
  const biteRadius = cam.biteDiameter / 2
  const biteHoles = ringPath(cam.bites.map(([cx, cy]) => Array.from({ length: 32 }, (_, i) => {
    const theta = i * 2 * Math.PI / 32
    return [cx + biteRadius * Math.cos(theta), cy + biteRadius * Math.sin(theta)]
  })))
  const ink: InkPlacement[] = frozenPlacements.map((placement, i) => ({
    ...placement,
    project: frozenProjects[placement.source]!,
    outline: ringPath(cam.boardOutlines[i]!),
    localOutline: ringPath(cam.localOutlines[placement.source]!),
  }))
  const board: BoardPackage = {
    name,
    bounds: { x, y, width: right - x, height: bottom - y },
    outline: ringPath(cam.outline),
    holes: [biteHoles, ...ink.map(placement => placedPath(placement.project.board.holes, placement))].filter(path => path.trim()).join(' '),
    layers: {},
  }
  const project: Composition = {
    version: 1, board, artwork: [], mask: '#101820', side: 'front', silk: false, fabrication: true,
  }
  const minimumSizeWarning = engine === 'kikit' && separation === 'vcuts' && (right - x < 70 || bottom - y < 70)
    ? 'JLCPCB requires V-cut panels of at least 70 × 70 mm. Add copies, add minimum-size padding, or use mouse bites.' : ''
  let warnings = [...(cam.warnings ?? []), ...(minimumSizeWarning ? [minimumSizeWarning] : [])]
  let checksComplete = false
  let fabrication: Promise<PanelCamResult> | undefined
  let packageResult: Promise<Blob> | undefined
  const prepare = (operationSignal?: AbortSignal) => fabrication ??= fabricationSources(operationSignal).then(sources => buildPanelCam({ ...settings, sources, snapshot: cam }, operationSignal))
    .then(result => {
      warnings = [...new Set([...warnings, ...result.warnings])]
      checksComplete = true
      return result
    }).catch(error => { fabrication = undefined; throw error })
  const download = (exportSignal?: AbortSignal) => packageResult ??= (async () => {
    const operationSignal = signal && exportSignal ? AbortSignal.any([signal, exportSignal]) : signal ?? exportSignal
    operationSignal?.throwIfAborted()
    const result = await prepare(operationSignal)
    const complete: Composition = { ...project, board: { ...board, fabrication: { version: 1, originMm: [0, 0], copperLayers, files: result.files } } }
    operationSignal?.throwIfAborted()
    const zip = await makeManufacturingZip(complete, { placements: ink, biteHoles, warnings }, operationSignal)
    operationSignal?.throwIfAborted()
    return zip
  })().catch(error => { packageResult = undefined; throw error })
  return { board, biteHoles, warnings, checksComplete, getWarnings: () => warnings, hasFabricationChecks: () => checksComplete,
    cornerRoutingDiameter: cam.cornerRoutingDiameter, engine: cam.engine, scores: cam.scores, fiducials: cam.fiducials, download }
}

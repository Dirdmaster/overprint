import { usePlacementGuides } from '../../../apps/web/app/composables/canvas/usePlacementGuides'
import { defaultPlacement, placementGrid, resolvePlacement, validatePlacement, type PlacementSide, type PlacementBounds, type PlacementRegion } from '../../../apps/web/app/utils/placement'
import { useTextDrawing } from '../../../apps/web/app/composables/artwork/useTextDrawing'
import type { TextDefinition } from '../../../apps/web/app/utils/textDrawing'
import { useDrawing } from '../../../apps/web/app/composables/artwork/useDrawing'
import { renderDrawing, type ShapeDefinition } from '../../../apps/web/app/utils/drawing'
import { createApp, effectScope, ref, watch } from 'vue'
import { useCanvasToolState } from '../../../apps/web/app/composables/canvas/useCanvasToolState'
import { useCanvasView } from '../../../apps/web/app/composables/canvas/useCanvasView'
import { useLivePaint } from '../../../apps/web/app/composables/artwork/useLivePaint'
import { createControls, type EditorControls } from './controls'
import { createEditorState, editorStateKey } from '../../../apps/web/app/composables/editor/editorState'
import { useArtwork } from '../../../apps/web/app/composables/artwork/useArtwork'
import { useComposition } from '../../../apps/web/app/composables/project/useComposition'
import { readArtwork, isArtworkLocked } from '../../../apps/web/app/utils/artwork'
import { parseProject, validateProjectBoard, assertProjectSize, type Composition } from '../../../apps/web/app/utils/project'
import { importBoardFile } from '../../../apps/web/app/utils/importBoardFile'
import ImportWorker from '../../../apps/web/app/workers/kicadImport?worker&inline'
import type { BoardPackage } from '../../../apps/web/app/utils/boardPackage'
import { normalizeHex } from '../../../apps/web/app/utils/paintColor'
import { boardSurface } from '../../../apps/web/app/utils/boardSurface'

/** Import board geometry without resetting a host's current editing session. */
export const readBoard = (file: File, signal?: AbortSignal): Promise<BoardPackage> =>
  importBoardFile(file, signal, () => new ImportWorker())

/** Use the same validated manufacturing pipeline as the standalone app. */
export const exportManufacturingZip = async (document: EditorDocument) => {
  const project = await parseProject(JSON.stringify(document))
  const { makeManufacturingZip } = await import('../../../apps/web/app/utils/manufacturingZip')
  return makeManufacturingZip(project)
}

export type EditorDocument = Composition
export type EditorOptions = { side?: 'front' | 'back'; mask?: string }
export type GraphicTransform = { x?: number; y?: number; width?: number; height?: number; rotation?: number }
export type GraphicPlacement = { name: string; side: 'front' | 'back'; x: number; y: number; width: number; height: number }
export type PreviewOptions = { side?: 'front' | 'back'; width?: number; signal?: AbortSignal }
export type GraphicImportOptions = { signal?: AbortSignal; deadline?: number }
export interface EditorController extends EditorControls {
  getPlacementGrid(side?: PlacementSide): ReturnType<typeof placementGrid>
  resolvePlacement(reference: string, side: PlacementSide, width: number, height: number): PlacementBounds
  setPlacementGridVisible(visible: boolean): void
  setPlacementCellSize(size: number): void
  addPlacementRegion(region: Omit<PlacementRegion, 'id'>): string
  removePlacementRegion(id: string): void
  renderPreview(options?: PreviewOptions): Promise<Blob>
  getDocument(): EditorDocument
  subscribe(listener: () => void): () => void
  loadBoard(file: File): Promise<void>
  replaceBoard(board: BoardPackage, options?: { allowBoundsChange?: boolean }): void
  restore(document: EditorDocument, options?: { signal?: AbortSignal }): Promise<boolean>
  addGraphic(file: File): Promise<void>
  addGraphicAt(file: File, placement: GraphicPlacement, options?: GraphicImportOptions): Promise<string>
  replaceGraphic(id: string, file: File, options?: GraphicImportOptions): Promise<void>
  recolorGraphic(id: string, from: string | null, to: string): void
  transformGraphic(id: string, patch: GraphicTransform): void
  removeGraphic(id: string): void
  addText(drawing: TextDefinition, x: number, y: number, options?: GraphicImportOptions & { side?: 'front' | 'back' }): Promise<string | null>
  editText(id: string, patch: Partial<TextDefinition>, options?: GraphicImportOptions): Promise<boolean>
  addShape(drawing: ShapeDefinition, x: number, y: number): string
  editShape(id: string, patch: Partial<ShapeDefinition>): void
  convertToSvg(id: string): void
  undo(): void
  redo(): void
  setSide(side: 'front' | 'back'): void
  destroy(): void
}
const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value))
const sessions = new WeakMap<EditorController, ReturnType<typeof initialize>>()
const initialize = (board: BoardPackage, options: EditorOptions) => {
  board = copy(board)
  validateProjectBoard(board)
  assertProjectSize(JSON.stringify({ board }))
  if (options.mask && !/^#[\da-f]{6}$/i.test(options.mask)) throw new Error('Invalid mask color.')
  if (options.side && !['front', 'back'].includes(options.side)) throw new Error('Invalid board side.')
  const state = createEditorState()
  const context = createApp({})
  context.provide(editorStateKey, state)
  const scope = effectScope()
  const data = scope.run(() => context.runWithContext(() => ({ artwork: useArtwork(), drawing: useDrawing(), textDrawing: useTextDrawing(), composition: useComposition(), view: useCanvasView(), paint: useLivePaint(), guides: usePlacementGuides(), tools: useCanvasToolState() })))!
  data.composition.openBoard(copy(board))
  data.composition.maskColor.value = options.mask || '#161616'
  data.composition.side.value = options.side || 'front'
  return { id: Symbol('editor-session'), state, scope, ...data, alive: ref(true), mounted: false }
}
export const editorSession = (controller: EditorController) => {
  const session = sessions.get(controller)
  if (!session?.alive.value) throw new Error('This editor has been disposed.')
  return session
}
export const createEditor = (board: BoardPackage, options: EditorOptions = {}): EditorController => {
  const session = initialize(board, options)
  const { composition: c, artwork: a } = session
  const listeners = new Set<() => void>()
  let request: AbortController | undefined
  let generation = 0
  let revision = 0
  const live = () => { if (!session.alive.value) throw new Error('This editor has been disposed.') }
  const reset = () => { request?.abort(); generation++ }
  const transform = (patch: GraphicTransform) => {
    const keys = Object.keys(patch)
    if (!keys.length || keys.some(key => !['x', 'y', 'width', 'height', 'rotation'].includes(key))) throw new Error('Invalid graphic transform.')
    for (const [key, value] of Object.entries(patch)) {
      if (typeof value !== 'number' || !Number.isFinite(value) || Math.abs(value) >= 100000 || (['width', 'height'].includes(key) && value <= 0)) throw new Error('Invalid graphic transform.')
    }
  }
  const graphic = (id: string) => {
    live()
    const item = a.items.value.find(item => item.id === id)
    if (!item || item.kind || item.nativeSilk) throw new Error('Unknown editable graphic.')
    if (isArtworkLocked(a.items.value, id)) throw new Error('This artwork is locked.')
    return item
  }
  const controller: EditorController = {
    ...createControls(session),
    getPlacementGrid(side = c.side.value as PlacementSide) { live(); return copy(placementGrid(c.board.value!.bounds, c.placement.value, side)) },
    resolvePlacement(reference, side, width, height) { live(); return resolvePlacement(c.board.value!.bounds, c.placement.value, reference, side, width, height) },
    setPlacementGridVisible(visible) { live(); session.guides.visible.value = !!visible; if (!visible) { session.guides.drawing.value = false; session.guides.pending.value = undefined } },
    setPlacementCellSize(size) { live(); c.placement.value = copy(validatePlacement({ ...c.placement.value, cellSize: size }, c.board.value!.bounds)) },
    addPlacementRegion(region) { live(); const id = crypto.randomUUID(); c.placement.value = copy(validatePlacement({ ...c.placement.value, regions: [...c.placement.value.regions, { ...region, name: region.name.trim(), id }] }, c.board.value!.bounds)); return id },
    removePlacementRegion(id) { live(); c.placement.value = { ...c.placement.value, regions: c.placement.value.regions.filter(region => region.id !== id) } },
    async renderPreview({ side = c.side.value as PlacementSide, width = 1024, signal } = {}) {
      live(); signal?.throwIfAborted()
      if (!['front', 'back'].includes(side) || !Number.isInteger(width) || width < 64 || width > 2048) throw new Error('Choose a front/back preview and an integer width from 64 to 2048 pixels.')
      const current = revision
      const project = controller.getDocument()
      const rendered = await boardSurface(project.board, project.artwork, side, project.silk, project.mask, project.fabrication)
      live(); signal?.throwIfAborted()
      if (revision !== current) throw new Error('The document changed while rendering. Inspect it again before previewing.')
      const scale = Math.min(width / rendered.width, 2048 / rendered.height)
      const canvas = document.createElement('canvas')
      canvas.width = Math.max(1, Math.round(rendered.width * scale)); canvas.height = Math.max(1, Math.round(rendered.height * scale))
      const context = canvas.getContext('2d')!
      if (side === 'back') { context.translate(canvas.width, 0); context.scale(-1, 1) }
      context.drawImage(rendered, 0, 0, canvas.width, canvas.height)
      const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob(value => value ? resolve(value) : reject(new Error('The preview could not be encoded.')), 'image/png'))
      live(); signal?.throwIfAborted()
      if (revision !== current) throw new Error('The document changed while rendering. Inspect it again before previewing.')
      return blob
    },
    getDocument() {
      live()
      return copy({ version: 1, board: c.board.value!, artwork: a.items.value, side: c.side.value,
        silk: c.silk.value, mask: c.maskColor.value, fabrication: c.components.value, palette: c.palette.value, placement: c.placement.value })
    },
    subscribe(listener) { live(); listeners.add(listener); return () => { listeners.delete(listener) } },
    async loadBoard(file) {
      live(); reset()
      const currentGeneration = generation
      const current = new AbortController(); request = current
      const next = await readBoard(file, current.signal)
      if (current.signal.aborted || !session.alive.value || generation !== currentGeneration) return
      c.openBoard(next); session.guides.pending.value = undefined; session.guides.drawing.value = false; c.maskColor.value = options.mask || '#161616'
    },
    replaceBoard(next, { allowBoundsChange = false } = {}) {
      live(); validateProjectBoard(next); assertProjectSize(JSON.stringify({ board: next }))
      const bounds = c.board.value!.bounds
      if (typeof allowBoundsChange !== 'boolean') throw new Error('Invalid bounds refresh option.')
      if (!allowBoundsChange && ['x','y','width','height'].some(key => bounds[key as keyof typeof bounds] !== next.bounds[key as keyof typeof bounds]))
        throw new Error('Board refresh requires the same coordinate bounds. Load a new board to reset artwork.')
      try { validatePlacement(c.placement.value, next.bounds) }
      catch { throw new Error('Named placement regions extend outside the new board bounds. Review those regions before refreshing.') }
      reset(); c.board.value = copy(next)
    },
    async restore(document, options = {}) {
      live(); const nextGeneration = ++generation
      const parsed = await parseProject(JSON.stringify(document))
      if (!session.alive.value || generation !== nextGeneration || options.signal?.aborted) return false
      request?.abort(); session.guides.pending.value = undefined; session.guides.drawing.value = false; a.reset(); c.board.value = parsed.board; a.items.value = parsed.artwork
      c.side.value = parsed.side; c.silk.value = parsed.silk; c.maskColor.value = parsed.mask; c.components.value = parsed.fabrication; c.placement.value = parsed.placement ?? defaultPlacement(); c.palette.value = parsed.palette ?? []
      return true
    },
    async addGraphic(file) {
      live(); const current = generation
      const graphic = await readArtwork(file)
      if (!session.alive.value || current !== generation) return
      if (!a.canAdd.value) throw new Error('This project already has 100 layers, folders, and graphics.')
      const b = c.board.value!.bounds
      const width = Math.min(b.width * .5, b.height * .5 * graphic.ratio)
      const height = width / graphic.ratio
      const id = crypto.randomUUID()
      a.checkpoint()
      a.items.value.push({ id, name: file.name, source: graphic.source, side: c.side.value,
        parentId: a.destination(c.side.value), x: b.x + (b.width-width)/2, y: b.y + (b.height-height)/2,
        width, height, rotation: 0, visible: true })
      a.selection.value = id
    },
    async addGraphicAt(file, placement, { signal, deadline } = {}) {
      live()
      const guard = () => {
        signal?.throwIfAborted()
        if (deadline !== undefined && (!Number.isFinite(deadline) || Date.now() >= deadline)) throw new Error('The artwork import deadline expired.')
      }
      guard()
      const { name, side, x, y, width, height } = placement
      if (typeof name !== 'string' || !name.trim() || name.length > 200 || !['front', 'back'].includes(side)) throw new Error('Invalid graphic name or board side.')
      transform({ x, y, width, height })
      const current = revision
      const imported = await readArtwork(file)
      live()
      guard()
      if (revision !== current) throw new Error('The document changed while importing. Inspect it and retry.')
      if (!a.canAdd.value) throw new Error('This project already has 100 layers, folders, and graphics.')
      const id = crypto.randomUUID()
      a.checkpoint()
      a.items.value.push({ id, name, side, x, y, width, height, source: imported.source, rotation: 0, visible: true })
      if (side === c.side.value) a.selection.value = id
      return id
    },
    async replaceGraphic(id, file, { signal, deadline } = {}) {
      const guard = () => {
        signal?.throwIfAborted()
        if (deadline !== undefined && (!Number.isFinite(deadline) || Date.now() >= deadline)) throw new Error('The artwork import deadline expired.')
      }
      const item = graphic(id)
      if (item.library) throw new Error('Detach linked artwork before replacing its SVG.')
      guard()
      const current = revision
      const imported = await readArtwork(file)
      live(); guard()
      if (revision !== current) throw new Error('The document changed while importing. Inspect it and retry.')
      graphic(id)
      a.edit(id, { source: imported.source, drawing: undefined, gold: undefined })
    },
    recolorGraphic(id, from, to) {
      const item = graphic(id)
      if (item.library) throw new Error('Detach linked artwork before recolouring its SVG.')
      if (item.gold) throw new Error('ENIG artwork is a material opening, not printable ink.')
      const next = normalizeHex(to), previous = from === null ? null : normalizeHex(from)
      if (!next || (from !== null && !previous)) throw new Error('Use hex colours for recolouring.')
      const context = document.createElement('canvas').getContext('2d')!
      const matches = (value: string) => {
        if (/^(none|inherit|transparent|currentcolor)$/i.test(value) || /^url\(/i.test(value)) return false
        if (previous === null) return true
        context.fillStyle = '#010203'; context.fillStyle = value
        return normalizeHex(context.fillStyle) === previous
      }
      if (item.drawing?.type === 'shape') {
        const drawing = { ...item.drawing }
        if (matches(drawing.fill)) drawing.fill = next
        if (matches(drawing.stroke)) drawing.stroke = next
        if (JSON.stringify(drawing) === JSON.stringify(item.drawing)) return
        a.edit(id, { source: renderDrawing(drawing).source, drawing })
        return
      }
      const doc = new DOMParser().parseFromString(item.source, 'image/svg+xml')
      const root = doc.documentElement
      if (!root.hasAttribute('fill') && matches('#000000')) root.setAttribute('fill', next)
      for (const node of [root, ...root.querySelectorAll('*')]) {
        for (const attribute of ['fill', 'stroke', 'stop-color', 'color']) {
          const value = node.getAttribute(attribute)
          if (value !== null && matches(value)) node.setAttribute(attribute, next)
        }
        if (node.localName === 'stop' && !node.hasAttribute('stop-color') && matches('#000000')) node.setAttribute('stop-color', next)
      }
      const source = new XMLSerializer().serializeToString(root)
      const drawing = item.drawing?.type === 'text' && matches(item.drawing.fill) ? { ...item.drawing, fill: next } : item.drawing
      if (source !== item.source) a.edit(id, { source, drawing })
    },
    transformGraphic(id, patch) {
      graphic(id); transform(patch)
      if (!a.canPatch(id, patch)) throw new Error('This artwork or a linked graphic is locked.')
      a.edit(id, copy(patch))
    },
    removeGraphic(id) {
      const item = graphic(id)
      if (item.library && a.items.value.some(member => member.library?.instanceId === item.library!.instanceId && isArtworkLocked(a.items.value, member.id))) throw new Error('A linked graphic is locked.')
      a.remove(id)
    },
    addText(drawing, x, y, { signal, deadline, side = c.side.value as PlacementSide } = {}) {
      live()
      const current = revision
      const guard = () => {
        live(); signal?.throwIfAborted()
        if (deadline !== undefined && (!Number.isFinite(deadline) || Date.now() >= deadline)) throw new Error('The text command expired.')
        if (revision !== current) throw new Error('The document changed while outlining text. Inspect it and retry.')
      }
      guard()
      return session.textDrawing.addText(drawing, side, x, y, guard, side === c.side.value)
    },
    editText(id, patch, { signal, deadline } = {}) {
      live()
      const current = revision
      const guard = () => {
        live(); signal?.throwIfAborted()
        if (deadline !== undefined && (!Number.isFinite(deadline) || Date.now() >= deadline)) throw new Error('The text command expired.')
        if (revision !== current) throw new Error('The document changed while outlining text. Inspect it and retry.')
      }
      guard()
      return session.textDrawing.editText(id, patch, undefined, guard)
    },
    addShape(drawing, x, y) { live(); return session.drawing.addShape(drawing, c.side.value, x, y) },
    editShape(id, patch) { live(); session.drawing.editShape(id, patch) },
    convertToSvg(id) { live(); session.drawing.convertToSvg(id) },
    undo() { live(); a.undo() }, redo() { live(); a.redo() },
    setSide(side) { live(); if (!['front','back'].includes(side)) throw new Error('Invalid board side.'); c.side.value = side },
    destroy() { if (!session.alive.value) return; reset(); listeners.clear(); session.alive.value = false; session.scope.stop() },
  }
  session.scope.run(() => watch(c.board, () => {
    session.view.modelView.value = false
    session.view.zoom.value = 1
    session.view.pan.value = { x: 0, y: 0 }
  }, { flush: 'sync' }))
  sessions.set(controller, session)
  session.scope.run(() => watch([a.items, c.board, c.side, c.silk, c.maskColor, c.components, c.placement, c.palette], () => {
    revision++
    for (const listener of listeners) listener()
  }, { deep: true, flush: 'sync' }))
  return controller
}

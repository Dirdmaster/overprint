import { disposePanelCam } from '~/utils/panel/panelCam'
import { buildPanel } from '~/utils/panel/panelExport'
import {
  REQUIRED_PANEL_FRAME,
  type PanelEngine,
  layoutPanel,
  panelBounds,
  MAX_PANEL_DESIGNS,
  placedBounds,
  validPanelTabs,
  validRailWidth,
  validRoutingRadius,
  type SeparationMode,
  type TabEdge,
  type FiducialSide,
  type PanelTabs,
  type Rotation,
  type PanelPlacement
} from '~/utils/panel/panelLayout'
import {
  listPanels,
  loadPanel,
  pinDesign,
  readPanel,
  savePanel,
  type PanelDesign,
  type PanelSummary
} from '~/utils/panel/panelStore'
import { listProjects, loadProject, saveProject, type WorkspaceProjectRecord } from '~/utils/workspaceStore'
import { readBoardFile } from '~/utils/readBoardFile'
import { attachMatchingPcbSource } from '~/utils/repairPcbSource'
import { useWorkspaceNotice } from '../project/useWorkspaceNotice'

export const usePanelBuilder = () => {
  const route = useRoute()
  const { t } = useI18n()
  const workspace = shallowRef<WorkspaceProjectRecord[]>([])
  const selected = ref('')
  const designs = shallowRef<PanelDesign[]>([])
  const savedPanels = shallowRef<PanelSummary[]>([])
  const savedPanelId = ref('')
  const savedRevision = ref(0)
  const panelName = ref('')
  const { notice, show: showNotice, dismiss: dismissNotice } = useWorkspaceNotice()
  const latestSource = (id: string) => workspace.value.find((record) => record.id === id)
  const sourceChanged = (design: PanelDesign) => {
    const latest = latestSource(design.record.id)
    return (
      !!latest &&
      latest.revision > design.record.revision &&
      (latest.composition !== design.record.composition || latest.name !== design.record.name)
    )
  }
  const reloadWorkspace = async () => {
    const [projects, panels] = await Promise.all([listProjects(), listPanels()])
    workspace.value = projects
    savedPanels.value = panels
  }
  const adjusted = shallowRef<PanelPlacement[]>()
  const stackupConfirmed = ref(false)
  const mixed = computed(() => designs.value.length > 1)
  const available = computed(() =>
    workspace.value.filter(
      (record) => !designs.value.some((design) => design.record.id === record.id)
    )
  )
  const rows = ref(1)
  const columns = ref(2)
  const preferredEngine = ref<PanelEngine>('browser')
  const engine = ref<PanelEngine>('browser')
  const frame = REQUIRED_PANEL_FRAME
  const padToMinimum = ref(false)
  const gap = ref(2.5)
  const railWidth = ref(5)
  const separation = ref<SeparationMode>('mousebites')
  const routingRadius = ref(0.5)
  const fiducialSide = ref<FiducialSide>('none')
  const controlledTabs = ref(false)
  const optimizeTabs = ref(false)
  const tabEdges = ref<TabEdge[]>(['left', 'right'])
  const tabCount = ref(2)
  const tabOverrides = shallowRef<Record<string, TabEdge[]>>({})
  const tabs = computed<PanelTabs | undefined>(() => {
    if (engine.value === 'kikit' || !controlledTabs.value || separation.value === 'vcuts') return
    const edges = [...tabEdges.value]
    return optimizeTabs.value ? { mode: 'optimized', edges } : { edges, count: tabCount.value }
  })
  const copyKey = (placements: PanelPlacement[], index: number) => {
    const source = placements[index]!.source
    const ordinal = placements.slice(0, index).filter(copy => copy.source === source).length
    return `${designs.value[source]!.record.id}/${ordinal}`
  }
  const side = ref<'front' | 'back'>('front')
  const busy = ref(false)
  const packaging = ref(false)
  const ready = ref(false)
  const error = ref('')
  type BuiltPreview = Awaited<ReturnType<typeof buildPanel>>
  const preview = shallowRef<BuiltPreview>()
  const checking = ref(false)
  const previewError = ref('')
  const pending = shallowRef<{
    designName: string
    designs: PanelDesign[]
    placements: PanelPlacement[]
    preview: BuiltPreview
  }>()
  const refreshConfirmed = ref(false)
  const displayed = computed(() => pending.value?.preview ?? preview.value)
  const previewProjects = computed(() => (pending.value?.designs ?? designs.value).map(design => design.project))
  const title = computed(
    () =>
      panelName.value.trim() ||
      (mixed.value ? t('panel.mixedTitle') : designs.value[0]?.record.name || t('panel.untitled'))
  )
  const sources = computed(() =>
    designs.value.map((design) => ({
      bounds: design.project.board.bounds,
      quantity: mixed.value ? design.record.quantity : rows.value * columns.value
    }))
  )
  const quantity = computed(() => sources.value.reduce((total, source) => total + source.quantity, 0))
  const missingPcbSources = computed(() => designs.value.flatMap((design, index) =>
    !design.project.board.fabrication && !design.project.board.pcbSource ? [{ index, name: design.record.name }] : []))
  const fabricationError = computed(() => {
    const layers = new Set<number>()
    for (const { record, project } of designs.value) {
      const fabrication = project.board.fabrication
      const copperLayers = fabrication?.copperLayers ?? project.board.pcbSource?.copperLayers ?? project.board.copperLayers
      if (copperLayers === undefined) continue
      if (![2, 4].includes(copperLayers))
        return t('panel.needsLayers', { name: record.name })
      layers.add(copperLayers)
    }
    return layers.size > 1 ? t('panel.layersMismatch') : ''
  })
  const layout = computed(() => {
    if (!designs.value.length) return
    try {
      if (separation.value === 'mousebites' && !validRoutingRadius(routingRadius.value)) throw new Error(t('panel.invalidRoutingRadius'))
      if (engine.value === 'kikit' && separation.value === 'mousebites' && (!Number.isInteger(tabCount.value) || tabCount.value < 1 || tabCount.value > 4)) throw new Error(t('panel.invalidTabCount'))
      if (tabs.value && !validPanelTabs(tabs.value)) throw new Error(t('panel.invalidTabCount'))
      if (!mixed.value && (!Number.isInteger(rows.value) || rows.value < 1))
        throw new Error(t('panel.invalidRows'))
      const startingLayout = layoutPanel(sources.value, { columns: columns.value, gap: gap.value, railWidth: railWidth.value, separation: separation.value, frame: frame })
      const positioned = adjusted.value ?? startingLayout
      const placements = positioned.map((placement, index) => ({
        ...placement, tabEdges: tabOverrides.value[copyKey(positioned, index)]
      }))
      return { placements, bounds: panelBounds(sources.value, placements, gap.value, railWidth.value, separation.value, frame, engine.value === 'kikit' ? padToMinimum.value : true) }
    } catch (cause) {
      return { error: cause instanceof Error ? cause.message : String(cause) }
    }
  })
  const bounds = computed(() => displayed.value?.board.bounds ?? layout.value?.bounds)
  const canDownload = computed(() =>
    !!preview.value && !checking.value && !busy.value && !packaging.value && !pending.value
  )
  const report = (cause: unknown) => {
    error.value = cause instanceof Error ? cause.message : String(cause)
  }

  watch(() => layout.value?.placements, (placements) => {
    if (!placements) return
    const activeKeys = new Set(placements.map((_, index) => copyKey(placements, index)))
    const entries = Object.entries(tabOverrides.value)
    const remaining = entries.filter(([key]) => activeKeys.has(key))
    if (remaining.length !== entries.length) tabOverrides.value = Object.fromEntries(remaining)
  })

  watch(
    [designs, rows, columns, gap, railWidth, separation],
    () => {
      adjusted.value = undefined
    },
    { flush: 'sync' }
  )
  watch(
    [engine, padToMinimum, tabCount, designs, rows, columns, gap, railWidth, separation, routingRadius, fiducialSide, adjusted, tabs, tabOverrides],
    () => {
      preview.value = undefined
      previewError.value = ''
      dismissNotice()
      error.value = ''
    },
    { flush: 'sync' }
  )

  watch([ready, layout, fabricationError, tabs, fiducialSide, separation, engine, padToMinimum, tabCount], ([loaded, current, problem, settings, markers], _, onCleanup) => {
    if (!loaded || !current?.placements || problem || preview.value) {
      checking.value = false
      return
    }
    const controller = new AbortController()
    checking.value = true
    const timer = setTimeout(async () => {
      try {
        const panel = await buildPanel(
          title.value, designs.value.map(design => design.project), current.placements,
          { engine: engine.value, frame: frame, padToMinimum: padToMinimum.value, kikitTabCount: tabCount.value, gap: gap.value, railWidth: railWidth.value, separation: separation.value, routingRadius: separation.value === 'vcuts' ? 0 : routingRadius.value, signal: controller.signal, tabs: settings, fiducialSide: markers }
        )
        if (!controller.signal.aborted) preview.value = panel
      } catch (cause) {
        if (!controller.signal.aborted) previewError.value = cause instanceof Error ? cause.message : String(cause)
      } finally {
        if (!controller.signal.aborted) checking.value = false
      }
    }, 400)
    onCleanup(() => {
      clearTimeout(timer)
      controller.abort()
    })
  })

  const addProject = async () => {
    if (!selected.value || busy.value || designs.value.length >= MAX_PANEL_DESIGNS) return
    busy.value = true
    try {
      const record = await loadProject(selected.value)
      if (!record) throw new Error(t('panel.deletedProject'))
      const pinned = await pinDesign({ ...record, quantity: 1 })
      const current = designs.value.map((design, i) => ({
        ...design,
        record: { ...design.record, quantity: sources.value[i]!.quantity }
      }))
      designs.value = [...current, pinned]
      stackupConfirmed.value = false
      selected.value = ''
    } catch (cause) {
      report(cause)
    } finally {
      busy.value = false
    }
  }

  const removeProject = (index: number) => {
    const prefix = `${designs.value[index]!.record.id}/`
    tabOverrides.value = Object.fromEntries(
      Object.entries(tabOverrides.value).filter(([key]) => !key.startsWith(prefix))
    )
    const remaining = designs.value.filter((_, i) => i !== index)
    if (designs.value.length > 1 && remaining.length === 1) {
      columns.value = Math.max(1, remaining[0]!.record.quantity || 1)
      rows.value = 1
    }
    designs.value = remaining
    stackupConfirmed.value = false
  }

  const setQuantity = (index: number, quantity: number) => {
    designs.value = designs.value.map((design, i) =>
      i === index ? { ...design, record: { ...design.record, quantity } } : design
    )
  }

  const placementBounds = (placement: PanelPlacement) =>
    placedBounds(sources.value[placement.source]!.bounds, placement)

  const setTabOverride = (index: number, edges: TabEdge[] | undefined) => {
    if (!layout.value?.placements?.[index]) return
    const key = copyKey(layout.value.placements, index)
    const next = { ...tabOverrides.value }
    if (edges) next[key] = [...edges]
    else delete next[key]
    tabOverrides.value = next
  }

  const setPlacement = (index: number, field: 'x' | 'y' | 'rotation', value: number) => {
    if (!Number.isFinite(value) || Math.abs(value) > 1000 || !layout.value?.placements) return
    adjusted.value = layout.value.placements.map((current, i) => {
      if (i !== index) return current
      const before = placementBounds(current)
      const next = {
        ...current,
        rotation: field === 'rotation' ? (value as Rotation) : current.rotation
      }
      const after = placementBounds(next)
      return {
        ...next,
        x: next.x + (field === 'x' ? value : before.x) - after.x,
        y: next.y + (field === 'y' ? value : before.y) - after.y
      }
    })
  }

  onMounted(async () => {
    try {
      const discoverEngine = async () => {
        try {
          const response = await fetch('/api/kikit', { signal: AbortSignal.timeout(35000) })
          if (response.ok && (await response.json()).available === true) preferredEngine.value = 'kikit'
        } catch { /* Browser generation remains available without the local adapter. */ }
      }
      await Promise.all([reloadWorkspace(), discoverEngine()])
      engine.value = preferredEngine.value
      if (typeof route.query.panel === 'string') {
        await openPanel(route.query.panel)
        return
      }
      const query = route.query.project
      selected.value =
        typeof query === 'string' && workspace.value.some((p) => p.id === query) ? query : ''
      await addProject()
    } catch (cause) {
      report(cause)
    } finally {
      ready.value = true
    }
  })

  const onFocus = () => {
    void reloadWorkspace().catch(report)
  }
  onMounted(() => window.addEventListener('focus', onFocus))
  let activeBuild: AbortController | undefined
  let sourceRepair: AbortController | undefined
  onBeforeUnmount(() => {
    activeBuild?.abort()
    sourceRepair?.abort()
    disposePanelCam()
    window.removeEventListener('focus', onFocus)
  })

  const attachPcbSource = async (index: number, file: File) => {
    if (busy.value || !designs.value[index]) return
    const previous = designs.value[index]!
    const controller = new AbortController()
    sourceRepair = controller
    busy.value = true
    error.value = ''
    const placements = layout.value?.placements?.map(placement => ({ ...placement }))
    try {
      const candidate = await readBoardFile(file, controller.signal)
      controller.signal.throwIfAborted()
      const project = attachMatchingPcbSource(previous.project, candidate)
      const composition = JSON.stringify(project)
      const latest = await loadProject(previous.record.id)
      let record = { ...previous.record, composition }
      controller.signal.throwIfAborted()
      if (latest && latest.revision === previous.record.revision) {
        const saved = await saveProject({ ...latest, composition }, latest.revision)
        record = { ...record, revision: saved.revision }
      }
      const updated = await pinDesign(record)
      controller.signal.throwIfAborted()
      designs.value = designs.value.map((design, i) => i === index ? updated : design)
      if (placements) adjusted.value = placements
      await reloadWorkspace()
      showNotice('Original PCB attached. Save the panel to keep this source revision. Manufacturing files are generated when you export.')
    } catch (cause) {
      if (!controller.signal.aborted) report(cause)
    } finally {
      if (sourceRepair === controller) { sourceRepair = undefined; busy.value = false }
    }
  }

  const buildPreview = async (current: PanelDesign[], placements: PanelPlacement[]) => {
    const controller = new AbortController()
    activeBuild = controller
    try {
      return await buildPanel(
        title.value,
        current.map((design) => design.project),
        placements,
        { engine: engine.value, frame: frame, padToMinimum: padToMinimum.value, kikitTabCount: tabCount.value, gap: gap.value, railWidth: railWidth.value, separation: separation.value, routingRadius: separation.value === 'vcuts' ? 0 : routingRadius.value, signal: controller.signal, tabs: tabs.value, fiducialSide: fiducialSide.value }
      )
    } finally {
      activeBuild = undefined
    }
  }

  const openPanel = async (id: string) => {
    if (!id || busy.value) return
    busy.value = true
    try {
      const saved = await loadPanel(id)
      if (!saved) throw new Error(t('panel.deletedPanel'))
      const { record, designs: pinned } = await readPanel(saved)
      designs.value = pinned
      rows.value = record.rows
      columns.value = record.columns
      engine.value = record.engine ?? 'browser'
      padToMinimum.value = record.padToMinimum ?? record.engine === 'kikit'
      gap.value = record.gap
      railWidth.value = record.railWidth ?? 5
      separation.value = record.separation ?? 'mousebites'
      routingRadius.value = Math.max(0.5, record.routingRadius ?? 0)
      fiducialSide.value = record.fiducialSide ?? 'none'
      controlledTabs.value = !!record.tabs
      tabEdges.value = record.tabs?.edges ?? ['left', 'right']
      optimizeTabs.value = record.tabs?.mode === 'optimized'
      tabCount.value = record.engine === 'kikit' ? (record.kikitTabCount ?? 2) : (record.tabs?.mode === 'optimized' ? 2 : (record.tabs?.count ?? 2))
      tabOverrides.value = Object.fromEntries(record.placements.flatMap((placement, index) =>
        placement.tabEdges ? [[copyKey(record.placements, index), placement.tabEdges]] : []
      ))
      stackupConfirmed.value = record.stackupConfirmed
      adjusted.value = record.placements
      panelName.value = record.name
      savedPanelId.value = record.id
      savedRevision.value = record.revision
      showNotice(t('panel.reopened'))
    } catch (cause) {
      report(cause)
    } finally {
      busy.value = false
    }
  }

  const newPanel = () => {
    designs.value = []
    rows.value = 1
    columns.value = 2
    engine.value = preferredEngine.value
    padToMinimum.value = false
    gap.value = 2.5
    railWidth.value = 5
    separation.value = 'mousebites'
    routingRadius.value = 0.5
    fiducialSide.value = 'none'
    controlledTabs.value = false
    optimizeTabs.value = false
    tabEdges.value = ['left', 'right']
    tabCount.value = 2
    tabOverrides.value = {}
    stackupConfirmed.value = false
    panelName.value = ''
    savedPanelId.value = ''
    savedRevision.value = 0
  }

  const save = async (copy = false) => {
    if (!layout.value?.placements || busy.value || pending.value) return
    busy.value = true
    error.value = ''
    try {
      const record = await savePanel({
        version: 1,
        id: !copy && savedPanelId.value ? savedPanelId.value : crypto.randomUUID(),
        revision: copy ? 0 : savedRevision.value,
        updatedAt: 0,
        name: copy ? t('panel.copyTitle', { name: title.value }).slice(0, 200) : title.value,
        rows: rows.value,
        columns: columns.value,
        frame: frame,
        padToMinimum: padToMinimum.value,
        kikitTabCount: engine.value === 'kikit' ? (separation.value === 'mousebites' ? tabCount.value : 2) : undefined,
        engine: engine.value,
        gap: gap.value,
        railWidth: railWidth.value,
        separation: separation.value,
        routingRadius: separation.value === 'vcuts' ? 0 : routingRadius.value,
        fiducialSide: fiducialSide.value,
        tabs: tabs.value,
        stackupConfirmed: stackupConfirmed.value,
        designs: designs.value.map((design, i) => ({
          ...design.record,
          quantity: sources.value[i]!.quantity
        })),
        placements: layout.value.placements.map(({ tabEdges: override, ...placement }) =>
          controlledTabs.value && override ? { ...placement, tabEdges: override } : placement
        )
      })
      savedPanelId.value = record.id
      savedRevision.value = record.revision
      panelName.value = record.name
      await reloadWorkspace()
      showNotice(t('panel.saved'))
    } catch (cause) {
      report(cause)
    } finally {
      busy.value = false
    }
  }

  const reviewRefresh = async (index: number) => {
    if (!layout.value?.placements || busy.value || pending.value) return
    const old = designs.value[index]!
    busy.value = true
    error.value = ''
    try {
      const latest = await loadProject(old.record.id)
      if (!latest || latest.revision <= old.record.revision)
        throw new Error(t('panel.noNewRevision'))
      const next = await pinDesign({ ...latest, quantity: old.record.quantity })
      const updated = designs.value.map((design, i) => (i === index ? next : design))
      const placements = layout.value.placements.map((placement) => {
        if (placement.source !== index) return placement
        const before = placedBounds(old.project.board.bounds, placement)
        const after = placedBounds(next.project.board.bounds, placement)
        return {
          ...placement,
          x: placement.x + before.x - after.x,
          y: placement.y + before.y - after.y
        }
      })
      const candidate = await buildPreview(updated, placements)
      pending.value = {
        designName: next.record.name,
        designs: updated,
        placements,
        preview: candidate
      }
      refreshConfirmed.value = false
    } catch (cause) {
      if (!(cause instanceof DOMException && cause.name === 'AbortError')) report(cause)
    } finally {
      busy.value = false
    }
  }

  const applyRefresh = () => {
    if (!pending.value || (mixed.value && !refreshConfirmed.value)) return
    const candidate = pending.value
    designs.value = candidate.designs
    adjusted.value = candidate.placements
    if (mixed.value) stackupConfirmed.value = refreshConfirmed.value
    preview.value = candidate.preview
    pending.value = undefined
    showNotice(t('panel.revisionApplied'))
  }

  const exportSource = computed(() => {
    if (!canDownload.value || !preview.value) return
    const current = preview.value
    return {
      filename: `${title.value.replace(/[^a-z0-9_-]+/gi, '-')}-panel.zip`,
      prepareZip: async (signal?: AbortSignal) => {
        packaging.value = true
        try { return await current.download(signal) }
        finally {
          packaging.value = false
          if (preview.value === current) preview.value = { ...current, warnings: current.getWarnings(), checksComplete: current.hasFabricationChecks() }
        }
      },
      panelDesignCount: designs.value.length,
    }
  })

  const download = async () => {
    const source = exportSource.value
    if (!source) return
    busy.value = true
    error.value = ''
    try {
      const url = URL.createObjectURL(await source.prepareZip())
      const link = document.createElement('a')
      link.href = url
      link.download = source.filename
      link.click()
      setTimeout(() => URL.revokeObjectURL(url), 1000)
    } catch (cause) {
      report(cause)
    } finally {
      busy.value = false
    }
  }
  return {
    missingPcbSources, attachPcbSource,
    adjusted, addProject, available, bounds, busy, canDownload, checking, columns, designs, displayed, download, exportSource, error,
    fabricationError, engine, frame, padToMinimum, gap, railWidth, separation, routingRadius, fiducialSide, layout, mixed, newPanel, notice, openPanel, panelName, pending, previewError, previewProjects,
    quantity, ready, packaging, refreshConfirmed, removeProject, reviewRefresh, rows, save, savedPanelId,
    savedPanels, selected, setPlacement, setQuantity, side, sources, stackupConfirmed, title, workspace,
    controlledTabs, optimizeTabs, tabEdges, tabCount, setTabOverride,
    applyRefresh, sourceChanged, latestSource
  }
}

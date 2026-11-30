<script setup lang="ts">
import {
  FIDUCIAL_SIDES,
  SEPARATION_MODES,
  MAX_PANEL_COPIES,
  MAX_PANEL_DESIGNS,
  MAX_ROUTING_RADIUS
} from '~/utils/panel/panelLayout'

definePageMeta({ layout: false })

const {
  missingPcbSources,
  attachPcbSource,
  adjusted,
  addProject,
  available,
  bounds,
  busy,
  canDownload,
  checking,
  columns,
  controlledTabs,
  optimizeTabs,
  designs,
  displayed,
  download,
  exportSource,
  error,
  fabricationError,
  engine,
  padToMinimum,
  gap,
  railWidth,
  separation,
  routingRadius,
  fiducialSide,
  layout,
  mixed,
  newPanel,
  notice,
  openPanel,
  panelName,
  pending,
  packaging,
  previewError,
  previewProjects,
  quantity,
  ready,
  refreshConfirmed,
  removeProject,
  reviewRefresh,
  rows,
  save,
  savedPanelId,
  savedPanels,
  selected,
  setPlacement,
  setQuantity,
  setTabOverride,
  side,
  sources,
  stackupConfirmed,
  tabCount,
  tabEdges,
  title,
  workspace,
  applyRefresh,
  sourceChanged,
  latestSource
} = usePanelBuilder()

const previewProblem = computed(
  () =>
    fabricationError.value ||
    layout.value?.error ||
    previewError.value ||
    (!displayed.value ? error.value : '')
)

const jlcExport = useTemplateRef('jlcExport')
const showJlcExport = () => {
  if (exportSource.value) jlcExport.value?.show(exportSource.value)
}
</script>

<template>
  <main class="mx-auto max-w-7xl space-y-6 p-5 sm:p-8">
    <header class="flex flex-wrap items-center justify-between gap-3">
      <div>
        <NuxtLink
          to="/"
          class="text-sm text-muted underline"
        >
          {{ $t('common.backToEditor') }}
        </NuxtLink>
        <h1 class="mt-2 text-2xl font-semibold">{{ $t('panel.heading') }}</h1>
      </div>
      <ThemeToggle />
    </header>

    <div class="grid gap-5 lg:grid-cols-[19rem_minmax(0,1fr)]">
      <section
        class="space-y-4 rounded-xl border border-line bg-surface p-4"
        :aria-label="$t('panel.settings')"
      >
        <fieldset
          :disabled="busy || !ready || !!pending"
          class="space-y-4"
        >
          <PanelDocumentControls
            v-model="panelName"
            :saved-panels="savedPanels"
            :saved-panel-id="savedPanelId"
            :title="title"
            @open="openPanel"
            @new-panel="newPanel"
          />
          <label class="grid gap-1 text-sm">
            {{ $t('panel.addProject') }}
            <select
              v-model="selected"
              :disabled="designs.length >= MAX_PANEL_DESIGNS"
              class="rounded-md border border-line bg-surface p-2"
              @change="addProject"
            >
              <option value="">{{ $t('panel.chooseProject') }}</option>
              <option
                v-for="record in available"
                :key="record.id"
                :value="record.id"
              >
                {{ record.name }}
              </option>
            </select>
          </label>
          <ul
            v-if="designs.length"
            class="space-y-2"
            :aria-label="$t('panel.designList')"
          >
            <li
              v-for="(design, i) in designs"
              :key="design.record.id"
              class="space-y-2 rounded-md border border-line p-2"
            >
              <div class="flex flex-wrap items-center justify-between gap-2">
                <span class="break-all text-sm font-medium">{{ design.record.name }}</span>
                <button
                  class="header-action"
                  type="button"
                  :aria-label="$t('panel.removeDesign', { name: design.record.name })"
                  @click="removeProject(i)"
                >
                  {{ $t('panel.remove') }}
                </button>
              </div>
              <p
                v-if="!latestSource(design.record.id)"
                class="text-xs text-muted"
              >
                {{ $t('panel.missingSource', { revision: design.record.revision }) }}
              </p>
              <div
                v-else-if="sourceChanged(design)"
                class="space-y-1"
              >
                <p class="text-xs text-muted">
                  {{ $t('panel.newerSource', { revision: design.record.revision }) }}
                </p>
                <button
                  type="button"
                  class="header-action"
                  @click="reviewRefresh(i)"
                >
                  {{ $t('panel.reviewRevision') }}
                </button>
              </div>
              <label
                v-if="mixed"
                class="grid gap-1 text-sm"
              >
                {{ $t('panel.copiesByDesign', { name: design.record.name }) }}
                <input
                  :value="design.record.quantity"
                  class="rounded-md border border-line p-2"
                  type="number"
                  min="1"
                  :max="MAX_PANEL_COPIES"
                  @input="setQuantity(i, ($event.target as HTMLInputElement).valueAsNumber)"
                />
              </label>
            </li>
          </ul>
          <div
            class="grid gap-3"
            :class="mixed ? 'grid-cols-1' : 'grid-cols-2'"
          >
            <label
              v-if="!mixed"
              class="grid gap-1 text-sm"
            >
              {{ $t('panel.rows') }}
              <input
                v-model.number="rows"
                class="min-w-0 rounded-md border border-line p-2"
                type="number"
                min="1"
                :max="MAX_PANEL_COPIES"
              />
            </label>
            <label class="grid gap-1 text-sm">
              {{ $t('panel.columns') }}
              <input
                v-model.number="columns"
                class="min-w-0 rounded-md border border-line p-2"
                type="number"
                min="1"
                :max="MAX_PANEL_COPIES"
              />
            </label>
          </div>
          <label class="grid gap-1 text-sm">
            {{ $t('panel.engine') }}
            <select
              v-model="engine"
              class="rounded-md border border-line bg-surface p-2"
            >
              <option value="kikit">{{ $t('panel.engineKiKit') }}</option>
              <option value="browser">{{ $t('panel.engineBrowser') }}</option>
            </select>
            <span
              v-if="engine === 'kikit'"
              class="text-xs text-muted"
            >
              {{ $t('panel.engineHint') }}
            </span>
          </label>
          <p class="text-xs text-muted">{{ $t('panel.fullFrameHint') }}</p>
          <template v-if="engine === 'kikit'">
            <label
              v-if="separation === 'vcuts'"
              class="flex items-start gap-2 text-sm"
            >
              <input
                v-model="padToMinimum"
                type="checkbox"
                class="mt-1"
              />
              {{ $t('panel.padToMinimum') }}
            </label>
            <label
              v-if="separation === 'mousebites'"
              class="grid gap-1 text-sm"
            >
              {{ $t('panel.kikitTabCount') }}
              <input
                v-model.number="tabCount"
                type="number"
                min="1"
                max="4"
                class="rounded-md border border-line p-2"
              />
            </label>
          </template>
          <label class="grid gap-1 text-sm">
            {{ $t('panel.separation') }}
            <select
              v-model="separation"
              class="rounded-md border border-line bg-surface p-2"
            >
              <option
                v-for="mode in SEPARATION_MODES"
                :key="mode"
                :value="mode"
              >
                {{ $t(`panel.separationMode.${mode}`) }}
              </option>
            </select>
            <span
              v-if="separation === 'vcuts'"
              class="text-xs text-muted"
            >
              {{ $t('panel.vcutHint') }}
            </span>
          </label>
          <label class="grid gap-1 text-sm">
            {{ $t('panel.railWidth') }}
            <input
              v-model.number="railWidth"
              class="rounded-md border border-line p-2"
              type="number"
              min="5"
              max="20"
              step="0.5"
            />
          </label>
          <label
            v-if="separation === 'mousebites'"
            class="grid gap-1 text-sm"
          >
            {{ $t('panel.gap') }}
            <input
              v-model.number="gap"
              class="rounded-md border border-line p-2"
              type="number"
              min="2"
              max="5"
              step="0.1"
            />
          </label>
          <label
            v-if="separation === 'mousebites'"
            class="grid gap-1 text-sm"
          >
            {{ $t('panel.routingRadius') }}
            <input
              v-model.number="routingRadius"
              class="rounded-md border border-line p-2"
              type="number"
              min="0"
              :max="MAX_ROUTING_RADIUS"
              step="0.1"
            />
            <span class="text-xs text-muted">{{ $t('panel.routingRadiusHint') }}</span>
          </label>
          <label class="grid gap-1 text-sm">
            {{ $t('panel.fiducials') }}
            <select
              v-model="fiducialSide"
              class="rounded-md border border-line bg-surface p-2"
            >
              <option
                v-for="face in FIDUCIAL_SIDES"
                :key="face"
                :value="face"
              >
                {{ $t(`panel.fiducialSide.${face}`) }}
              </option>
            </select>
          </label>
          <label
            v-if="mixed && !fabricationError"
            class="flex items-start gap-2 text-sm"
          >
            <input
              v-model="stackupConfirmed"
              class="mt-1"
              type="checkbox"
            />
            {{ $t('panel.sameStack') }}
          </label>
          <div
            v-if="engine === 'browser' && separation === 'mousebites'"
            class="space-y-3 border-t border-line pt-3"
          >
            <label class="flex items-center gap-2 text-sm font-medium">
              <input
                v-model="controlledTabs"
                type="checkbox"
              />
              {{ $t('panel.controlledTabs') }}
            </label>
            <template v-if="controlledTabs">
              <PanelTabEdges
                v-model="tabEdges"
                :label="$t('panel.allowedTabEdges')"
              />
              <label class="flex items-center gap-2 text-sm">
                <input
                  v-model="optimizeTabs"
                  type="checkbox"
                />
                {{ $t('panel.optimizeTabs') }}
              </label>
              <p
                v-if="optimizeTabs"
                class="text-xs text-muted"
              >
                {{ $t('panel.optimizeTabsHint') }}
              </p>
              <label
                v-else
                class="grid gap-1 text-sm"
              >
                {{ $t('panel.tabsPerEdge') }}
                <input
                  v-model.number="tabCount"
                  class="rounded-md border border-line p-2"
                  type="number"
                  min="1"
                  max="4"
                />
              </label>
              <p class="text-xs text-muted">{{ $t('panel.tabEdgeHint') }}</p>
            </template>
          </div>
          <PanelPlacements
            v-if="
              (mixed || (engine === 'browser' && controlledTabs && separation === 'mousebites')) &&
              layout?.placements
            "
            :placements="layout.placements"
            :sources="sources"
            :names="designs.map((design) => design.record.name)"
            :tab-edges="
              engine === 'browser' && controlledTabs && separation === 'mousebites'
                ? tabEdges
                : undefined
            "
            @edit="setPlacement"
            @override-tabs="setTabOverride"
            @reset="adjusted = undefined"
          />
        </fieldset>
        <p
          v-if="ready && !workspace.length && !designs.length"
          class="text-sm text-muted"
        >
          {{ $t('panel.startHint') }}
        </p>
        <p
          v-if="designs.length >= MAX_PANEL_DESIGNS"
          class="text-sm text-muted"
        >
          {{ $t('panel.maxDesigns') }}
        </p>
        <div class="flex flex-wrap gap-2">
          <button
            class="header-action"
            :disabled="busy || !!pending || !layout?.placements"
            @click="save()"
          >
            {{ $t('panel.save') }}
          </button>
          <button
            v-if="savedPanelId"
            class="header-action"
            :disabled="busy || !!pending || !layout?.placements"
            @click="save(true)"
          >
            {{ $t('panel.copy') }}
          </button>
        </div>
        <p
          v-if="notice"
          class="text-sm text-muted"
          role="status"
        >
          {{ notice.message }}
        </p>
      </section>

      <section
        class="flex min-h-96 flex-col gap-4 rounded-xl border border-line bg-surface p-4 lg:sticky lg:top-4 lg:self-start"
        :aria-label="$t('panel.preview')"
      >
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div
            class="flex gap-2"
            :aria-label="$t('panel.side')"
          >
            <button
              v-for="face in ['front', 'back'] as const"
              :key="face"
              class="header-action capitalize"
              :aria-pressed="side === face"
              @click="side = face"
            >
              {{ face === 'front' ? $t('panel.front') : $t('panel.back') }}
            </button>
          </div>
          <p
            v-if="displayed?.board && bounds"
            class="text-sm text-muted"
          >
            {{
              $t('panel.dimensions', {
                width: bounds.width.toFixed(2),
                height: bounds.height.toFixed(2)
              })
            }}
            ·
            {{ $t('panel.copyCount', quantity) }}
            <template v-if="mixed">· {{ $t('panel.designCount', designs.length) }}</template>
          </p>
        </div>
        <p
          v-if="displayed?.engine"
          class="text-xs text-muted"
        >
          {{ $t('panel.generatedBy', { version: displayed.engine.version }) }}
        </p>
        <p
          v-if="displayed?.cornerRoutingDiameter"
          class="text-xs text-muted"
        >
          {{ $t('panel.cornerRoutingTarget', { diameter: displayed.cornerRoutingDiameter }) }}
        </p>
        <p
          v-if="displayed && !displayed.checksComplete"
          class="text-xs text-muted"
        >
          {{ $t('panel.geometryOnly') }}
        </p>
        <p
          v-if="displayed && error"
          role="alert"
          class="text-sm"
        >
          {{ error }}
        </p>
        <div
          v-if="displayed?.warnings.length"
          role="status"
          class="space-y-2 rounded-md border border-line p-3 text-sm"
          :aria-label="$t('panel.warnings')"
        >
          <p class="font-medium">{{ $t('panel.warningsHint') }}</p>
          <ul class="list-disc space-y-1 pl-4">
            <li
              v-for="warning in displayed.warnings"
              :key="warning"
            >
              {{ warning }}
            </li>
          </ul>
        </div>
        <PanelRevisionReview
          v-if="pending"
          v-model="refreshConfirmed"
          :name="pending.designName"
          :mixed="mixed"
          @apply="applyRefresh"
          @cancel="pending = undefined"
        />
        <PanelPcbSourceRepair
          :sources="missingPcbSources"
          :busy="busy"
          @attach="attachPcbSource"
        />
        <div class="flex flex-1 items-center justify-center rounded-lg bg-canvas p-4 sm:p-6">
          <PanelPreview
            v-if="displayed?.board && bounds && layout?.placements && !checking && !previewProblem"
            :bounds="bounds"
            :board="displayed.board"
            :bite-holes="displayed?.biteHoles"
            :fiducials="displayed?.fiducials"
            :scores="displayed?.scores"
            :projects="previewProjects"
            :placements="pending?.placements ?? layout.placements"
            :side="side"
          />
          <p
            v-else-if="checking || !ready"
            aria-live="polite"
            class="text-sm text-muted"
          >
            <template v-if="!ready">{{ $t('panel.checkingGenerator') }}</template>
            <template v-else>
              {{ engine === 'kikit' ? $t('panel.generatingKiKit') : $t('panel.checkingLayout') }}
            </template>
          </p>
          <div
            v-else-if="previewProblem"
            class="max-w-prose space-y-3 text-sm"
          >
            <p role="alert">{{ previewProblem }}</p>
            <NuxtLink
              v-if="fabricationError"
              to="/"
              class="text-muted underline"
            >
              {{ $t('common.backToEditor') }}
            </NuxtLink>
          </div>
          <p
            v-else
            class="text-sm text-muted"
          >
            {{ $t('panel.previewHint') }}
          </p>
        </div>
        <div class="flex flex-wrap items-center justify-between gap-3">
          <p class="text-sm text-muted">
            {{ $t('panel.quoteHint') }}
            <span v-if="mixed">
              {{ $t('panel.mixedQuoteHint', { count: designs.length }) }}
            </span>
          </p>
          <div class="flex flex-wrap gap-2">
            <button
              class="header-action"
              :disabled="!canDownload"
              @click="download"
            >
              {{ packaging ? $t('panel.generatingPackage') : $t('panel.downloadZip') }}
            </button>
            <button
              class="header-action header-action-primary"
              :disabled="!canDownload"
              @click="showJlcExport"
            >
              {{ $t('export.sendToJlcpcb') }}
            </button>
          </div>
        </div>
      </section>
    </div>
    <JlcExportDialog ref="jlcExport" />
  </main>
</template>

<script setup lang="ts">
import { makeManufacturingZip } from '~/utils/manufacturingZip'
import type { Composition } from '~/utils/project'

// Own the layout here so editor-only drop events stay with the page's dialogs.
definePageMeta({ layout: false })
const { board, openBoard, side, silk, maskColor, components } = useComposition()
const { items } = useArtwork()
const {
  initialized,
  status,
  dismissStatus,
  open: openProjectFile,
  download,
  save,
  active,
  leaveSaved,
  recover
} = useProjectStorage()
const route = useRoute()
const createPanel = async () => {
  if (await leaveSaved()) {
    await navigateTo({ path: '/panel', query: { project: active.value?.id } })
  }
}
const showProjects = async () => {
  if (await leaveSaved()) await navigateTo('/projects')
}
const importer = useTemplateRef('importer')
const jlcExport = useTemplateRef('jlcExport')
const showJlcExport = () => {
  const currentBoard = board.value
  if (!currentBoard) return
  jlcExport.value?.show({
    filename: `${currentBoard.name}-jlcpcb.zip`,
    prepareZip: async (signal) => {
      if (!currentBoard.fabrication && !currentBoard.pcbSource) {
        throw new Error(
          'Select the original PCB using Review PCB file update before exporting this older project.'
        )
      }
      const snapshot = JSON.parse(
        JSON.stringify({
          version: 1,
          board: currentBoard,
          artwork: items.value,
          side: side.value,
          silk: silk.value,
          mask: maskColor.value,
          fabrication: components.value
        })
      ) as Composition
      return makeManufacturingZip(snapshot, undefined, signal)
    }
  })
}
const syncDialog = useTemplateRef('syncDialog')
const projectPicker = useTemplateRef('projectPicker')
const replacement = useTemplateRef('replacement')
const confirmReplacement = async () =>
  (!board.value || (await replacement.value?.show()) === true) && (await save())
let keepArtwork = false
const confirmImport = async () => {
  keepArtwork = false
  if (!board.value) return true
  const choice = await replacement.value?.show(true)
  keepArtwork = choice === 'update'
  return (choice === true || keepArtwork) && (await save())
}
const acceptImport = (imported: Parameters<typeof openBoard>[0]) => {
  syncDialog.value?.disconnect()
  if (keepArtwork) board.value = imported
  else openBoard(imported)
  keepArtwork = false
}
const ready = computed(() => initialized.value)

const openImport = (setup = false, trigger?: HTMLElement) => {
  importer.value?.show(setup, trigger)
}
const openProject = () => {
  projectPicker.value?.show()
}
const onDrop = (event: DragEvent) => {
  const files = event.dataTransfer?.files
  if (!files?.length) return
  if (files.length === 1 && /\.overprint$/i.test(files[0]!.name)) {
    void openProjectFile(files[0]!)
    return
  }
  openImport()
  importer.value?.receiveFiles(files)
}
onMounted(() => {
  if (route.query.import === 'pcb') {
    openImport()
    void navigateTo('/', { replace: true })
  }
})
</script>

<template>
  <NuxtLayout
    name="editor"
    :has-board="!!board"
    :inert="!ready"
    @dragover.prevent
    @drop.prevent="onDrop"
  >
    <EditorHeader
      v-if="board"
      @projects="showProjects"
      @panel="createPanel"
      @import="openImport()"
      @save="download"
      @open-project="openProject"
      @send="showJlcExport"
      :syncing="syncDialog?.syncBusy"
      :sync-succeeded="syncDialog?.syncSucceeded"
      :sync-error="syncDialog?.syncError"
      :sync-progress="syncDialog?.progress"
      @sync="syncDialog?.runSync()"
      @scan="syncDialog?.show(true)"
    />
    <header
      v-else
      class="flex items-center justify-between p-5"
    >
      <div class="flex items-center gap-3">
        <ProjectMenu
          @scan="syncDialog?.show(true)"
          @import="openImport"
          @open-project="openProject"
        />
        <AlphaBadge />
      </div>
      <div class="flex items-center gap-2">
        <button
          class="header-action"
          @click="showProjects"
        >
          Projects
        </button>
        <ThemeToggle />
      </div>
    </header>
    <main
      class="relative flex min-h-0 flex-1"
      :class="board ? '' : 'items-center justify-center px-4 pb-20 pt-20 sm:px-20 sm:pb-56'"
      :aria-label="$t('editor.label')"
    >
      <CanvasTools
        v-if="!board"
        class="absolute left-5 top-6 sm:top-24"
      />
      <BoardEditor
        v-if="board"
        :board="board"
      />
      <WelcomeActions
        v-else
        @scan="syncDialog?.show(true)"
        @import="openImport()"
        @setup="openImport(true)"
        @open-project="openProject"
      />
    </main>
    <div
      v-if="status?.persistent"
      class="flex flex-wrap justify-center gap-2 p-2"
    >
      <button
        class="header-action"
        @click="download"
      >
        Download recovery project
      </button>
      <button
        class="header-action"
        @click="recover"
      >
        Save recovery copy
      </button>
    </div>
    <ProjectStatusNotice
      :message="status?.message ?? ''"
      @dismiss="dismissStatus"
    />
    <ProjectFilePicker
      ref="projectPicker"
      @selected="openProjectFile"
    />
    <JlcExportDialog ref="jlcExport" />
    <ReplaceBoardDialog
      ref="replacement"
      @save="download"
    />
    <SyncBoardDialog
      ref="syncDialog"
      :confirm-replacement="confirmReplacement"
    />
    <ImportBoardDialog
      ref="importer"
      :confirm-replacement="confirmImport"
      @imported="acceptImport"
      @project-selected="openProjectFile"
    />
  </NuxtLayout>
</template>

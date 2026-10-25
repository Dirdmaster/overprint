<script setup lang="ts">
import ColorSwatchPicker from '../color/ColorSwatchPicker.vue'
import { useId } from 'vue'
import { usePreviewFinish } from '../../composables/canvas/usePreviewFinish'
import { LockKeyhole } from '@lucide/vue'
import type { BoardPackage } from '../../utils/boardPackage'

defineProps<{ board: BoardPackage }>()
const mask = defineModel<string>('mask', { required: true })
const finish = usePreviewFinish()
const finishId = useId()
const matteBlack = () => {
  mask.value = '#161616'
  finish.value = 'matte'
}
const presets = [
  { name: 'Black', color: '#161616' },
  { name: 'Green-black', color: '#202723' },
  { name: 'White', color: '#ebece5' },
  { name: 'Green', color: '#185c39' },
  { name: 'Blue', color: '#214b82' },
  { name: 'Red', color: '#8d2929' },
  { name: 'Purple', color: '#563575' }
]
</script>

<template>
  <section class="px-4 pb-8 pt-4">
    <h2 class="mb-5 font-medium">Properties</h2>
    <p class="mb-1.5 text-muted">Board geometry</p>
    <h3 class="truncate text-sm font-medium">{{ board.name }}</h3>
    <div
      class="mt-4 grid grid-cols-2 gap-2"
      :aria-label="`${board.bounds.width} × ${board.bounds.height} mm`"
    >
      <div
        v-for="(dimension, label) in { W: board.bounds.width, H: board.bounds.height }"
        :key="label"
        class="flex items-center gap-2 rounded bg-soft px-2 py-2"
      >
        <span class="text-muted">{{ label }}</span>
        <span class="flex-1">{{ dimension }} mm</span>
        <LockKeyhole class="size-3.5 text-muted" />
      </div>
    </div>
    <div
      v-if="board.browserImport"
      class="mt-4 space-y-2 text-xs text-muted"
      role="note"
      aria-label="PCB file import"
    >
      <p>
        Imported locally from a KiCad PCB. Embedded STEP and static WRL models can appear in 3D. The
        plugin is still needed for native Gerbers and drills.
      </p>
      <details v-if="board.browserImport.warnings.length">
        <summary class="cursor-pointer">
          Import notes ({{ board.browserImport.warnings.length }})
        </summary>
        <ul class="mt-2 list-disc space-y-2 pl-4">
          <li
            v-for="warning in board.browserImport.warnings"
            :key="warning"
          >
            {{ warning }}
          </li>
        </ul>
      </details>
    </div>
    <div class="mt-6 border-t border-line pt-4">
      <h3 class="mb-4 font-medium">Preview</h3>
      <div class="flex items-center justify-between gap-2">
        <span>Printed colour</span>
        <ColorSwatchPicker
          v-model="mask"
          label="Printed background"
          :presets="presets"
          custom
        />
      </div>
      <p class="mt-2 text-xs text-muted">Printed over white solder mask.</p>
      <div class="mt-4 flex items-center justify-between gap-2">
        <label :for="finishId">3D surface finish</label>
        <select
          :id="finishId"
          v-model="finish"
          aria-label="3D surface finish"
          class="rounded-md border border-line bg-soft px-2 py-1.5"
        >
          <option value="matte">Matte</option>
          <option value="gloss">Gloss</option>
        </select>
      </div>
      <button
        class="mt-3 rounded-md border border-line bg-soft px-3 py-2"
        :aria-pressed="mask.toLowerCase() === '#161616' && finish === 'matte'"
        @click="matteBlack"
      >
        Matte black
      </button>
      <p class="mt-2 text-xs text-muted">
        Finish affects the 3D preview only. It does not select a manufacturing finish.
      </p>
    </div>
  </section>
</template>

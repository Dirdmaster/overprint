<script setup lang="ts">
import { computed, ref } from 'vue'
import { useComposition } from '../../composables/project/useComposition'
import { usePlacementGuides } from '../../composables/canvas/usePlacementGuides'
import { placementGrid, validatePlacement, type PlacementSide } from '../../utils/placement'
const { board, placement, side } = useComposition()
const { visible, drawing, pending } = usePlacementGuides()
const expanded = ref(false)
const name = ref('')
const error = ref('')
const grid = computed(() =>
  placementGrid(board.value!.bounds, placement.value, side.value as PlacementSide)
)
const toggle = () => {
  visible.value = !visible.value
  if (!visible.value) {
    drawing.value = false
    pending.value = undefined
  }
}
const resize = (event: Event) => {
  try {
    placement.value = validatePlacement(
      { ...placement.value, cellSize: Number((event.target as HTMLInputElement).value) },
      board.value!.bounds
    )
    error.value = ''
  } catch (value) {
    error.value = (value as Error).message
  }
}
const draw = () => {
  visible.value = true
  pending.value = undefined
  drawing.value = !drawing.value
  error.value = ''
}
const save = () => {
  if (!pending.value) return
  try {
    placement.value = validatePlacement(
      {
        ...placement.value,
        regions: [
          ...placement.value.regions,
          {
            ...pending.value,
            id: crypto.randomUUID(),
            name: name.value.trim(),
            side: side.value as PlacementSide
          }
        ]
      },
      board.value!.bounds
    )
    pending.value = undefined
    name.value = ''
    error.value = ''
  } catch (value) {
    error.value = (value as Error).message
  }
}
const remove = (id: string) => {
  placement.value = {
    ...placement.value,
    regions: placement.value.regions.filter((region) => region.id !== id)
  }
}
</script>
<template>
  <div
    class="absolute left-5 top-4 z-20 flex items-start gap-2 text-xs"
    data-placement-controls
  >
    <button
      type="button"
      class="rounded-lg border border-line bg-surface px-3 py-2 shadow-sm"
      :aria-pressed="visible"
      @click="toggle"
    >
      Placement grid
    </button>
    <div class="relative">
      <button
        type="button"
        class="rounded-lg border border-line bg-surface px-3 py-2 shadow-sm"
        :aria-expanded="expanded"
        @click="expanded = !expanded"
      >
        Regions &amp; scale
      </button>
      <section
        v-if="expanded"
        class="absolute left-0 top-11 flex w-64 flex-col gap-3 rounded-xl border border-line bg-surface p-3 shadow-lg"
        aria-label="Placement guides"
      >
        <p class="text-muted">
          {{ side === 'back' ? 'Back' : 'Front' }} view. A1 is top left. Guides stay out of artwork
          exports.
        </p>
        <label class="flex items-center justify-between gap-2">
          Cell size (mm)
          <input
            aria-label="Placement cell size in millimetres"
            type="number"
            min="0.5"
            max="1000"
            step="0.5"
            class="w-20 rounded border border-line bg-surface p-1"
            :value="placement.cellSize"
            @change="resize"
          />
        </label>
        <p
          v-if="grid.cellSize !== placement.cellSize"
          class="text-muted"
        >
          Showing {{ grid.cellSize }} mm cells to keep the grid readable.
        </p>
        <button
          type="button"
          class="rounded border border-line px-2 py-2"
          :aria-pressed="drawing"
          @click="draw"
        >
          {{ drawing ? 'Cancel drawing region' : 'Draw region' }}
        </button>
        <p
          v-if="drawing"
          role="status"
        >
          Drag a rectangle on the board.
        </p>
        <form
          v-if="pending"
          class="flex flex-col gap-2"
          @submit.prevent="save"
        >
          <label>
            Region name
            <input
              v-model="name"
              aria-label="Region name"
              maxlength="80"
              required
              class="mt-1 w-full rounded border border-line bg-surface p-2"
            />
          </label>
          <button
            type="submit"
            class="rounded border border-line px-2 py-2"
          >
            Save region
          </button>
          <button
            type="button"
            @click="pending = undefined"
          >
            Discard region
          </button>
        </form>
        <ul
          v-if="grid.regions.length"
          class="flex max-h-40 flex-col gap-2 overflow-auto"
          aria-label="Named placement regions"
        >
          <li
            v-for="region in grid.regions"
            :key="region.id"
            class="flex items-center justify-between gap-2"
          >
            <span class="truncate">{{ region.name }}</span>
            <button
              type="button"
              :aria-label="`Delete region ${region.name}`"
              @click="remove(region.id)"
            >
              Delete
            </button>
          </li>
        </ul>
        <p
          v-if="error"
          role="alert"
        >
          {{ error }}
        </p>
      </section>
    </div>
  </div>
</template>

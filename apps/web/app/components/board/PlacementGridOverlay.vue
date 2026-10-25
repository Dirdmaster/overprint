<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useComposition } from '../../composables/project/useComposition'
import { usePlacementGuides } from '../../composables/canvas/usePlacementGuides'
import { placementGrid, type PlacementBounds, type PlacementSide } from '../../utils/placement'
const { board, placement, side } = useComposition()
const { visible, drawing, pending } = usePlacementGuides()
const grid = computed(() =>
  placementGrid(board.value!.bounds, placement.value, side.value as PlacementSide)
)
const start = ref<{ x: number; y: number; pointer: number }>()
const current = ref<PlacementBounds>()
const visual = (bounds: PlacementBounds) => ({
  ...bounds,
  x:
    side.value === 'back'
      ? 2 * board.value!.bounds.x + board.value!.bounds.width - bounds.x - bounds.width
      : bounds.x
})
const point = (event: PointerEvent) => {
  const matrix = (event.currentTarget as SVGGraphicsElement).getScreenCTM()
  if (!matrix) return
  const p = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse())
  const b = grid.value.bounds
  return {
    x: Math.max(b.x, Math.min(b.x + b.width, p.x)),
    y: Math.max(b.y, Math.min(b.y + b.height, p.y))
  }
}
const down = (event: PointerEvent) => {
  if (event.button !== 0) return
  const p = point(event)
  if (!p) return
  event.stopPropagation()
  event.preventDefault()
  pending.value = undefined
  start.value = { ...p, pointer: event.pointerId }
  current.value = { ...p, width: 0, height: 0 }
  ;(event.currentTarget as Element).setPointerCapture(event.pointerId)
}
const move = (event: PointerEvent) => {
  if (!start.value || event.pointerId !== start.value.pointer) return
  const p = point(event)
  if (p)
    current.value = {
      x: Math.min(start.value.x, p.x),
      y: Math.min(start.value.y, p.y),
      width: Math.abs(p.x - start.value.x),
      height: Math.abs(p.y - start.value.y)
    }
}
const up = (event: PointerEvent) => {
  if (!start.value || event.pointerId !== start.value.pointer) return
  move(event)
  if (current.value && current.value.width >= 0.1 && current.value.height >= 0.1) {
    const rectangle = visual(current.value)
    pending.value = Object.fromEntries(
      Object.entries(rectangle).map(([key, value]) => [key, Math.round(value * 1000) / 1000])
    ) as PlacementBounds
  }
  start.value = undefined
  current.value = undefined
  drawing.value = false
}
const cancel = () => {
  start.value = undefined
  current.value = undefined
}
watch([board, side], () => {
  cancel()
  pending.value = undefined
  drawing.value = false
})
</script>
<template>
  <g
    v-if="visible"
    data-placement-grid="true"
    pointer-events="none"
    aria-label="Placement grid"
  >
    <g
      v-for="cell in grid.cells"
      :key="cell.ref"
      :data-placement-cell="cell.ref"
    >
      <rect
        v-bind="visual(cell.bounds)"
        fill="none"
        stroke="#9bd5ff"
        stroke-opacity=".45"
        stroke-width=".7"
        vector-effect="non-scaling-stroke"
      />
      <text
        :x="visual(cell.bounds).x + 0.35"
        :y="cell.bounds.y + 1.15"
        font-size=".9"
        fill="#e6f5ff"
        stroke="#132b3c"
        stroke-width=".12"
        paint-order="stroke"
        font-family="sans-serif"
      >
        {{ cell.ref }}
      </text>
    </g>
    <text
      :x="grid.bounds.x"
      :y="grid.bounds.y - 0.9"
      font-size="1.1"
      fill="currentColor"
      font-family="sans-serif"
    >
      {{ side === 'back' ? 'Back' : 'Front' }} · {{ grid.cellSize }} mm cells ·
      {{ grid.bounds.width }} × {{ grid.bounds.height }} mm
    </text>
  </g>
  <g
    v-if="visible"
    data-placement-regions="true"
    pointer-events="none"
  >
    <g
      v-for="region in grid.regions"
      :key="region.id"
    >
      <rect
        v-bind="visual(region)"
        fill="#ffce7030"
        stroke="#ffce70"
        stroke-dasharray="1 .6"
        stroke-width="1.2"
        vector-effect="non-scaling-stroke"
      />
      <text
        :x="visual(region).x + 0.35"
        :y="region.y + region.height - 0.4"
        font-size="1"
        fill="#ffe4a3"
        stroke="#30210e"
        stroke-width=".15"
        paint-order="stroke"
        font-family="sans-serif"
      >
        {{ region.name }}
      </text>
    </g>
    <rect
      v-if="pending"
      v-bind="visual(pending)"
      fill="#ffce7030"
      stroke="#ffce70"
      stroke-width="1.5"
      vector-effect="non-scaling-stroke"
    />
    <rect
      v-if="current"
      v-bind="current"
      fill="#ffce7030"
      stroke="#ffce70"
      stroke-width="1.5"
      vector-effect="non-scaling-stroke"
    />
  </g>
  <rect
    v-if="drawing"
    data-placement-draw="true"
    v-bind="grid.bounds"
    fill="transparent"
    class="cursor-crosshair"
    @pointerdown="down"
    @pointermove="move"
    @pointerup="up"
    @pointercancel="cancel"
    @lostpointercapture="cancel"
  />
</template>

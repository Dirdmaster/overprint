<script setup lang="ts">
import { CircleAlert, Pipette, PaintBucket } from '@lucide/vue'
import { useEditorState } from '../../composables/editor/editorState'
import { useLivePaint } from '../../composables/artwork/useLivePaint'
import { COPPER_PREVIEW_COLOR } from '../../utils/enigPaint'
const { root } = useEditorState()
const { pointer, color, previewColor, material, sampler } = useLivePaint()
</script>
<template>
  <Teleport :to="root || 'body'">
    <div
      v-if="pointer"
      aria-hidden="true"
      class="pointer-events-none fixed z-40 flex items-center gap-1.5 rounded-full border border-line bg-surface p-1.5 shadow-sm"
      :class="{
        'max-w-64 rounded-lg border-red-500 text-red-700 dark:text-red-300': pointer.problem
      }"
      :style="{
        left: `min(${pointer.x + 14}px,calc(100vw - ${pointer.problem ? 264 : 64}px))`,
        top: `min(${pointer.y + 16}px,calc(100vh - 36px))`,
        opacity: pointer.valid || pointer.problem ? 1 : 0.45
      }"
    >
      <template v-if="pointer.problem">
        <CircleAlert class="size-4 shrink-0" />
        <span
          data-copper-hover-warning
          class="text-xs"
        >
          {{ pointer.problem }}
        </span>
      </template>
      <component
        v-else
        :is="sampler ? Pipette : PaintBucket"
        class="size-3.5 text-ink"
      />
      <span
        v-if="!pointer.problem"
        class="size-3.5 rounded-full border border-black/20"
        :style="{
          backgroundColor:
            sampler || material === 'ink'
              ? previewColor || color
              : material === 'copper'
                ? COPPER_PREVIEW_COLOR
                : '#cfac61'
        }"
      />
    </div>
  </Teleport>
</template>

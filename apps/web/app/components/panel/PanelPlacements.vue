<script setup lang="ts">
import type { PanelPlacement, TabEdge } from '~/utils/panel/panelLayout'
defineProps<{ placements: PanelPlacement[]; names: string[]; tabEdges?: TabEdge[] }>()
const emit = defineEmits<{ overrideTabs: [index: number, edges: TabEdge[] | undefined] }>()
</script>

<template>
  <details class="rounded-md border border-line p-2">
    <summary class="cursor-pointer text-sm font-medium">{{ $t('panel.copyTabSettings') }}</summary>
    <div
      v-for="(placement, index) in placements"
      :key="index"
      class="mt-3 space-y-2 border-t border-line pt-2"
    >
      <p class="text-sm">
        {{ $t('panel.placementLabel', { name: names[placement.source], copy: index + 1 }) }}
      </p>
      <label class="flex items-center gap-2 text-xs">
        <input
          type="checkbox"
          :checked="!!placement.tabEdges"
          @change="
            emit(
              'overrideTabs',
              index,
              ($event.target as HTMLInputElement).checked ? [...(tabEdges ?? [])] : undefined
            )
          "
        />
        {{ $t('panel.overrideTabEdges', { copy: index + 1 }) }}
      </label>
      <PanelTabEdges
        v-if="placement.tabEdges"
        :label="$t('panel.copyTabEdges', { copy: index + 1 })"
        :model-value="placement.tabEdges"
        @update:model-value="emit('overrideTabs', index, $event)"
      />
    </div>
  </details>
</template>

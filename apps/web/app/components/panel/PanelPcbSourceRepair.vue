<script setup lang="ts">
defineProps<{ sources: { index: number; name: string }[]; busy: boolean }>()
const emit = defineEmits<{ attach: [index: number, file: File] }>()
const select = (index: number, event: Event) => {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (file) emit('attach', index, file)
}
</script>

<template>
  <section
    v-if="sources.length"
    class="space-y-3 rounded-md border border-line p-3 text-sm"
    aria-label="Original PCB sources"
  >
    <p>
      These older projects need their original PCB saved with them before manufacturing export. Your
      artwork and panel layout are kept.
    </p>
    <label
      v-for="source in sources"
      :key="source.index"
      class="block space-y-1"
    >
      <span>{{ source.name }}</span>
      <input
        type="file"
        accept=".kicad_pcb"
        :aria-label="`Original PCB for ${source.name}`"
        :disabled="busy"
        class="block w-full rounded border border-line p-2"
        @change="select(source.index, $event)"
      />
    </label>
    <p
      v-if="busy"
      role="status"
    >
      Reading and saving the original PCB…
    </p>
  </section>
</template>

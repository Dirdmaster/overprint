import { useEditorKeyboard, useEditorState, editorOwnsEvent, editorEventTarget } from '../editor/editorState'
import { onMounted, onBeforeUnmount } from 'vue'
import { useCanvasToolState } from './useCanvasToolState'
export const useCanvasTools = () => {
  const state = useEditorState()
  const { selected, holdingSpace, holdingMiddle, active } = useCanvasToolState()
  const keyDown = (event: KeyboardEvent) => {
    if (!editorOwnsEvent(state, event)) return
    const target = editorEventTarget(event)
    if ((state.globalShortcuts ? document : state.root.value)?.querySelector('dialog[open]') || target?.closest('dialog, input, textarea, select, [contenteditable="true"], [role="dialog"]')) return
    if (event.metaKey || event.ctrlKey || event.altKey) return
    if (event.code === 'Space') {
      // Preserve Space activation on normal controls, but use it for Hand on the canvas toolbar.
      if (target?.closest('button, a, summary') && !target.closest('[aria-label="Canvas tools"]')) return
      event.preventDefault()
      holdingSpace.value = true
    } else if (['v', 'm'].includes(event.key.toLowerCase())) selected.value = 'select'
    else if (event.key.toLowerCase() === 't') selected.value = 'text'
    else if (event.key === 'Escape' && selected.value === 'text') selected.value = 'select'
    else if (event.key.toLowerCase() === 'k') selected.value = 'paint'
  }
  const releaseSpace = (event: KeyboardEvent) => { if (event.code === 'Space') holdingSpace.value = false }
  const resetSpace = () => { holdingSpace.value = false }
  useEditorKeyboard(state, 'keydown', keyDown)
  useEditorKeyboard(state, 'keyup', releaseSpace)
  onMounted(() => {
    // Release Hand even if focus moves outside this editor while Space is held.
    window.addEventListener('keyup', releaseSpace)
    window.addEventListener('blur', resetSpace)
  })
  onBeforeUnmount(() => {
    window.removeEventListener('keyup', releaseSpace)
    window.removeEventListener('blur', resetSpace)
  })
  return { selected, active, holdingMiddle }
}

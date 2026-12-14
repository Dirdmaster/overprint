import { inject, ref, shallowRef, shallowReactive, watchPostEffect, type InjectionKey, type Ref } from 'vue'

export const createEditorState = (globalShortcuts = false) => ({
  globalShortcuts,
  roots: shallowReactive(new Set<HTMLElement>()),
  viewport: shallowRef<{ fit: () => void; zoomBy: (factor: number) => void; focus?: (bounds: { x: number; y: number; width: number; height: number; side?: string }) => void } | null>(null),
  values: new Map<string, Ref>(),
  root: shallowRef<HTMLElement | null>(null),
})
export type EditorState = ReturnType<typeof createEditorState>
export const editorStateKey: InjectionKey<EditorState> = Symbol('overprint-editor')
export const useEditorState = () => {
  const state = inject(editorStateKey)
  if (!state) throw new Error('Overprint editor requires an editor state provider.')
  return state
}
export const useEditorRef = <T>(key: string, initial: () => T): Ref<T> => {
  const state = useEditorState()
  if (!state.values.has(key)) state.values.set(key, ref(initial()))
  return state.values.get(key)! as Ref<T>
}
export const editorOwnsEvent = (state: EditorState, event: Event) =>
  state.globalShortcuts || [state.root.value, ...state.roots].some(root => root && event.composedPath().includes(root))
export const editorEventTarget = (event: Event) =>
  event.composedPath().find(node => node instanceof HTMLElement) as HTMLElement | undefined

// Listen inside embedded roots before a host stops bubbling keyboard events.
// Standalone editors retain their document-wide shortcuts. A canvas and its
// containing surface can both be roots, so handle each event only once.
export const useEditorKeyboard = (
  state: EditorState,
  type: 'keydown' | 'keyup',
  handler: (event: KeyboardEvent) => void,
) => {
  const seen = new WeakSet<Event>()
  const listener = (event: Event) => {
    if (seen.has(event)) return
    seen.add(event)
    handler(event as KeyboardEvent)
  }
  return watchPostEffect(onCleanup => {
    const targets: EventTarget[] = state.globalShortcuts
      ? [window]
      : [...new Set([state.root.value, ...state.roots].filter((root): root is HTMLElement => !!root))]
    for (const target of targets) target.addEventListener(type, listener)
    onCleanup(() => {
      for (const target of targets) target.removeEventListener(type, listener)
    })
  })
}

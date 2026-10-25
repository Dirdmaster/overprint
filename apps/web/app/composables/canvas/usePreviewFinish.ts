import { useEditorRef } from '../editor/editorState'

export type PreviewFinish = 'matte' | 'gloss'

// Surface appearance is local view state, separate from printable composition.
export const usePreviewFinish = () => useEditorRef<PreviewFinish>('preview-finish', () => 'matte')

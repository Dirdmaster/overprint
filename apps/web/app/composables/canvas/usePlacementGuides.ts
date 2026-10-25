import { useEditorRef } from '../editor/editorState'
import type { PlacementBounds } from '../../utils/placement'
export const usePlacementGuides = () => ({
  visible: useEditorRef('placement-visible', () => false),
  drawing: useEditorRef('placement-drawing', () => false),
  pending: useEditorRef<PlacementBounds | undefined>('placement-pending', () => undefined),
})

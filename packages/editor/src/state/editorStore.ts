import type { EntityId } from '@three-studio/core';
import { create } from 'zustand';

/**
 * What is selected, and nothing else: the selection is the document's, read by
 * the document's own modules — the history restores it, Prefab Mode swaps it —
 * which reach no service. Everything else the editor's window holds is in its
 * services (`services/`). Nothing here is saved to the project file.
 */
interface EditorState {
  selection: readonly EntityId[];
  setSelection: (ids: readonly EntityId[]) => void;
  clearSelection: () => void;
}

export const useEditorStore = create<EditorState>()((set) => ({
  selection: [],
  setSelection: (selection) => set({ selection }),
  clearSelection: () => set({ selection: [] }),
}));

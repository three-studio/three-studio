import type { StudioBridge } from '@three-studio/host-api';
import { selectWindowUnsaved, type DocumentsService } from '../services/documents';

/**
 * Tells the main process whenever the window's unsaved answer changes — any
 * open document, the scene or a prefab, holding work its file does not —,
 * which its close prompt reads: it has no other view into the documents.
 *
 * A store subscription, reporting in the same call stack as the change. It was
 * a React effect, which runs once the change has rendered: Delete Scene marks
 * the document clean and asks to switch in one go, so the switch reached the
 * main process before "clean" did, and it offered to discard a scene that had
 * just been deleted. Electron delivers one window's messages in the order they
 * were sent, so a report made here arrives first.
 *
 * Reports once when installed, then only when the answer moves, so a drag sends
 * nothing.
 */
export function watchUnsaved(host: StudioBridge, documents: DocumentsService): () => void {
  let reported = selectWindowUnsaved(documents.store.getState());
  host.project.setDirty(reported);
  return documents.store.subscribe((state) => {
    const unsaved = selectWindowUnsaved(state);
    if (unsaved === reported) return;
    reported = unsaved;
    host.project.setDirty(unsaved);
  });
}

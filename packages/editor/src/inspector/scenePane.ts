import { firstShown, type CoreRegistries } from '@three-studio/core';
import { addOnePerScene } from '../commands/sceneCommands';
import { selectPrefabOpen, type DocumentsService } from '../services/documents';

/** A row under the scene's name: what it is about, and a button. */
export interface SceneRow {
  readonly label: string;
  readonly title: string;
  /** Whether it edits the scene, which Play holds still: one that only selects stays in use. */
  readonly edits: boolean;
  /** What the button acts on, and shows: another one, and the pane is built again. */
  readonly key: string;
  run(): void;
}

/**
 * What the scene draws one of, for the pane shown with nothing selected: for
 * each such type (`onePerScene`), the entity that holds the one drawn, which is
 * where its fields are, or a way to add one. A scene someone else made is asked
 * nowhere else which of its entities sets its sky.
 *
 * Read from the scene as it is drawn, so that a placed prefab's counts.
 */
export function sceneRows(registries: CoreRegistries, documents: DocumentsService): readonly SceneRow[] {
  const { scene } = documents.expanded();
  return registries.components
    .values()
    .filter(({ onePerScene }) => onePerScene)
    .map((type) => {
      const { id, label } = type;
      const holder = firstShown(scene, id);
      if (holder === null) {
        return { label, title: 'Add', edits: true, key: id, run: () => addOnePerScene(documents, registries, type) };
      }
      const title = scene.entities.get(holder)?.name ?? '';
      return { label, title, edits: false, key: `${id}:${holder}:${title}`, run: () => documents.select([holder]) };
    });
}

/**
 * What the scene's own pane is built from, as `inspectorSignature` for an
 * entity's. Empty in Prefab Mode, where there is no pane: the scene is not on
 * screen then, a prefab's stage being none, and leaving the Name field renamed
 * its file, from a blur, with nothing asked. Scene ▸ Rename Scene… does that,
 * after asking.
 */
export function sceneSignature(registries: CoreRegistries, documents: DocumentsService): string {
  if (selectPrefabOpen(documents.store.getState())) return '';
  return ['scene', ...sceneRows(registries, documents).map(({ key }) => key)].join('|');
}

import { FileCode, FilePlus2 } from 'lucide-react';
import { describe, expect, it } from 'vitest';
import { currentContext } from '../../../packages/editor/src/commands/command';
import { toolbarItems } from '../../../packages/editor/src/shell/toolbars';
import { seed, testServices } from '../../../packages/editor/test/services';
import { newScript } from '../src/editor/commands';
import { windowRegistries } from './windowRegistries';

const registries = windowRegistries();

/*
 * Where scripts show in the editor besides their pane and what the window
 * compiles, each as it stood when they were the kernel's: their type and their
 * kind among the others, their button in the Project panel, and nothing in the
 * view.
 */

describe('scripts in the editor', () => {
  it('stand where they did: the type after the camera, the kind last, the button after New Folder', () => {
    const types = registries.components.values().map(({ id, label }) => [id, label]);
    const at = types.findIndex(([id]) => id === 'script');
    const makes = toolbarItems(registries, 'project.create');

    expect(types.slice(at - 1, at + 2)).toEqual([
      ['camera', 'Camera'],
      ['script', 'Script'],
      ['prefabInstance', 'Prefab'],
    ]);
    expect(registries.assetKinds.values().map(({ plural }) => plural).slice(-2)).toEqual(['Shaders', 'Scripts']);
    expect(makes.map(({ id }) => id)).toEqual(['newFolder', 'scripting.newScript']);
    expect(makes[1]?.show).toEqual({ command: newScript.id, icon: FilePlus2 });
  });

  it('mark nothing in the view, and show an icon in the Project panel', () => {
    expect(registries.overlays.get('script')).toEqual({ id: 'script', drawsGeometry: false, marker: null, helper: null });
    expect(registries.assetKindViews.get('script')).toEqual({ id: 'script', icon: FileCode });
  });

  it('are made while the game runs too: a new one writes no scene', () => {
    const services = testServices({ registries });
    seed(services.play.store, { playState: 'playing' });
    expect(newScript.can(currentContext(registries, services))).toBe(true);
  });
});

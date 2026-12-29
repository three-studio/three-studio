import { componentsOfType, fixedId, type SceneDoc } from '@three-studio/core';
import { defineDrawing } from '@three-studio/runtime';
import { DirectionalLight, Group, HemisphereLight } from 'three/webgpu';

/**
 * Whether a scene has to be lit by the edit view, holding no light of its own.
 *
 * Asked of the *expanded* scene, and that is the whole of it: a level whose
 * lights all come from prefab instances has none in its document, so the pair
 * stayed on over the real ones and every such scene was lit twice.
 */
export function holdsNoLight(expanded: SceneDoc): boolean {
  return componentsOfType(expanded, 'light').size === 0;
}

/**
 * The pair a scene with no light is lit by while it is edited.
 *
 * A scene that renders black reads as a broken editor rather than as "you have
 * not added a light yet". It is the one thing of the edit view that changes what
 * is *lit* rather than what is drawn on top, which is why the stats box says so
 * while it is on (`DefaultLightsLine`), and why a game that starts without a
 * light says that it has none.
 */
export const defaultLights = defineDrawing({
  id: fixedId('drawing', 'render3d.defaultLights'),
  order: 40,
  only: 'edit',
  // Beside what the document draws, never under it: nothing there is the editor's.
  create: ({ scene }) => {
    const sky = new HemisphereLight(0xbfd4e8, 0x3a3428, 1.1);
    const sun = new DirectionalLight(0xffffff, 2.2);
    sun.position.set(12, 18, 8);
    const pair = new Group();
    pair.name = 'DefaultLights';
    pair.add(sky, sun);
    scene.add(pair);
    return {
      afterSync: (document) => {
        pair.visible = holdsNoLight(document);
      },
      dispose: () => {
        pair.removeFromParent();
        sky.dispose();
        sun.dispose();
      },
    };
  },
});

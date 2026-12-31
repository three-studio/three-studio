import { RectAreaLightNode } from 'three/webgpu';

/**
 * The tables of the page's area lights, by the class three reads them from:
 * `true` once it has them, the load while they come, nothing before the first
 * light that needs them and after a load that failed.
 */
const tables = new WeakMap<typeof RectAreaLightNode, true | Promise<boolean>>();

/**
 * Has three given the tables it shades an area light with.
 *
 * Such a light is integrated with linearly transformed cosines, and three ships
 * the fitted coefficients as data rather than computing them: 247 kB, asked for
 * by the first area light and by no game without one. Until they are in, a
 * material one lights cannot be built — three reads them unasked, and throws —,
 * so a light waits for them undrawn.
 *
 * @returns `true` when they are in; else whether they came, once that is known.
 *   A load that failed is said here, once for every light that waited for it,
 *   and the next to ask starts another.
 */
export function areaLightTables(): true | Promise<boolean> {
  const found = tables.get(RectAreaLightNode);
  if (found !== undefined) return found;
  const load = import('three/addons/lights/RectAreaLightTexturesLib.js').then(
    ({ RectAreaLightTexturesLib }) => {
      RectAreaLightNode.setLTC(RectAreaLightTexturesLib.init());
      tables.set(RectAreaLightNode, true);
      return true;
    },
    (cause: unknown) => {
      tables.delete(RectAreaLightNode);
      console.warn('[render3d] could not load what an area light is shaded with: it lights nothing.', cause);
      return false;
    },
  );
  tables.set(RectAreaLightNode, load);
  return load;
}

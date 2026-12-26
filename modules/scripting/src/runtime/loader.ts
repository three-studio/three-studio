import { SCRIPT_API_VERSION } from '@three-studio/core';
import { Behaviour, type BundleLoaderDefinition } from '@three-studio/runtime';
import { scriptKind } from '@three-studio/scripting/core';
import { ScriptBundle, scriptClassesOf } from './bundle';

/** What a compiled bundle finds on the page, and where it leaves what it made. */
interface ScriptApi {
  readonly version: number;
  readonly Behaviour: typeof Behaviour;
  /** Its classes, once every script of it has loaded; a rejection when one threw. */
  bundle?: unknown;
}

/**
 * Runs the compiled bundle at `url` and gives its classes: in the editor's
 * window, and in the page of a game.
 *
 * By a `<script>` it then takes away, and never `import()`: a page keeps every
 * module it imports for as long as it lives, so each script edited before a
 * Play left 3 MB behind, fifty scripts and their source map. A classic script
 * goes with the last game that runs its classes.
 *
 * The bundle reads the API off the page rather than importing it, since it must
 * not hold a runtime of its own: a second three.js in memory, and `instanceof`
 * failing from one to the other. It checks its version, and refuses to load
 * under another.
 *
 * One at a time: what a bundle leaves is read off the page.
 */
export async function loadScriptBundle(url: string): Promise<ScriptBundle> {
  const api: ScriptApi = { version: SCRIPT_API_VERSION, Behaviour };
  Reflect.set(globalThis, '__STUDIO_SCRIPT_API__', api);
  const tag = document.createElement('script');
  try {
    await new Promise<void>((resolve, reject) => {
      tag.onload = () => resolve();
      tag.onerror = () => reject(new Error(`${url} could not be loaded.`));
      tag.src = url;
      document.head.append(tag);
    });
    // Loaded all the same when it does not parse, which the page alone is told.
    if (api.bundle === undefined) throw new Error(`${url} did not run: the page's console says why.`);
    return new ScriptBundle(scriptClassesOf(await api.bundle));
  } finally {
    tag.remove();
    // The page would hold the bundle's code by it until the next one.
    delete api.bundle;
  }
}

export const scriptBundleLoader: BundleLoaderDefinition = { id: scriptKind.id, load: loadScriptBundle };

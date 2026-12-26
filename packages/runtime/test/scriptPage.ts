import { resolveObjectURL } from 'node:buffer';
import { runInThisContext } from 'node:vm';
import type { ScriptClasses } from '../src/scripting/scriptBundle';
import { loadScriptBundle } from '../src/scripting/scriptLoader';

/*
 * What a compiled bundle needs of a page, under Node: a `<script>` that runs
 * the text its address leads to, as a classic script and in the page's own
 * realm, so that a module's syntax is refused here as it is there.
 */

/** A `<script>`, as far as the loader uses one. */
class ScriptTag {
  src = '';
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;

  constructor(private readonly page: Set<ScriptTag>) {}

  remove(): void {
    this.page.delete(this);
  }
}

export interface ScriptPage {
  /** What a test puts in `globalThis.document`. */
  readonly document: object;
  /** The tags on the page. */
  readonly tags: ReadonlySet<ScriptTag>;
  /** What its scripts threw: a browser says it to the page, and the tag has loaded all the same. */
  readonly uncaught: readonly unknown[];
}

export function scriptPage(): ScriptPage {
  const tags = new Set<ScriptTag>();
  const uncaught: unknown[] = [];
  const run = async (tag: ScriptTag): Promise<void> => {
    const blob = resolveObjectURL(tag.src);
    if (blob === undefined) {
      tag.onerror?.();
      return;
    }
    const text = await blob.text();
    try {
      runInThisContext(text, { filename: tag.src });
    } catch (cause) {
      uncaught.push(cause);
    }
    tag.onload?.();
  };
  const head = {
    append(tag: ScriptTag): void {
      tags.add(tag);
      void run(tag);
    },
  };
  return { document: { createElement: () => new ScriptTag(tags), head }, tags, uncaught };
}

/** The classes of a compiled bundle, loaded as the editor's window and the player load it. */
export async function loadedInPage(code: string, page: ScriptPage = scriptPage()): Promise<ScriptClasses> {
  const before: unknown = Reflect.get(globalThis, 'document');
  const url = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
  Reflect.set(globalThis, 'document', page.document);
  try {
    return await loadScriptBundle(url);
  } finally {
    if (before === undefined) Reflect.deleteProperty(globalThis, 'document');
    else Reflect.set(globalThis, 'document', before);
    URL.revokeObjectURL(url);
  }
}

import { fixedId, isAssetId, type AssetEntry } from '@three-studio/core';
import { defineWindowService, type PlayAnswer, type ReadonlyStore, type WindowService } from '@three-studio/editor';
import { callHost } from '@three-studio/host-api';
import type { ScriptPropertyDef } from '@three-studio/runtime';
import { scriptKind } from '@three-studio/scripting/core';
import { SCRIPT_CHANNELS } from '@three-studio/scripting/host-api';
import { loadScriptBundle, scriptTypings, type ScriptBundle } from '@three-studio/scripting/runtime';
import { createStore } from 'zustand';

export interface ScriptsState {
  /** What the last build was refused for. The Console says them, and the warnings. */
  readonly errors: readonly string[];
  /** Bumped at each build that changed the classes, for the Inspector to read their properties again. */
  readonly revision: number;
  /**
   * The bundle loaded now, whose classes Play hands to the game it runs. `null`
   * before the first one, and once a failed build has dropped it.
   */
  readonly bundle: ScriptBundle | null;
}

/** The project's scripts, compiled by the host and loaded into this window. */
export interface ScriptsService extends WindowService {
  readonly store: ReadonlyStore<ScriptsState>;
  /**
   * Compiles the project's scripts and loads the bundle; whether it compiled.
   * One build at a time: the one asked while another runs waits for it, then
   * compiles afresh. Run together, one would drop the classes the other has just
   * loaded, and Play, pressed as the window builds what changed on disk, start a
   * game with none; and one page loads one bundle at a time (`loadScriptBundle`).
   */
  build(): Promise<boolean>;
  /** Compiles them afresh, so that editing one and pressing Play is the whole loop: no build step to remember. */
  beforePlay(): Promise<PlayAnswer>;
  /** The fields a script declares, as its class was last compiled; none for one that is not. */
  propertiesFor(assetId: string): Record<string, ScriptPropertyDef>;
}

export const scriptsService = defineWindowService<ScriptsService>({
  id: fixedId('windowService', 'scripting'),
  create({ host, assets, project }, registries) {
    const store = createStore<ScriptsState>()(() => ({ errors: [], revision: 0, bundle: null }));
    const { getState: get, setState: set } = store;

    /** Kept alive so stack traces from the running bundle stay resolvable. */
    let previousBundleUrl: string | null = null;
    /**
     * The bundle whose classes are held now — `null` before the first one and
     * once a failed build has dropped them. A build handing back this same code
     * loads nothing.
     */
    let loadedCode: string | null = null;

    /**
     * Refused: the classes held go with it. Leaving them in place meant a typo in
     * a script silently ran the *previous* version, which looks like the edit
     * simply had no effect.
     */
    const refused = (errors: readonly string[]): false => {
      for (const error of errors) console.error(`[script build] ${error}`);
      loadedCode = null;
      set({ bundle: null, errors, revision: get().revision + 1 });
      return false;
    };

    const buildNow = async (): Promise<boolean> => {
      try {
        const { code, errors, warnings } = await callHost(host, SCRIPT_CHANNELS.build);
        if (errors.length > 0) return refused(errors);

        // The main process compiles on every call, so code equal to what was
        // loaded means the sources did not change, and the classes held match
        // them. Loading it again would discard live state for nothing — and a
        // Play of unchanged scripts redraws nothing that follows this store.
        if (code === loadedCode) return true;

        // A blob URL rather than a data URL: sourcemaps resolve, and the CSP
        // already allows `blob:` in script-src for exactly this.
        const url = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
        // The previous bundle's URL is released only now. Revoking as soon as it
        // had loaded made devtools unable to fetch the source behind a script's
        // stack trace, which is the moment it is most wanted.
        if (previousBundleUrl) URL.revokeObjectURL(previousBundleUrl);
        previousBundleUrl = url;
        const bundle = await loadScriptBundle(url);
        loadedCode = code;

        for (const warning of warnings) console.warn(`[script build] ${warning}`);
        set({ bundle, errors: [], revision: get().revision + 1 });
        return true;
      } catch (cause) {
        return refused([cause instanceof Error ? cause.message : String(cause)]);
      }
    };
    /** The last build asked for. Never rejects: what failed is in the store. */
    let last: Promise<boolean> = Promise.resolve(true);

    const service: ScriptsService = {
      store,

      build: () => (last = last.then(buildNow)),

      async beforePlay() {
        if (await service.build()) return { ok: true, kind: scriptKind.id, bundle: get().bundle };
        // Refused rather than started, as Unity refuses to enter play mode on a
        // compile error: started anyway, Play would run a build that does not
        // match the code on screen. The errors are in the Console already, where
        // the build wrote them.
        const { length } = get().errors;
        return {
          ok: false,
          title: 'Scripts did not compile',
          description: `${length} ${length === 1 ? 'error' : 'errors'}, listed in the Console.`,
        };
      },

      propertiesFor: (assetId) => (isAssetId(assetId) ? get().bundle?.classes.get(assetId)?.properties : undefined) ?? {},
    };

    /** The scripts the last build was asked for, each the entry the assets then held. */
    let built: readonly AssetEntry[] = [];
    // One came, changed, moved or went, whoever did it: the Inspector draws a
    // script's declared properties from its compiled class, so a field declared
    // in another program shows without a Play. An entry nothing changed is the
    // same object, so this compares no contents.
    assets.store.subscribe((now, before) => {
      if (now.manifest === before.manifest) return;
      const listed = assets.byKind(scriptKind.id);
      if (listed.length === built.length && listed.every((entry, at) => entry === built[at])) return;
      built = listed;
      void service.build();
    });

    // The typings, for an editor of the author's own, written from the registries
    // this window runs: the main process activates no runtime part, and cannot
    // know what a module gives scripts. Once, as the project opens. An aid and
    // not the project: one that cannot be written leaves the project open.
    const stop = project.store.subscribe(({ summary }) => {
      if (summary === null) return;
      stop();
      void callHost(host, SCRIPT_CHANNELS.writeTypings, scriptTypings(registries)).catch(() => undefined);
    });

    return service;
  },
});

import { isAssetId, scriptKind } from '@three-studio/core';
import { SCRIPT_CHANNELS, callHost, type StudioBridge } from '@three-studio/host-api';
import {
  loadScriptBundle,
  type ScriptBundle,
  type ScriptPropertyDef,
} from '@three-studio/runtime';
import { createStore } from 'zustand';
import type { ReadonlyStore } from './store';
import type { PlayAnswer, WindowService } from './windowService';

export interface ScriptsState {
  readonly building: boolean;
  readonly errors: readonly string[];
  readonly warnings: readonly string[];
  /** Bumped after each successful build so the inspector re-reads properties. */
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
  propertiesFor(assetId: string): Record<string, ScriptPropertyDef>;
  displayName(assetId: string): string | null;
}

export function createScriptsService(host: StudioBridge): ScriptsService {
  const store = createStore<ScriptsState>()(() => ({
    building: false,
    errors: [],
    warnings: [],
    revision: 0,
    bundle: null,
  }));
  const { getState: get, setState: set } = store;

  /** Kept alive so stack traces from the running bundle stay resolvable. */
  let previousBundleUrl: string | null = null;
  /**
   * The bundle whose classes are held now — `null` before the first one and once
   * a failed build has dropped them. A build handing back this same code loads
   * nothing.
   */
  let loadedCode: string | null = null;

  const buildNow = async (): Promise<boolean> => {
    set({ building: true, errors: [], warnings: [] });
    try {
      const result = await callHost(host, SCRIPT_CHANNELS.build);
      if (result.errors.length > 0) {
        // Dropped even on failure. Leaving them in place meant a typo in a
        // script silently ran the *previous* version, which looks like the
        // edit simply had no effect.
        loadedCode = null;
        set({
          bundle: null,
          errors: result.errors,
          warnings: result.warnings,
          revision: get().revision + 1,
        });
        for (const error of result.errors) console.error(`[script build] ${error}`);
        return false;
      }

      // The main process compiles on every call, so code equal to what was
      // loaded means the sources did not change, and the classes held match
      // them. Loading it again would discard live state for nothing.
      if (result.code === loadedCode) {
        set({ warnings: result.warnings });
        return true;
      }

      // Previous classes are dropped first so a deleted script stops resolving.
      set({ bundle: null });
      loadedCode = null;

      // A blob URL rather than a data URL: sourcemaps resolve, and the CSP
      // already allows `blob:` in script-src for exactly this.
      const blob = new Blob([result.code], { type: 'text/javascript' });
      const url = URL.createObjectURL(blob);
      // The previous bundle's URL is released only now. Revoking as soon as it
      // had loaded made devtools unable to fetch the source behind a script's
      // stack trace, which is the moment it is most wanted.
      if (previousBundleUrl) URL.revokeObjectURL(previousBundleUrl);
      previousBundleUrl = url;
      const bundle = await loadScriptBundle(url);
      loadedCode = result.code;

      for (const warning of result.warnings) console.warn(`[script build] ${warning}`);
      set({ bundle, warnings: result.warnings, revision: get().revision + 1 });
      return true;
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : String(cause);
      console.error(`[script build] ${message}`);
      set({ errors: [message] });
      return false;
    } finally {
      set({ building: false });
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
    displayName: (assetId) => (isAssetId(assetId) ? get().bundle?.classes.get(assetId)?.name : undefined) ?? null,
  };
  return service;
}

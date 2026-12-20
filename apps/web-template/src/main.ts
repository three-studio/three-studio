import {
  BUILD_FORMAT_VERSION,
  BUILD_LAYOUT,
  type AssetSettings,
  type BuildManifest,
  type TextureEncoding,
  activateCore,
  decodeScene,
  encodePath,
  idMapOf,
  isAssetId,
  prefabsFromJson,
  decodeProjectSettings,
  unwrap,
  type CoreRegistries,
  type SceneDoc,
} from '@three-studio/core';
import * as particlesCore from '@three-studio/particles/core';
import * as particlesRuntime from '@three-studio/particles/runtime';
import { Game } from '@three-studio/runtime/game/Game';
import { audioOf } from '@three-studio/runtime/audio/audioOf';
import { AssetCache } from '@three-studio/runtime/assets/AssetCache';
import { activateRuntime, createRuntimeRegistries } from '@three-studio/runtime/registries';
import { announce } from './announce';
import { unlockAudioOnGesture } from './audioGesture';
import { blockPageZoom } from './pageZoom';
import { entrySceneName, sceneOf } from './scenes';
import { createRenderer, rendererOptionsOf } from '@three-studio/runtime/RendererFactory';
import { forgetRenderLists, resizeRenderer } from '@three-studio/runtime/render/threeRenderer';
import { RenderHost } from '@three-studio/runtime/render/RenderHost';
import { StudioTime } from '@three-studio/runtime/time/StudioTime';
import type { AssetResolver } from '@three-studio/runtime/assets/AssetResolver';
import {
  NO_SCRIPTS,
  publishScriptApi,
  scriptClassesOf,
  type ScriptClasses,
} from '@three-studio/runtime/scripting/scriptBundle';

/**
 * The player an exported build ships.
 *
 * It is deliberately thin: the world owns the scene graph, physics and
 * behaviours, and neither the renderer nor the loop, so what runs here is the
 * same code the editor runs in play mode. Anything this file had to reimplement
 * would be a place the two could drift apart.
 *
 * It reads what the exporter writes in `game/` beside it:
 *   build.json   the manifest: what the profile chose, the scenes, the asset
 *                table, materials and prefabs — see `BuildManifest`
 *   scenes/…     every scene, the entry point first in `build.scenes`
 *   assets/…     what the scenes use
 *   scripts/…    the compiled behaviours, when the project has any
 *
 * Every path but the manifest's own is read **off the manifest**, relative to
 * it, so there is one way to find a file and nothing is worked out twice.
 */

/** Where the manifest is, from the page — and, through it, every other file of the game. */
const MANIFEST_URL = new URL(BUILD_LAYOUT.manifest, document.baseURI);

/**
 * What the game's asset cache keeps of the files nothing holds any more:
 * nothing. A game runs on phones too, and a scene left is rarely re-entered at
 * once — while what two consecutive scenes share, the switch between them
 * holds across.
 */
const PLAYER_IDLE_ASSET_BYTES = 0;

/**
 * A path the manifest holds, as the URL to fetch.
 *
 * Against the manifest rather than the page: the exporter and the device
 * server both write paths relative to it, and the page may carry a `<base>`.
 * Encoded segment by segment — see `encodePath` — since an asset may be named
 * `brick wall #2.png`.
 */
function resolve(path: string): string {
  return new URL(encodePath(path), MANIFEST_URL).href;
}

// Before anything loads: the loading screen and the Play screen are pinched
// too, and a page zoomed there opens the game zoomed.
blockPageZoom(document);

const canvas = document.querySelector<HTMLCanvasElement>('#view');
const overlay = document.querySelector<HTMLElement>('#overlay');
const message = document.querySelector<HTMLElement>('#message');
const startButton = document.querySelector<HTMLButtonElement>('#start');

async function fetchJson<T>(url: string): Promise<T> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: ${response.status} ${response.statusText}`);
  return (await response.json()) as T;
}

function buildResolver(
  paths: Record<string, string>,
  encodings: Record<string, TextureEncoding> = {},
  settings: Record<string, AssetSettings> = {},
): AssetResolver {
  return {
    // Off the manifest, so the build runs from a subdirectory as happily as
    // from a root — and from wherever the `<base>` an export can carry points.
    url: (assetId) => {
      const path = paths[assetId];
      return path === undefined ? null : resolve(path);
    },
    // `null` means "the extension knows", which is true of everything the
    // exporter did not have to write down.
    encoding: (assetId) => encodings[assetId] ?? null,
    // `null` means "use the format's defaults", which is what a build from
    // before this field was written already relied on.
    settings: (assetId) => settings[assetId] ?? null,
  };
}

/**
 * One scene, by whichever half of its identity was named.
 *
 * Looked up, never formed: the manifest says where each scene is, and the
 * exporter names them by their content, so a path worked out from an id would
 * be a guess.
 */
async function readScene(registries: CoreRegistries, build: BuildManifest, named: string): Promise<SceneDoc> {
  const { path } = sceneOf(build, named);
  const response = await fetch(resolve(path));
  // Named, so a missing scene reads as a missing scene. Without it a static
  // server's 404 page is handed to the parser, which reports a syntax error.
  if (!response.ok) throw new Error(`${path}: ${response.status} ${response.statusText}`);
  return unwrap(decodeScene(registries, await response.text()), path);
}

/** The compiled behaviours' classes, decoded from what the bundle exports; none when it has none, or fails. */
async function loadScripts(file: string | null): Promise<ScriptClasses> {
  publishScriptApi();
  if (!file) return NO_SCRIPTS; // The build manifest says this project has no scripts.

  try {
    // Off the manifest, not `import.meta.url`: this module lives in `player/`,
    // and resolving from it asked for `player/scripts.mjs`.
    return scriptClassesOf(await import(/* @vite-ignore */ resolve(file)));
  } catch (cause) {
    // A scene without its behaviours is worth more than a black page: the
    // geometry, lights and camera are all still there to look at.
    console.error('[studio] scripts failed to load; running without them:', cause);
    return NO_SCRIPTS;
  }
}

async function boot(): Promise<void> {
  if (!canvas || !overlay || !message || !startButton) throw new Error('template markup missing');

  const build = await fetchJson<BuildManifest>(MANIFEST_URL.href);
  // Checked before the data is touched, and for equality: an export always
  // ships the player it came with, so another format means a folder holding two
  // versions — a player copied over an old build, or a half-copied upload.
  // Saying so beats failing on a field that is not there.
  if (build.formatVersion !== BUILD_FORMAT_VERSION) {
    throw new Error(
      `This folder holds format ${String(build.formatVersion)} data beside a player that reads format ${BUILD_FORMAT_VERSION}. Export the game again.`,
    );
  }

  // The page's composition root: what the game is built from, made and filled
  // once, before the first scene is decoded through it. The device page runs
  // this same page, so it is that page's root too.
  const registries = createRuntimeRegistries();
  activateCore(registries);
  particlesCore.activate(registries);
  activateRuntime(registries);
  particlesRuntime.activate(registries);

  /*
   * The entry scene can only be asked for once the manifest has arrived, since
   * the manifest is what names it. It used to be `scene.json` and could go out
   * in the same breath as `build.json`; that fixed name is exactly the
   * asymmetry format 5 removed, and one round trip is what it cost.
   */
  const entry = build.scenes[0];
  if (entry === undefined) throw new Error('This build lists no scene to start on.');
  const scene = await readScene(registries, build, entry.id);

  const scripts = await loadScripts(build.scripts);

  const { materials, physicsMaterials } = build;
  // Read by this build's registries, as `project.json` is in the editor: a
  // value its setting refuses stops the game, named, as another format does.
  const settings = unwrap(decodeProjectSettings(registries, build.settings), BUILD_LAYOUT.manifest);

  const { renderer, backend } = await createRenderer({ canvas, ...rendererOptionsOf(settings) });

  // Built before the game so its world can mix into it. A browser will not
  // start it here — that takes a user gesture: the Play button below, or the
  // first touch on a page that started without it.
  const audioContext = typeof AudioContext === 'undefined' ? undefined : new AudioContext();

  // The game's loaded files, for every scene it moves through; its frame is
  // begun by the loop below.
  const assets = new AssetCache(registries, {
    resolver: buildResolver(build.assets, build.textureEncodings, build.assetSettings),
    idleBudgetBytes: PLAYER_IDLE_ASSET_BYTES,
  });

  // The page's clock, made before the game so that its world reads it: the
  // player owns the loop, so it owns the clock — installed below.
  const time = new StudioTime();

  // The game's frames, and the screen layers its world lays over the canvas:
  // the touch sticks, stacked in the canvas's parent.
  const host = new RenderHost({ renderer });
  host.setStage(canvas.parentElement);

  // A game rather than a world alone: a game is a sequence of scenes, and a
  // script that moves to the next one has to reach something that can.
  const game = new Game({
    source: {
      // By id, or by the name a script held: `sceneOf` finds either, and the
      // manifest says where the file is.
      read: (named: string) => readScene(registries, build, named),
    },
    registries,
    scripts,
    assets,
    time,
    // Records in the manifest, as a message is, and Maps here: a key read back
    // as an id is checked as one.
    materials: idMapOf(materials, isAssetId),
    physicsMaterials: idMapOf(physicsMaterials, isAssetId),
    // The manifest holds each as the JSON of a file, and a document keeps its
    // entities in a Map: read here, once, as the editor reads a file.
    prefabs: prefabsFromJson(registries, build.prefabs),
    settings,
    renderer,
    element: canvas,
    view: host,
    audioContext,
  });

  // Expanded exactly as the editor expands it, so a build shows what play mode
  // showed.
  await game.start(entrySceneName(build), scene);

  // Every camera of the scene, by the rule the editor's Play fits by too.
  const resize = () => {
    resizeRenderer(renderer, window.innerWidth, window.innerHeight);
    game.world?.cameras.setAspect(window.innerWidth / window.innerHeight);
  };
  window.addEventListener('resize', resize);
  resize();

  document.title = build.title || scene.name;

  // The player owns the loop, so it owns the clock: this is what makes three's
  // `time` node — and therefore every node material in the build — read the
  // same seconds the scripts and the physics do. See `time/StudioTime`.
  time.install();

  let last = performance.now();
  renderer.setAnimationLoop(() => {
    const now = performance.now();
    // Clamped: a backgrounded tab resumes with a delta of several seconds,
    // which would teleport every body through the floor on the first step.
    const delta = Math.min((now - last) / 1000, 0.1);
    last = now;

    time.advance(delta);
    // Once per frame, before the world's: what a scene let go of last frame
    // is freed now that the frame that drew it has been submitted, and three
    // forgets the lists that may still hold it.
    if (assets.beginFrame() > 0) forgetRenderLists(renderer);
    game.update(time.delta);
    const world = game.world;
    if (world) host.draw(world.scene, world.cameras.active);
  });

  message.textContent = build.title || scene.name;
  // The game's engine, in its one world.
  const audio = () => (game.world === null ? null : audioOf(game.world));

  let started = false;
  // What the Play button does, once: a page the editor restarted calls it
  // without the button, and a click that lands after it must not do it twice.
  const start = (): void => {
    if (started) return;
    started = true;
    overlay.hidden = true;
    canvas.focus();
    // The gesture the whole page exists to collect, as far as audio is
    // concerned: a context created without one stays suspended, and a build
    // that is silent for that reason says nothing about it anywhere.
    void audio()?.unlock();
  };
  startButton.hidden = false;
  startButton.addEventListener('click', start);
  // Any gesture, not only the Play button: a page started without it — a
  // phone the editor restarted — would otherwise stay silent for good. In an
  // export the Play tap is the first gesture, and starts the sound as before.
  if (audioContext !== undefined) {
    unlockAudioOnGesture(
      window,
      () => void audio()?.unlock(),
      () => audioContext.state === 'running',
    );
  }

  // A game nobody is looking at is a game nobody should be hearing. The root
  // gain and not `context.suspend()`, so the timeline keeps running and a
  // returning player does not find every loop restarted.
  document.addEventListener('visibilitychange', () => {
    audio()?.setSuspended(document.hidden);
  });

  // Surfaced rather than swallowed: a build with no camera or no collider is
  // the single most likely thing to look broken for no visible reason.
  const report = (warnings: readonly string[]) => {
    if (warnings.length > 0) console.warn('[studio]', warnings.join('\n'));
  };
  // Heard once for the game's one world: what each scene's start finds is said
  // as it is found, and those of the second level are as worth hearing as the
  // first's. The entry's were found before anyone listened.
  const world = game.world;
  if (world !== null) {
    world.onWarning = report;
    report(world.warnings);
  }
  game.onSceneChanged = resize;

  // Last, once the page is whole: whoever hears this may start the game at
  // once. See `announce.ts` for who does.
  announce({ state: 'running', backend, renderer, game, start });
}

boot().catch((cause: unknown) => {
  const text = cause instanceof Error ? cause.message : String(cause);
  if (message) message.textContent = `Could not start: ${text}`;
  console.error('[studio] boot failed:', cause);
  announce({ state: 'failed', error: text });
});

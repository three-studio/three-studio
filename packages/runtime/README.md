# @three-studio/runtime

The game runtime of [Three Studio](https://github.com/three-studio/three-studio) — a desktop 3D game
editor built on Three.js, React and Electron.

It takes a scene document from [`@three-studio/core`](https://www.npmjs.com/package/@three-studio/core)
and runs it: three.js (WebGPU with a WebGL fallback) for rendering, Rapier for physics, and a script host
for user behaviours. It is what an exported web build ships, and what the editor plays a scene with. It
never imports the editor. What else a game does — its sound, for one — comes from modules, each a package
of its own.

```bash
npm install @three-studio/runtime @three-studio/core three
```

With TypeScript, `@types/three` too.

## Use

The editor's **Package for web** ships a player of its own. This is the same game in a page of yours, with
the export's `game` folder beside it.

What the game is built from comes first: the component types, what draws each and what each does. Nothing
registers by being imported.

```ts
// registries.ts
import { activateCore } from '@three-studio/core';
import { activateRuntime, createRuntimeRegistries } from '@three-studio/runtime';

// A module's part goes after the kernel's part of its layer: its README has the lines.
export const registries = createRuntimeRegistries();
activateCore(registries);
activateRuntime(registries);
```

A component whose type is in none of them is left out of the game, and a warning names the type.

Then the page. It lays the canvas out, and the runtime only gives it a picture of that size: a canvas with
no size of its own shows a corner of the game, as large as the screen's pixel ratio makes it.

```html
<!-- index.html -->
<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>My game</title>
    <style>
      html, body { margin: 0; height: 100%; }
      canvas { display: block; width: 100%; height: 100%; }
    </style>
  </head>
  <body>
    <canvas></canvas>
    <script type="module" src="./main.ts"></script>
  </body>
</html>
```

The world owns the scene graph, the physics and the behaviours, and none of the rest: the
renderer, the loaded files, the clock and the loop are the page's. That is what lets the editor play a scene
in its own viewport with the code an exported build runs.

```ts
// main.ts
import {
  decodeAssetSettings,
  decodeBuildManifest,
  decodeJson,
  decodeLibraries,
  decodeProjectSettings,
  decodeScene,
  documentsOf,
  materialKind,
  physicsMaterialKind,
  prefabKind,
  scriptKind,
  unwrap,
  type AssetId,
} from '@three-studio/core';
import {
  AssetCache,
  Game,
  NO_SCRIPTS,
  RenderHost,
  StudioTime,
  createRenderer,
  publishScriptApi,
  rendererOptionsOf,
  resizeRenderer,
  scriptClassesOf,
} from '@three-studio/runtime';
import { registries } from './registries.js';

const at = (path: string): string => new URL(`game/${path}`, document.baseURI).href;
const read = async (path: string): Promise<string> => (await fetch(at(path))).text();

// `build.json` says where every other file is. `unwrap` throws, naming the file and each fault, for what does not read.
const MANIFEST = 'build.json';
const build = unwrap(decodeBuildManifest(unwrap(decodeJson(await read(MANIFEST)), MANIFEST)), MANIFEST);
const settings = unwrap(decodeProjectSettings(registries, build.settings), MANIFEST);
const libraries = unwrap(decodeLibraries(registries, build.libraries, ['libraries']), MANIFEST);

// The compiled scripts take the runtime from the page that runs them: published first, then they are loaded.
publishScriptApi();
const compiled = build.bundles[scriptKind.id];
const scripts = compiled === undefined ? NO_SCRIPTS : scriptClassesOf(await import(/* @vite-ignore */ at(compiled)));

// A scene names its assets by id, never by path: where a file lives is the page's to say, and what it was imported with.
const resolver = {
  url: (id: AssetId) => {
    const path = build.assets[id];
    return path === undefined ? null : at(path);
  },
  settings: (id: AssetId) => {
    const json = build.assetSettings[id];
    return json === undefined ? null : unwrap(decodeAssetSettings(registries, json, ['assetSettings', id]), MANIFEST);
  },
};
const assets = new AssetCache(registries, { resolver, idleBudgetBytes: 0 });

const source = {
  // By its id, or by the name a script gives it.
  read: async (named: string) => {
    const scene = build.scenes.find(({ id, name }) => id === named || name === named);
    if (scene === undefined) throw new Error(`This build has no scene "${named}".`);
    return unwrap(decodeScene(registries, await read(scene.path)), scene.path);
  },
};

const canvas = document.querySelector('canvas');
const [entry] = build.scenes;
if (canvas === null || entry === undefined) throw new Error('No canvas in this page, or no scene in this build.');
const { renderer } = await createRenderer({ canvas, ...rendererOptionsOf(settings) });
// It draws the world, its post-processing, then what the game lays over its canvas, in the canvas's parent.
const view = new RenderHost({ renderer });
view.setStage(canvas.parentElement);

// Installed, it is three's own: a material's `time` stops with the game.
const time = new StudioTime();
time.install();

const game = new Game({
  registries,
  source,
  settings,
  scripts,
  assets,
  time,
  renderer,
  view,
  element: canvas,
  materials: documentsOf(libraries, materialKind),
  physicsMaterials: documentsOf(libraries, physicsMaterialKind),
  prefabs: documentsOf(libraries, prefabKind),
});

// One world for the whole game: its first scene starts in it, and a script's `this.scenes.go` loads the next one there.
await game.start(entry.name, await source.read(entry.id));
if (game.world !== null) {
  // What is wrong with a scene is said, not thrown: no camera, no light, a type nothing here knows.
  game.world.onWarning = (warnings) => console.warn(warnings.join('\n'));
  if (game.world.warnings.length > 0) console.warn(game.world.warnings.join('\n'));
}

const resize = (): void => {
  resizeRenderer(renderer, innerWidth, innerHeight);
  game.world?.cameras.setAspect(innerWidth / innerHeight);
};
addEventListener('resize', resize);
resize();
// Nobody hears, nor simulates, a page nobody is looking at.
document.addEventListener('visibilitychange', () => game.setSuspended(document.hidden));

let last = performance.now();
renderer.setAnimationLoop(() => {
  const now = performance.now();
  // Clamped: a tab brought back returns with a delta of several seconds, which would put every body through the floor.
  time.advance(Math.min((now - last) / 1000, 0.1));
  last = now;
  assets.beginFrame();
  game.update(time.delta);
  if (game.world !== null) view.draw(game.world.scene, game.world.cameras.active);
});
```

## The patch of three

Three Studio runs three 0.185.1 with a patch, which this package ships. Without it, everything works but:

- an FBX that declares a normal layer and leaves it empty, as an Unreal `UCX_` collision hull does, does not
  load, and takes the rest of its file with it;
- the memory of a light that is removed is not given back.

[patch-package](https://www.npmjs.com/package/patch-package) applies it, after each install:

```json
"postinstall": "patch-package --patch-dir node_modules/@three-studio/runtime/dist/patches"
```

## What's in it

| | |
| --- | --- |
| **World** | fixed-step loop, the phases of a frame, subsystems and component systems, mesh batching |
| **Scenes** | `Game` (one world per game; load, loading scene, activate, cancel), `SceneBinder` (document → three objects) |
| **Rendering** | `createRenderer` — WebGPU, falling back to WebGL —, `RenderHost` — the world, its post-processing, the layers over it |
| **Physics** | `PhysicsWorld` — Rapier rigid bodies, colliders, joints and queries — and a character-style `PlayerController` |
| **Scripting** | `Behaviour` and the lifecycle hooks (`onAwake` / `onStart` / `onUpdate` / `onFixedUpdate` / `onLateUpdate` / `onDestroy`), declared editable properties, entities reached through handles (`this.entity`, `this.world.entity(id)`, `find(type)` under one) and moved through the transform the world draws, and what each feature gives scripts by contribution (`scriptMembers`) |
| **Assets** | model loading for glTF / GLB / FBX / OBJ, import settings applied the same way the editor applies them, one cache for the files a game holds |

## Status

A proof of concept. It runs and it is tested, but there is no stability guarantee. See the
[project README](https://github.com/three-studio/three-studio#-project-status).

## License

[MIT](LICENSE)

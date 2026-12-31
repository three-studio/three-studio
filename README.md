<div align="center">

# Three Studio

**A desktop 3D game editor — built on Three.js, React and Electron.**

[![Status](https://img.shields.io/badge/status-proof%20of%20concept-orange)](#-project-status)
[![Three.js](https://img.shields.io/badge/three.js-0.185-black?logo=three.js)](https://threejs.org)
[![Electron](https://img.shields.io/badge/electron-43-47848F?logo=electron&logoColor=white)](https://electronjs.org)
[![React](https://img.shields.io/badge/react-19-61DAFB?logo=react&logoColor=black)](https://react.dev)
[![TypeScript](https://img.shields.io/badge/typescript-7-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org)
[![Rapier](https://img.shields.io/badge/physics-Rapier-red)](https://rapier.rs)
[![Tests](https://img.shields.io/badge/tests-vitest-6E9F18?logo=vitest&logoColor=white)](https://vitest.dev)
[![License](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

<!-- Screenshots -->
![Three Studio Screenshot](screenshot.png)

</div>

---

## ✨ What is it?

Three Studio is a **scene editor and game runtime for the web, running as a native desktop app**.
You open a project, drag models into a viewport, place lights, cameras, colliders and sounds,
attach TypeScript behaviours, press **Play** to test inside the editor — then **package the whole
thing as a static web build** that runs in any browser.

## 🚧 Project status

> **This is a proof of concept.** It is a personal R&D project: it runs, it edits, it plays, it
> exports — but it is **not production software**. Expect rough edges, missing features, breaking
> changes to on-disk formats between commits. Installers are published on the
> [Releases page](https://github.com/three-studio/three-studio/releases) but are **unsigned**, so
> macOS and Windows will both warn before letting them run. There is no support commitment and no
> stability guarantee.
>
> What it *is*: a serious, tested exploration of how much of a real game editor can live on top of
> Three.js and the web platform. 705 unit tests, strict package boundaries, and a headless smoke
> harness that boots the whole stack.

## 🧩 Features

### Editor shell
- **Two windows** — a launcher that picks a project, an editor that edits one.
- **Dockable panels** (dockview): Viewport, Hierarchy, Inspector, Project, Console.
- **Saved layouts** — name a layout, restore it, reset to default.
- **Command registry** driving the menu bar, the toolbar and the keyboard shortcuts from one place.
- Toasts, modal/overlay stack, project settings, recent projects.

### Viewport
- **Play where you edit** — the game runs in the Viewport, in place of the edit view, and Stop puts the
  edit view back as it was left; Play Full Screen gives the game the whole screen. While it runs, a play
  bar names the scene it runs.
- **Fly camera** (`RMB` + `WASD`), orbit, pan, dolly, **frame selection**.
- **Transform gizmos** — select / move / rotate / scale, world or local space.
- **GPU picking**, selection outline, drop plane for drag-and-drop placement.
- Grid, sky/environment, light and audio markers.

### Scene & entities
- Full **scene graph**: parenting, grouping, reordering, visibility, lock.
- **Undo / redo** on every mutation, multi-selection, duplicate, delete.
- Multiple **scenes per project**, each versioned; a file of another format is refused at open, with words saying why.
- **Prefabs**: make, instance, override per-instance, unpack.

### Components
`mesh` · `model` · `water` · `camera` · `light` · `sky` · `environmentLight` · `fog` · `collider` · `rigidBody` · `script` ·
`audioSource` · `audioListener` · `playerController` · `prefabInstance` · material assets

The Inspector is generated from a component's declared schema (Tweakpane), including asset pickers
and entity references.

### Assets & import pipeline
- **Formats**: glTF / GLB, FBX, OBJ, textures (PNG/JPG/WebP/KTX…), audio, JSON data.
- **Import dialog** with live preview — a turntable for models, a chequerboard for images, a
  waveform for sounds — plus destination browsing and per-format settings.
- **Unit fixing**: a model's bounding box is shown in the file's own units, with a **Fit to 1 m**
  button.
- **Nothing is written until you press Import** — the session lives in memory in the main process.
- **Stable ids in `.meta.json` sidecars**: scenes reference ids, never paths, so folders and assets
  can be renamed freely.
- **Import settings are read everywhere** — editor, play mode and exported build agree on scale,
  gain, mono downmix, colour space.

### Models
- **Unpack Model** — turn an imported file into one entity per node, addressed by child index so it survives re-imports.
- **Material override** per model or per unpacked piece, on top of what the file ships.

### Runtime
- **Three.js (WebGPU-capable) renderer**, ECS-ish system layer, resource arena, mesh batching.
- **One clock** for the simulation and every shader: three's TSL `time` node is re-pointed at it, so
  Pause and the timescale stop the water and the sky along with the physics.
- **Rapier physics**: rigid bodies, colliders, character-style player controller.
- **Play mode in-editor**: the scene is locked while the game runs, on a copy of its own, so Stop
  finds it exactly as it was — playing never dirties a scene. The game hears the keyboard while its
  view has the focus, so typing in a panel never reaches it; ⇧Esc, F9 and F10 stop, pause and step it.
- **Scripting**: user TypeScript compiled in-app by esbuild, with lifecycle hooks
  (`onAwake` / `onStart` / `onUpdate` / `onFixedUpdate` / `onLateUpdate` / `onDestroy`), declared
  editable properties (numbers, colours, vec3, enums, entity and asset pickers), and APIs for
  input, scenes, timers and audio.
- **Audio** (in progress): a hand-built Web Audio graph — 32-voice mixer with priority stealing,
  a continuous 2D↔3D `spatialBlend` dial, buses, per-window editor/game isolation.

### Export
- **Package for web** — copies the prebuilt player and adds the scenes, the assets and the compiled
  scripts. The output is a static folder you can drop on any host.
- **Only what a game uses** — the physics engine, the audio, the scripts: each module ships when a scene, a
  prefab or a script asks for it, and the report says what did. Without a physics engine to download, a
  small scene is 4.4 MB lighter.
- **Base URL** — left empty, every URL stays relative to the page, which works at any address that
  ends in a slash. Set it (`/`, `/games/demo/`, `http://localhost:8080/`) and the exporter writes a
  `<base>` on the page, which moves the player bundle, the JSON, the assets and the scripts
  together. It is also the fix for a host that serves `/games/demo` without redirecting to
  `/games/demo/`, where relative URLs resolve one level too high.
- Build profiles, progress reporting, warnings surfaced in a toast.
- **From a terminal or a CI too**, byte for byte the same build: see [Command line](#-command-line).

---

## 🚀 Getting started (developers)

### Requirements

| | |
| --- | --- |
| **Node.js** | `>= 22.12` — repo is developed on `24.8.0`, see [`.nvmrc`](.nvmrc) |
| **npm** | 10+ (workspaces) |

### Install

```bash
git clone https://github.com/three-studio/three-studio.git
cd three-studio

nvm use          # Node 24.8.0
npm install      # workspaces + patch-package postinstall
```

> **`Error: Electron uninstall` on first run?** The Electron binary was not fetched by the
> postinstall hook. Get it manually:
> ```bash
> node node_modules/electron/install.js
> ```

### Run

```bash
npm run dev
```

This builds the web player once, starts electron-vite and opens the **launcher**. Create or pick a
project folder — the editor window opens on it, with renderer HMR live.

### Scripts

| Command | What it does |
| --- | --- |
| `npm run dev` | electron-vite dev server + Electron, renderer HMR |
| `npm run build` | Production build of the app into `apps/desktop/out`, and of the command line into `apps/cli/dist` |
| `npm run dist` | Build + package for **this** machine into `apps/desktop/release` |
| `npm run dist:mac` / `dist:win` / `dist:linux` | Same, targeting one platform explicitly |
| `npm run build:web` | Builds the exported-game player into `apps/player/dist`, and the device client into `modules/devices/dist` |
| `npm run build:packages` | Builds every package for npm — the libraries, the modules, the command line —, each into its `dist/` |
| `npm run check:packages` | Builds them, installs them in a project outside the repository, compiles their declarations and the examples of their READMEs there, and builds a game with them. On a Mac, draws that game and the editor's window in Chrome too; `PICTURES=<folder>` keeps what each looked like |
| `npm run version:packages 0.7.0` | Moves the one number they share: every manifest, every pin between them, the lock file and `ENGINE_VERSION` |
| `npm run publish:packages` | Runs that check, then says what it would send to npm. `npm run publish:packages -- --yes` sends each package after what it needs, passing over what npm holds already: one cut short goes on from there |
| `npm run typecheck` | `tsc --noEmit` across every workspace |
| `npm test` | Vitest (includes the package-boundary assertions) |
| `npm run test:watch` | Vitest in watch mode |

### Packaging

`npm run dist` packages for the machine it runs on. The per-platform variants exist for CI, and only
work there: `esbuild` and `sharp` are *runtime* dependencies — the packaged app compiles user scripts
with one and scales imported images with the other — and npm installs only the current machine's
binaries, so `npm run dist:win` from a Mac produces an installer that launches and then cannot compile
a single script, with nothing failing along the way.

Releases therefore go through GitHub Actions, one native runner per target. One manual workflow in the
**Actions** tab — **Release** (`.github/workflows/release.yml`) — and nothing fires on a push.

Pick the branch under *Use workflow from*, type a tag name, run it. Any name git can store is allowed:
`v1.4.0`, `v1.4.0-rc.1`, `v2026-summer`. The run refuses a name git cannot store and one already taken,
then runs the typecheck and the suite at that commit, builds macOS arm64 + x64, Windows x64 and Linux
x64 on four native runners, tags the commit, and publishes a release with the installers attached —
marked **Pre-release** when the version carries a `-`.

Two things about that order are deliberate. **The tag is created last**, once all four installers
exist: a run that fails leaves the name free to try again rather than burning it on a commit that never
shipped. And **the run is dispatched from a branch**, because `workflow_dispatch` executes the workflow
file as it exists on the ref you pick — dispatch from a tag and you get the file that tag was cut with,
so a fix to the release process could never apply to the release that needed it.

The tag is the authority on the **installer**: the release run stamps it into
`apps/desktop/package.json` on the runner, the one file electron-builder reads. `v1.4.0` therefore
gives installers named `three-studio-1.4.0-…` and an app that declares `1.4.0` to the operating
system, with nothing to bump by hand for a release. Nothing is committed — the version in the
repository only serves as the base for a tag that is not a version number, which packages as a
prerelease of it (`v2026-summer` → `0.6.0-2026-summer`).

**What the app displays is a different number, on purpose.** The launcher and the status bar read
`ENGINE_VERSION` from [`packages/core/src/constants.ts`](packages/core/src/constants.ts), which no
release touches — it also keys the derived indexes and stamps `project.engineVersion`, so it is the
source tree's own identity rather than the installer's. `npm run version:packages` moves it, with the
packages' versions, in a commit of its own when the product moves; the two agree whenever a tag is cut to
match a bump, which is the ordinary flow. The note on the constant is the full reasoning.

### Headless smoke run

A blank window and a working window look identical in a build log, so the stack can boot itself and
report what the renderer actually painted:

```bash
STUDIO_SMOKE=1 npm run dev
STUDIO_SMOKE=1 STUDIO_SMOKE_SHOT=/tmp/shot.png npm run dev
```

Four more environment variables steer it, all read in
[`apps/desktop/src/main/smoke.ts`](apps/desktop/src/main/smoke.ts):

| | |
| --- | --- |
| `STUDIO_SMOKE_SHOT=<path>` | Also write a PNG of what was painted |
| `STUDIO_SMOKE_PROJECT=<path>` | Open this project instead of stopping at the launcher |
| `STUDIO_SMOKE_SETUP=<js>` | Run this in the renderer first, to drive the editor into the state worth looking at |
| `STUDIO_SMOKE_SETTLE=<ms>` | Wait longer than the default 800 ms after the setup before capturing |

---

## 🧰 Command line

`@three-studio/cli` does without the editor what its **Package for web** does, in Node 22.12 or later: no
window, no Electron, and the same files to the byte.

```bash
npx @three-studio/cli build . --out dist   # the active build profile, or --profile <id>
npx @three-studio/cli check .              # reads everything, compiles the scripts, builds nothing
npx @three-studio/cli verify dist          # is this folder still what the build wrote?
```

`check` is stricter than a build, on purpose: a build warns of an asset that is not there and ships the
rest, a check fails. Each leaves with `0`, with `1` when the answer is no, or with `2` when the command is
badly written; what was asked for is on stdout, everything else on stderr.

In a CI, on the runner's own checkout of the project:

```yaml
- uses: actions/checkout@v7
- uses: actions/setup-node@v7
  with:
    node-version: 24
# Optional: the scaled images and the compressed models, made once.
- uses: actions/cache@v6
  with:
    path: .studio
    key: studio-${{ runner.os }}-${{ hashFiles('assets/**') }}
- run: npx @three-studio/cli@<version> check .
- run: npx @three-studio/cli@<version> build . --out dist
```

- **`<version>` is the editor's.** Until 1.0.0 the formats on disk change from one version to the next, and a
  command line reads its own alone. It refuses any other by naming both. So the package is published with
  each release, by hand, and the others with it: `npm run publish:packages`.
- **Commit every `.meta.json` with its file.** It holds the asset's id and its import settings. A file
  without one gets a new id, so whatever named it names nothing: `check` and `build` say which files those
  are.
- **Never cache `.studio/` under a looser key**, a `restore-keys` for one. A checkout dates every file anew,
  so what a sidecar says of its file is taken as it is: an image committed without its sidecar would ship the
  copy of its previous bytes.
- **The bytes are promised for one version on one kind of machine.** An image encoder may write others on
  another processor.

From a clone, it is `npm run build --workspace @three-studio/cli`, then `node apps/cli/dist/cli.js`.

---

## ⌨️ Controls

| Input | Action |
| --- | --- |
| Right button held | Mouse look; `WASD` to fly, `Q`/`E` down/up, `Shift` to boost |
| Wheel while looking | Adjust fly speed |
| Wheel | Dolly |
| Middle drag | Pan |
| `Alt` + left drag | Orbit the pivot |
| `F` | Frame the selection |
| `Q` `W` `E` `R` | Select / Move / Rotate / Scale |
| `Cmd/Ctrl` + `Z` / `Shift+Z` | Undo / redo |
| `Cmd/Ctrl` + `D` | Duplicate |
| `Delete` | Delete selection |

---

## 🏗️ Repository layout

```
packages/core        @three-studio/core — Pure data: scene schema, project schema, serialization, import contracts.
                     Depends on nothing — not three, not react, not node.
packages/host-api    @three-studio/host-api — The contract between the desktop app and its windows: calls, channels, handlers.
                     Depends on core alone.
packages/project     @three-studio/project — A project on disk, in Node: its scenes, its assets, what a game made of it holds.
                     Depends on core and host-api, and on sharp: no Electron.
packages/runtime     @three-studio/runtime — The game engine: three.js, and what a script acts through.
                     Never imports the editor.
packages/ui          @three-studio/ui — The kit the windows are drawn with: dialogs, menus, tooltips, toasts, prompts,
                     the overlay stack, the tokens and the stylesheet. Imports no workspace package.
packages/editor      @three-studio/editor — Editor UI: React shell, dock layout, viewport tooling, inspector, commands.
modules/audio        @three-studio/audio — Sound, a module: clips, sources and the ear, the mix a game plays, the editor's audition.
modules/devices      @three-studio/devices — A game on a phone before it is exported, a module: the server, its page, what comes back.
modules/environment  @three-studio/environment — What surrounds a scene, a module: a sky, the light all around it, a fog.
modules/particles    @three-studio/particles — Particle emitters, a module.
modules/physics      @three-studio/physics — Physics, a module on Rapier: bodies, colliders, joints, characters, and what a script
                     asks of them.
modules/player-controller
                     @three-studio/player-controller — The character a person plays, a module: its walk, its camera, its
                     on-screen sticks.
modules/project-build
                     @three-studio/project-build — A project's game built for the web, a module: its profiles, the dialog, the
                     build, which the command line runs too.
modules/render3d     @three-studio/render3d — What a 3D scene is made of, a module: meshes, imported models, lights, cameras,
                     and the materials they share.
modules/scripting    @three-studio/scripting — A project's own TypeScript, a module: compiled by esbuild, typed, run on an entity.
modules/water        @three-studio/water — Flat reflective water, a module.
                     Each module is a package with an entry per layer, activated by the apps' roots alone.
apps/desktop         Electron main / preload / renderer, packaging.
apps/player          The player an exported game ships with.
apps/cli             @three-studio/cli — The command line: checks a project, builds it, verifies a build. Core and project, in Node.
```

Inside the monorepo the packages are consumed as **TypeScript source**: Vite, electron-vite and
Vitest all alias `@three-studio/*` onto their `src`, mirroring the `paths` in `tsconfig.base.json`.
Nothing here reads a build.

They do have one, and it exists only for npm: `npm run build:packages` writes the bundles and the
declarations of each package into its `dist`, which is what npm ships. It reads them all from the manifests:
what each is imported by, and the order, each after what it needs. There a package finds its siblings the way
whoever installs it does, and `npm run check:packages` goes further, in a project outside the repository.

`test/architecture.test.ts` keeps the order: `core` dependency-free, `host-api` on `core` alone, `project` on
those two, `runtime` on `core` alone, `ui` on no workspace package, the editor on `core`, `host-api`, `runtime`
and `ui`, and no package on an app.

## 🤝 Contributing

It's a POC, so the bar is simple: `npm run typecheck` and `npm test` both green, and a test that
would have caught the bug you fixed. Formats on disk are versioned: until 1.0.0 a format that changes
takes the next version, a file of another version is refused rather than converted, and data of an
unknown type is kept exactly as found.

## 📦 Packages

Three Studio is published under the `@three-studio` npm scope, as ESM with type declarations:

- the kernel — [`core`](packages/core), [`host-api`](packages/host-api), [`project`](packages/project),
  [`runtime`](packages/runtime), [`ui`](packages/ui) and [`editor`](packages/editor);
- the modules, one package each — [`audio`](modules/audio), [`devices`](modules/devices),
  [`environment`](modules/environment), [`particles`](modules/particles), [`physics`](modules/physics),
  [`player-controller`](modules/player-controller), [`project-build`](modules/project-build),
  [`render3d`](modules/render3d), [`scripting`](modules/scripting), [`water`](modules/water) —, which an app takes one by
  one, a line for each layer it builds;
- the [command line](#-command-line), [`cli`](apps/cli).

**One number for all of them, always the same.** They are published together and pinned to each other: install
them at one version, and move them together. Until 1.0.0, `0.7.0` may change anything, the formats on disk
first, and `0.7.1` breaks nothing of `0.7.0`.

What an app holds a single copy of — `three`, `react` — is a peer dependency. Each package's README says what
it expects.

## 📄 License

[MIT](LICENSE).

---

<div align="center">
<sub>Built with Three.js · Rapier · React · Electron · Vite · Tweakpane · dockview · Zustand</sub>
</div>

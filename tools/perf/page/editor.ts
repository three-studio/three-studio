/*
 * Page functions for the editor's window: run there by `runInPage`, so each is
 * whole in itself — see `launch/cdp.ts`. They reach the editor through the
 * handles `devtools.ts` declares on `window`.
 */

import type { AssetId, ComponentOfType, EntityId, SceneId } from '@three-studio/core';

/** Which of the editor's handles the window has, and whether it believes it has the focus: 1 or 0 each. */
export function editorHandles(): Record<string, number> {
  return {
    smoke: window.__studioServices?.host.smoke ? 1 : 0,
    registries: window.__studioRegistries === undefined ? 0 : 1,
    viewport: window.__studioServices?.viewport.current() ? 1 : 0,
    dock: window.__studioServices?.layout.dock() ? 1 : 0,
    focused: document.hasFocus() ? 1 : 0,
  };
}

/** Lets the window go: the smoke harness's setup resolves, and the app exits. */
export function finishRun(): void {
  window.__perfDone = true;
}

/** Resolves once the viewport exists and its scene has loaded: how long that took since navigation, in ms. */
export function sceneLoaded(): Promise<Record<string, number>> {
  return new Promise((resolve, reject) => {
    const started = performance.now();
    const check = (): void => {
      const viewport = window.__studioServices?.viewport.current();
      if (viewport) {
        void viewport.binder.whenLoaded().then(() => resolve({ loadedAt: performance.now() }), reject);
      } else if (performance.now() - started > 120_000) {
        reject(new Error('the viewport never appeared'));
      } else {
        setTimeout(check, 50);
      }
    };
    check();
  });
}

/**
 * Puts the editor camera where the scene's main camera is, with its field of
 * view, so the edit view draws Play's shot. The editor camera starts close to
 * the origin, inside a field of props with the whole field behind it, and edit
 * and Play would then be two different amounts of work. Nothing moves it back:
 * the fly controls touch the camera only while the right button is held.
 */
export function poseEditorCamera(pose: {
  position: readonly [number, number, number];
  rotation: readonly [number, number, number];
  fov: number;
}): Record<string, number> {
  const viewport = window.__studioServices?.viewport.current();
  if (!viewport) throw new Error('no viewport');
  viewport.camera.position.set(...pose.position);
  viewport.camera.rotation.set(...pose.rotation);
  viewport.camera.fov = pose.fov;
  viewport.camera.updateProjectionMatrix();
  return { fov: viewport.camera.fov };
}

/**
 * Resolves once the frame draws a steady scene: draw calls above zero and the
 * same for `frames` frames running. A reading taken while the binder still
 * builds batches measures the building.
 */
export function settleDraws(frames: number): Promise<Record<string, number>> {
  return new Promise((resolve, reject) => {
    const viewport = window.__studioServices?.viewport.current();
    if (!viewport) {
      reject(new Error('no viewport'));
      return;
    }
    const started = performance.now();
    let last = -1;
    let steady = 0;
    const tick = (): void => {
      const calls = viewport.renderer.info.render.drawCalls;
      steady = calls > 0 && calls === last ? steady + 1 : 0;
      last = calls;
      if (steady >= frames) resolve({ drawCalls: calls, settledMs: performance.now() - started });
      else if (performance.now() - started > 60_000) reject(new Error(`draw calls never settled (last ${calls})`));
      else requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
}

/**
 * The frames the view shown draws in `ms`, uncapped, on two clocks: `pageMs`,
 * from when the page began the first to when it began the last, and `gpuMs`,
 * from when the GPU was done with what came before the one to when it was done
 * with what came before the other. `drawn` counts those drawn while this waited
 * for the GPU too: what the page's own counters span.
 */
export async function framesOnBothClocks(ms: number): Promise<Record<string, number>> {
  const backend = window.__studioServices?.viewport.current()?.renderer.backend;
  const device = backend !== undefined && 'device' in backend ? backend.device : undefined;
  if (!(device instanceof GPUDevice)) throw new Error('the view does not draw with WebGPU');
  let drawn = 0;
  let counting = true;
  const count = (): void => {
    drawn += 1;
    if (counting) requestAnimationFrame(count);
  };
  requestAnimationFrame(count);
  const nextFrame = async (): Promise<{ frame: number; pageAt: number; gpuAt: number }> => {
    await new Promise<void>((begun) => requestAnimationFrame(() => begun()));
    const reached = { frame: drawn, pageAt: performance.now() };
    await device.queue.onSubmittedWorkDone();
    return { ...reached, gpuAt: performance.now() };
  };
  const from = nextFrame();
  await new Promise((over) => setTimeout(over, ms));
  const [first, last] = await Promise.all([from, nextFrame()]);
  counting = false;
  return {
    frames: last.frame - first.frame,
    pageMs: last.pageAt - first.pageAt,
    gpuMs: last.gpuAt - first.gpuAt,
    drawn,
  };
}

/**
 * What the renderer drew in its last frame, and what it holds. three resets the
 * per-frame counters once per animation frame, not per render, so between two
 * frames they hold a whole frame: every view and pass it drew.
 */
export function rendererCounts(): Record<string, number> {
  const viewport = window.__studioServices?.viewport.current();
  if (!viewport) throw new Error('no viewport');
  const { render, memory } = viewport.renderer.info;
  return {
    drawCalls: render.drawCalls,
    triangles: render.triangles,
    textures: memory.textures,
    geometries: memory.geometries,
    programs: memory.programs,
    renderTargets: memory.renderTargets,
    gpuBytes: memory.total,
  };
}

/** The window and both views' canvases, in device pixels. */
export function windowShape(): Record<string, number> {
  const size = (view: string): { width: number; height: number } => {
    const canvas = document.querySelector(`canvas[data-view="${view}"]`);
    return canvas instanceof HTMLCanvasElement ? { width: canvas.width, height: canvas.height } : { width: 0, height: 0 };
  };
  const edit = size('edit');
  const game = size('game');
  return {
    innerWidth,
    innerHeight,
    devicePixelRatio,
    editWidth: edit.width,
    editHeight: edit.height,
    gameWidth: game.width,
    gameHeight: game.height,
  };
}

/**
 * Presses Play the way the toolbar does, and resolves once the game is on
 * screen: how long that took, and when the press was, in ms since navigation.
 */
export function pressPlay(): Promise<Record<string, number>> {
  return new Promise((resolve, reject) => {
    const services = window.__studioServices;
    if (!services) {
      reject(new Error('no services'));
      return;
    }
    const { play, viewport } = services;
    const pressed = performance.now();
    play.play();
    const check = (): void => {
      if (play.store.getState().gameShown) resolve({ gameShownMs: performance.now() - pressed, pressedAt: pressed });
      else if (viewport.store.getState().rendererError !== null) reject(new Error('the renderer failed during Play'));
      else if (performance.now() - pressed > 120_000) reject(new Error('the game never showed'));
      else requestAnimationFrame(check);
    };
    requestAnimationFrame(check);
  });
}

/** Presses Stop, and resolves once the editor is stopped. */
export function pressStop(): Promise<Record<string, number>> {
  return new Promise((resolve) => {
    const play = window.__studioServices?.play;
    if (!play) throw new Error('no services');
    const pressed = performance.now();
    play.stop();
    const check = (): void => {
      const { playState, gameShown } = play.store.getState();
      if (playState === 'stopped' && !gameShown) {
        resolve({ stoppedMs: performance.now() - pressed });
      } else {
        requestAnimationFrame(check);
      }
    };
    requestAnimationFrame(check);
  });
}

/**
 * A view's canvas as a PNG data URL, read inside a frame callback while the
 * frame's image is still there. For launches where the compositor never
 * captures — uncapped ones.
 */
export function canvasImage(view: string): Promise<string> {
  return new Promise((resolve) => {
    requestAnimationFrame(() => {
      const canvas = document.querySelector(`canvas[data-view="${view}"]`);
      resolve(canvas instanceof HTMLCanvasElement ? canvas.toDataURL('image/png') : '');
    });
  });
}

/**
 * Resolves at the first frame drawn with the entity's model in it: when, in ms
 * since navigation. `late` is 1 when the model was already there when this was
 * asked — the start was missed, and the reading is refused.
 *
 * The model's meshes, not `binder.whenLoaded()`: that answers "no model is
 * loading", which is as true before the model's load has begun as after it.
 */
export function firstFrameWithModel(entityId: EntityId): Promise<Record<string, number>> {
  return new Promise((resolve, reject) => {
    const hasMesh = (): boolean => {
      let found = false;
      window.__studioServices?.viewport.current()?.binder.getObject(entityId)?.traverse((child) => {
        if ('isMesh' in child && child.isMesh === true) found = true;
      });
      return found;
    };
    const late = hasMesh() ? 1 : 0;
    const asked = performance.now();
    const check = (): void => {
      if (hasMesh()) requestAnimationFrame(() => resolve({ firstFrameAt: performance.now(), late }));
      else if (performance.now() - asked > 600_000) reject(new Error('the model never arrived'));
      else requestAnimationFrame(check);
    };
    check();
  });
}

/**
 * Selects an entity and deletes it with the editor's own key: `Delete`, on the
 * window, where the shortcuts listen. Resolves once the document no longer
 * holds it.
 */
export function deleteEntity(entityId: EntityId): Promise<Record<string, number>> {
  return new Promise((resolve, reject) => {
    const documents = window.__studioServices?.documents;
    if (!documents) {
      reject(new Error('no services'));
      return;
    }
    documents.select([entityId]);
    const pressed = performance.now();
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', code: 'Delete', bubbles: true }));
    const check = (): void => {
      if (!documents.content().entities.has(entityId)) {
        resolve({ deletedMs: performance.now() - pressed });
      } else if (performance.now() - pressed > 10_000) {
        reject(new Error('Delete did not delete the entity'));
      } else {
        requestAnimationFrame(check);
      }
    };
    requestAnimationFrame(check);
  });
}

/**
 * Undoes the last edit with the editor's own key — Cmd+Z on the window, where
 * the shortcuts listen — and resolves at the first frame drawn with the
 * entity's model in it again: how long since the press, in ms.
 *
 * The model's meshes, not `binder.whenLoaded()`, for `firstFrameWithModel`'s
 * reason: nothing loading is as true before the reload has begun as after it.
 */
export function undoUntilModel(entityId: EntityId): Promise<Record<string, number>> {
  return new Promise((resolve, reject) => {
    const hasMesh = (): boolean => {
      let found = false;
      window.__studioServices?.viewport.current()?.binder.getObject(entityId)?.traverse((child) => {
        if ('isMesh' in child && child.isMesh === true) found = true;
      });
      return found;
    };
    const pressed = performance.now();
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', code: 'KeyZ', metaKey: true, bubbles: true }));
    const check = (): void => {
      if (hasMesh()) requestAnimationFrame(() => resolve({ restoredMs: performance.now() - pressed }));
      else if (performance.now() - pressed > 600_000) reject(new Error('the model never came back'));
      else requestAnimationFrame(check);
    };
    check();
  });
}

/**
 * Applies the project's one model at its scale times `factor`, as the asset
 * Inspector's Apply does, and resolves at the first frame drawn with the
 * entity's model at that scale: how long since the apply was asked, in ms — the
 * sidecar written, the copy made, the model parsed again and mounted.
 *
 * The sidecar is the project's, and the project is kept between launches: a
 * scale left doubled doubled again at the next launch, so each one framed fewer
 * of the model's meshes and its first frame, its geometries and its GPU memory
 * drifted down launch after launch. The scenario applies the inverse factor
 * once it has measured, which leaves the project as it found it.
 */
export function reloadModelScaled({ entityId, factor }: { entityId: EntityId; factor: number }): Promise<Record<string, number>> {
  return new Promise((resolve, reject) => {
    const services = window.__studioServices;
    const [model] = services?.assets.byKind('model') ?? [];
    if (services === undefined || model === undefined || model.settings.kind !== 'model') {
      reject(new Error('no model to apply settings to'));
      return;
    }
    const scale = model.settings.scale * factor;
    const atScale = (): boolean => {
      let found = false;
      services.viewport.current()?.binder.getObject(entityId)?.traverse((child) => {
        if (child.scale.x === scale && child.children.length > 0) found = true;
      });
      return found;
    };
    const asked = performance.now();
    services.assets.setSettings(model.id, { ...model.settings, scale }).catch(reject);
    const check = (): void => {
      if (atScale()) requestAnimationFrame(() => resolve({ reloadedMs: performance.now() - asked }));
      else if (performance.now() - asked > 600_000) reject(new Error('the model never came back at its new scale'));
      else requestAnimationFrame(check);
    };
    check();
  });
}

/**
 * Resolves at the first frame drawn with every one of these entities bound:
 * when, in ms since navigation and in epoch ms (`firstFrameEpochMs`, the terms
 * `requestSceneSwitch` answers in). `late` is 1 when
 * they all were already bound when this was asked — the start was missed.
 */
export function firstFrameWithEntities(ids: readonly EntityId[]): Promise<Record<string, number>> {
  return new Promise((resolve, reject) => {
    const allBound = (): boolean => {
      const binder = window.__studioServices?.viewport.current()?.binder;
      return binder !== undefined && ids.every((id) => binder.getObject(id) !== undefined);
    };
    const late = allBound() ? 1 : 0;
    const asked = performance.now();
    const check = (): void => {
      if (allBound()) {
        requestAnimationFrame(() => {
          const now = performance.now();
          resolve({ firstFrameAt: now, firstFrameEpochMs: performance.timeOrigin + now, late });
        });
      } else if (performance.now() - asked > 300_000) reject(new Error('the entities were never all bound'));
      else requestAnimationFrame(check);
    };
    check();
  });
}

/**
 * Asks the editor for another scene, as Open Scene does, and answers at once
 * when it asked, in epoch ms — `firstFrameWithEntities` answers the frame in
 * the same terms. Not awaited: the driver is already waiting on that frame,
 * asked before this, so the switch cannot be drawn before anyone looks.
 */
export function requestSceneSwitch(sceneId: SceneId): Record<string, number> {
  const project = window.__studioServices?.project;
  if (!project) throw new Error('no services');
  const requestedAt = performance.timeOrigin + performance.now();
  void project.openScene(sceneId);
  return { requestedAt };
}

/**
 * One edit, then the editor's own Save — Cmd+S on the window, where the
 * shortcuts listen — and how long until the document reads as saved, in ms.
 */
export function editAndSave(entityId: EntityId): Promise<Record<string, number>> {
  return new Promise((resolve, reject) => {
    const documents = window.__studioServices?.documents;
    if (!documents) {
      reject(new Error('no services'));
      return;
    }
    documents.mutate('Nudge', (draft) => {
      const entity = draft.entities.get(entityId);
      if (entity) entity.transform.position[1] += 0.01;
    });
    const pressed = performance.now();
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 's', code: 'KeyS', metaKey: true, bubbles: true }));
    const check = (): void => {
      const { scene } = documents.store.getState();
      if (scene.savedRevision === scene.revision) resolve({ saveMs: performance.now() - pressed });
      else if (performance.now() - pressed > 60_000) reject(new Error('the scene was never saved'));
      else setTimeout(check, 1);
    };
    check();
  });
}

/**
 * Duplicates what `ids` names with Cmd+D, then undoes it with Cmd+Z, each to
 * the first frame after the binder holds the result: how long each took, in
 * ms. The editor has no paste; Duplicate is the gesture that adds a thousand
 * entities in one undo entry.
 */
export function duplicateAndUndo(ids: readonly EntityId[]): Promise<Record<string, number>> {
  return new Promise((resolve, reject) => {
    const documents = window.__studioServices?.documents;
    const binder = window.__studioServices?.viewport.current()?.binder;
    if (!documents || !binder) {
      reject(new Error('no services or no viewport'));
      return;
    }
    const before = new Set(documents.content().entities.keys());
    const key = (letter: string): KeyboardEvent =>
      new KeyboardEvent('keydown', { key: letter, code: `Key${letter.toUpperCase()}`, metaKey: true, bubbles: true });
    const until = (done: () => boolean, then: () => void, what: string, started: number): void => {
      const check = (): void => {
        if (done()) requestAnimationFrame(then);
        else if (performance.now() - started > 120_000) reject(new Error(`${what} never finished`));
        else requestAnimationFrame(check);
      };
      check();
    };
    documents.select(ids);
    const duplicated = performance.now();
    window.dispatchEvent(key('d'));
    const added = (): EntityId[] => [...documents.content().entities.keys()].filter((id) => !before.has(id));
    let made: EntityId[] = [];
    until(
      () => {
        made = added();
        return made.length > 0 && made.every((id) => binder.getObject(id) !== undefined);
      },
      () => {
        const duplicateMs = performance.now() - duplicated;
        const undone = performance.now();
        window.dispatchEvent(key('z'));
        until(
          () => added().length === 0 && made.every((id) => binder.getObject(id) === undefined),
          () => resolve({ duplicateMs, undoMs: performance.now() - undone, added: made.length }),
          'the undo',
          undone,
        );
      },
      'the duplicate',
      duplicated,
    );
  });
}

/**
 * The time between frames while one entity is moved every frame through the
 * document, under one coalescing key — the write the gizmo makes per frame of
 * a drag. `frames` of them, after `warmup` thrown away.
 */
export function dragDeltas(args: { entityId: EntityId; warmup: number; frames: number }): Promise<number[]> {
  return new Promise((resolve, reject) => {
    const documents = window.__studioServices?.documents;
    if (!documents) {
      reject(new Error('no services'));
      return;
    }
    const deltas: number[] = [];
    let last = -1;
    let seen = 0;
    const tick = (): void => {
      const now = performance.now();
      if (last >= 0 && seen > args.warmup) deltas.push(now - last);
      last = now;
      seen += 1;
      documents.mutate(
        'Move',
        (draft) => {
          const entity = draft.entities.get(args.entityId);
          if (entity) entity.transform.position[0] += 0.01;
        },
        { coalesceKey: 'perf-drag' },
      );
      if (deltas.length < args.frames) requestAnimationFrame(tick);
      else resolve(deltas);
    };
    requestAnimationFrame(tick);
  });
}

/**
 * The time between frames while a value inside one entity's mesh — its
 * material's roughness — is written every frame through the document, under
 * one coalescing key, as the Inspector's slider writes it while dragged. A
 * component edit, where a move is a transform's: it moves the component
 * revision the Hierarchy follows, which is when its rows' marks are asked
 * again. `frames` of them, after `warmup` thrown away.
 */
export function componentDeltas(args: { entityId: EntityId; warmup: number; frames: number }): Promise<number[]> {
  return new Promise((resolve, reject) => {
    const documents = window.__studioServices?.documents;
    if (!documents) {
      reject(new Error('no services'));
      return;
    }
    const deltas: number[] = [];
    let last = -1;
    let seen = 0;
    let written = false;
    const tick = (): void => {
      const now = performance.now();
      if (last >= 0 && seen > args.warmup) deltas.push(now - last);
      last = now;
      seen += 1;
      written = false;
      documents.mutate(
        'Roughness',
        (draft) => {
          for (const table of draft.components.values()) {
            for (const component of table.get(args.entityId)?.values() ?? []) {
              if (component.type !== 'mesh') continue;
              // Two values in turn, so that every frame's write changes it.
              component.material.roughness = seen % 2 === 0 ? 0.4 : 0.6;
              written = true;
            }
          }
        },
        { coalesceKey: 'perf-component' },
      );
      if (!written) reject(new Error('the entity has no mesh to write'));
      else if (deltas.length < args.frames) requestAnimationFrame(tick);
      else resolve(deltas);
    };
    requestAnimationFrame(tick);
  });
}

/**
 * The time between frames while the Hierarchy scrolls `rows` rows a frame: the
 * list is the element whose content is `rowCount` rows tall.
 */
export function scrollDeltas(args: {
  rowCount: number;
  rowHeight: number;
  rows: number;
  warmup: number;
  frames: number;
}): Promise<number[]> {
  return new Promise((resolve, reject) => {
    const list = [...document.querySelectorAll('div')].find(
      (element) => element.scrollHeight >= args.rowCount * args.rowHeight && getComputedStyle(element).overflowY === 'auto',
    );
    if (!list) {
      reject(new Error(`no element scrolls ${args.rowCount} rows tall`));
      return;
    }
    list.scrollTop = 0;
    const deltas: number[] = [];
    let last = -1;
    let seen = 0;
    const tick = (): void => {
      const now = performance.now();
      if (last >= 0 && seen > args.warmup) deltas.push(now - last);
      last = now;
      seen += 1;
      list.scrollTop += args.rows * args.rowHeight;
      if (deltas.length < args.frames) requestAnimationFrame(tick);
      else resolve(deltas);
    };
    requestAnimationFrame(tick);
  });
}

/** Where the Hierarchy's list stands: its first row on screen, and how many rows it holds. */
export function hierarchyScroll(args: { rowCount: number; rowHeight: number }): Record<string, number> {
  const list = [...document.querySelectorAll('div')].find(
    (element) => element.scrollHeight >= args.rowCount * args.rowHeight && getComputedStyle(element).overflowY === 'auto',
  );
  if (!list) throw new Error(`no element scrolls ${args.rowCount} rows tall`);
  return { firstRow: Math.floor(list.scrollTop / args.rowHeight), rows: Math.round(list.scrollHeight / args.rowHeight) };
}

/** Resolves once the window's assets hold `count`: the project's scan has arrived. */
export function assetsLoaded(count: number): Promise<Record<string, number>> {
  return new Promise((resolve, reject) => {
    const started = performance.now();
    const check = (): void => {
      const assets = window.__studioServices?.assets.store.getState().manifest.assets.length ?? 0;
      if (assets >= count) resolve({ assets, loadedAt: performance.now() });
      else if (performance.now() - started > 120_000) reject(new Error(`the window holds ${assets} assets, not ${count}`));
      else setTimeout(check, 50);
    };
    check();
  });
}

/** One `studio.assets.list()` — every asset, and every document's text, over IPC — timed in ms. */
export async function listAssets(): Promise<Record<string, number>> {
  const host = window.__studioServices?.host;
  if (!host) throw new Error('no services');
  const started = performance.now();
  await host.assets.list();
  return { ms: performance.now() - started };
}

/**
 * One assets action, as the editor's own code calls it, timed in ms: the IPC,
 * the main process's work, and the window applying the delta it led to. Refused
 * when the service says it failed, since a failed move times nothing.
 * `askedAt` is when it was asked, in epoch ms: what another window's hearing of
 * it is counted from.
 */
export async function assetAction(
  action:
    | { kind: 'move'; path: string; folder: string }
    | { kind: 'renameFolder'; folder: string; name: string }
    | { kind: 'remove'; path: string }
    | { kind: 'createMaterial'; name: string; id: AssetId; material: ComponentOfType<'mesh'>['material'] },
): Promise<Record<string, number>> {
  const assets = window.__studioServices?.assets;
  if (!assets) throw new Error('no services');
  const started = performance.now();
  if (action.kind === 'move') await assets.move(action.path, action.folder);
  else if (action.kind === 'renameFolder') await assets.renameFolder(action.folder, action.name);
  else if (action.kind === 'remove') await assets.remove(action.path);
  else {
    const kind = window.__studioRegistries?.assetKinds.get('material');
    if (!kind) throw new Error('no material kind');
    await assets.createDocument(kind, action.name, action.material, action.id);
  }
  const ms = performance.now() - started;
  const error = assets.store.getState().error;
  if (error !== null) throw new Error(`${action.kind} failed: ${error}`);
  return { ms, askedAt: performance.timeOrigin + started };
}

/**
 * Opens a scene of the project, by name, in a window of its own, as Open Scene
 * ▸ In New Window does.
 */
export async function openSceneBeside(name: string): Promise<void> {
  const services = window.__studioServices;
  const scene = services?.project.store.getState().scenes.find((candidate) => candidate.name === name);
  if (!services || !scene) throw new Error(`no scene is named ${name}`);
  await services.host.project.openSceneWindow(scene.id);
}

/**
 * Starts watching what the window holds at an asset's path, and answers at
 * once: the change comes from elsewhere — another window, the disk — and the
 * driver asks for it only once this has answered, so that it cannot come first.
 */
export function watchAsset(path: string): void {
  const assets = window.__studioServices?.assets;
  if (!assets) throw new Error('no services');
  const held = (): string | null => assets.store.getState().manifest.assets.find((asset) => asset.path === path)?.hash ?? null;
  const before = held();
  window.__perfArrival = new Promise((resolve, reject) => {
    const late = setTimeout(() => {
      stop();
      reject(new Error(`the window never came to hold another ${path}`));
    }, 30_000);
    const stop = assets.store.subscribe(() => {
      const now = held();
      if (now === null || now === before) return;
      clearTimeout(late);
      stop();
      resolve(performance.timeOrigin + performance.now());
    });
  });
}

/** When the window came to hold what `watchAsset` waits for, in epoch ms: a clock two windows share. */
export async function assetArrived(): Promise<Record<string, number>> {
  if (window.__perfArrival === undefined) throw new Error('nothing is watched');
  return { at: await window.__perfArrival };
}

/**
 * One file imported as the Import dialog imports it — staged, then confirmed
 * with the settings it opens with — timed in ms until the window lists it, its
 * scaled copy made.
 *
 * Meanwhile a call the main process answers from memory is asked every 10 ms,
 * and `stallMs` is its longest answer: how long the main's thread was held,
 * every window's calls waiting with it.
 */
export async function importTexture(
  file: string,
): Promise<{ ms: number; stallMs: number; id: string; path: string; importedPath: string | null }> {
  const services = window.__studioServices;
  if (!services) throw new Error('no services');
  const dialog = services.import;
  let importing = true;
  let stallMs = 0;
  const watch = async (): Promise<void> => {
    while (importing) {
      const asked = performance.now();
      await services.host.settings.application();
      stallMs = Math.max(stallMs, performance.now() - asked);
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  };
  const staged = new Promise<void>((resolve) => {
    const stop = dialog.store.subscribe((state) => {
      if (state.sessionId === null) return;
      stop();
      resolve();
    });
  });

  const watching = watch();
  try {
    const started = performance.now();
    const result = dialog.open([file]);
    // Whichever comes first: files the main process refuses to stage answer
    // with no dialog to confirm.
    if ((await Promise.race([staged, result])) === null) throw new Error(`${file} was not staged`);
    await dialog.confirm();
    const ms = performance.now() - started;
    // An import that fails keeps its dialog open, and its answer waiting.
    const { error } = dialog.store.getState();
    if (error !== null) throw new Error(`importing ${file} failed: ${error}`);
    const entry = (await result)?.[0];
    if (entry === undefined) throw new Error(`${file} was not imported`);
    return { ms, stallMs, id: entry.id, path: entry.path, importedPath: entry.importedPath };
  } finally {
    importing = false;
    await watching;
  }
}

/** Resolves once the running game has published its scene API from `name`: its Director has started. */
export function sceneApiFrom(name: string): Promise<Record<string, number>> {
  return new Promise((resolve, reject) => {
    const started = performance.now();
    const check = (): void => {
      if (window.__perfScenes?.current === name) resolve({ readyMs: performance.now() - started });
      else if (performance.now() - started > 120_000) reject(new Error(`scene ${name} never published its API`));
      else setTimeout(check, 20);
    };
    check();
  });
}

/**
 * Goes to each scene in turn through the game's own scene API — what a
 * script calls — each to the first frame after the viewport runs it: the
 * times, in ms. The API reaches the host, so the first one published serves
 * every switch. Refused if the loading scene ever runs in between: these
 * switches are timed with none.
 */
export function switchScenes(args: {
  order: readonly { name: string; id: string }[];
  loadingId: string;
}): Promise<number[]> {
  return new Promise((resolve, reject) => {
    const play = window.__studioServices?.play;
    const api = window.__perfScenes;
    if (!play || !api) {
      reject(new Error('no services, or no scene API published'));
      return;
    }
    const times: number[] = [];
    const next = (index: number): void => {
      const target = args.order[index];
      if (target === undefined) {
        resolve(times);
        return;
      }
      const started = performance.now();
      const shown = (): void => {
        const running = play.store.getState().runningScene;
        if (running === args.loadingId) reject(new Error('the loading scene ran between two switches'));
        else if (running === target.id) {
          requestAnimationFrame(() => {
            times.push(performance.now() - started);
            next(index + 1);
          });
        } else if (performance.now() - started > 60_000) reject(new Error(`scene ${target.name} never ran`));
        else requestAnimationFrame(shown);
      };
      api.go(target.name).then(shown, reject);
    };
    next(0);
  });
}

/**
 * Goes to `target` with the project's loading scene up meanwhile, to the
 * target's first frame: how long, the longest frame on the way, how many
 * frames were drawn, the shader programs its first frame created, and 1 when
 * the loading scene did run in between.
 *
 * The programs say what a compile ahead left to the start frame. Measured on
 * scenario 6's Heavy: its environment's PMREM, generated as it is first drawn;
 * the shadow pass's; and its materials again, keyed by an environment that was
 * the loading scene's when they were compiled.
 *
 * The target's first frame counts: the frame after the store names the target
 * is the one that draws it, and it is the longest of all — its pipelines and
 * its images uploaded. Left out, the measure ended a frame early, and only
 * where a host told the store before drawing did that frame fall inside it.
 */
export function goThroughLoading(args: { target: { name: string; id: string }; loadingId: string }): Promise<Record<string, number>> {
  return new Promise((resolve, reject) => {
    const play = window.__studioServices?.play;
    const api = window.__perfScenes;
    if (!play || !api) {
      reject(new Error('no services, or no scene API published'));
      return;
    }
    const started = performance.now();
    let last = started;
    let longest = 0;
    let frames = 0;
    let sawLoading = 0;
    const programs = (): number => window.__studioServices?.viewport.current()?.renderer.info.memory.programs ?? Number.NaN;
    // Read at every frame before the store names the target, not at the frame
    // it does: the store hears of the switch after the frame that first draws
    // the target, so a reading there already holds that frame's programs.
    let programsBefore = programs();
    const tick = (): void => {
      const now = performance.now();
      longest = Math.max(longest, now - last);
      last = now;
      frames += 1;
      const running = play.store.getState().runningScene;
      if (running === args.loadingId) sawLoading = 1;
      if (running === args.target.id) {
        requestAnimationFrame(() => {
          const end = performance.now();
          resolve({
            ms: end - started,
            longestFrameMs: Math.max(longest, end - last),
            frames: frames + 1,
            startPrograms: programs() - programsBefore,
            sawLoading,
          });
        });
      } else if (now - started > 120_000) reject(new Error(`scene ${args.target.name} never ran`));
      else {
        programsBefore = programs();
        requestAnimationFrame(tick);
      }
    };
    api.go(args.target.name).catch(reject);
    requestAnimationFrame(tick);
  });
}

/** Makes a scene the project's loading scene, or none, as the Project Settings dialog does. */
export async function setLoadingScene(id: SceneId | null): Promise<Record<string, number>> {
  const services = window.__studioServices;
  if (!services) throw new Error('no services');
  await services.project.setSettings({ 'scenes.loading': id });
  return { set: id === null ? 0 : 1 };
}

/** Lists the project's persistent scenes, as the Project page's Save does. */
export async function setPersistentScenes(ids: readonly SceneId[]): Promise<Record<string, number>> {
  const services = window.__studioServices;
  if (!services) throw new Error('no services');
  await services.project.setSettings({ 'scenes.persistent': ids });
  return { set: ids.length };
}

/** What the `Keeper` of the persistent scene published: its starts, its frames and when it started. */
export function keeperNow(): Record<string, number> {
  const keeper = window.__perfKeeper;
  if (!keeper) throw new Error('no Keeper published');
  return { starts: keeper.starts, frames: keeper.frames, startedAt: keeper.startedAt };
}

/**
 * Places `count` of a prefab in the running world, one per slot of a grid in
 * the air, `columns` a row and `spacing` apart at `height`, then runs the
 * world's pass, all in one task: how long, in ms. Scripts cannot spawn yet, so
 * the page drives the world. What was placed is kept slot by slot in
 * `__perfCrates`, for the next call.
 */
export function spawnCrates(field: {
  prefab: AssetId;
  count: number;
  columns: number;
  spacing: number;
  height: number;
}): Record<string, number> {
  const world = window.__studioServices?.viewport.current()?.playWorld;
  if (!world) throw new Error('no running world');
  const rows = Math.ceil(field.count / field.columns);
  const crates: EntityId[] = [];
  const started = performance.now();
  for (let slot = 0; slot < field.count; slot += 1) {
    const crate = world.instantiate(field.prefab, {
      transform: {
        position: [
          ((slot % field.columns) - (field.columns - 1) / 2) * field.spacing,
          field.height,
          (Math.floor(slot / field.columns) - (rows - 1) / 2) * field.spacing,
        ],
        rotation: [0, 0, 0],
        scale: [1, 1, 1],
      },
    });
    if (crate === null) throw new Error(`the running world has no prefab ${field.prefab}`);
    crates.push(crate);
  }
  world.reconcile();
  const ms = performance.now() - started;
  window.__perfCrates = crates;
  return { ms, crates: crates.length };
}

/** Destroys what `spawnCrates` placed, then runs the world's pass, in one task: how long, in ms. */
export function destroyCrates(): Record<string, number> {
  const world = window.__studioServices?.viewport.current()?.playWorld;
  const crates = window.__perfCrates;
  if (!world || !crates) throw new Error('no running world, or no crates placed');
  const started = performance.now();
  for (const crate of crates) world.destroy(crate);
  world.reconcile();
  const ms = performance.now() - started;
  window.__perfCrates = [];
  return { ms, crates: crates.length };
}

/**
 * Raises or lowers the flag the `dynamics` recipe's `Spawner` script churns
 * under: the page's churn, done by a script through the façade.
 */
export function setScriptChurn(on: boolean): Record<string, number> {
  window.__perfChurn = on;
  return { on: on ? 1 : 0 };
}

/**
 * The time between frames for `ms`, in ms, while the `Spawner` churns, then
 * its flag lowered: the script does the work, the page only watches.
 */
export function churnByScript(ms: number): Promise<number[]> {
  return new Promise((resolve) => {
    const deltas: number[] = [];
    let started = -1;
    let last = -1;
    const tick = (): void => {
      const now = performance.now();
      if (last >= 0) deltas.push(now - last);
      else started = now;
      last = now;
      if (now - started < ms) {
        requestAnimationFrame(tick);
        return;
      }
      window.__perfChurn = false;
      resolve(deltas);
    };
    requestAnimationFrame(tick);
  });
}

/**
 * A churn of `ms`: at each frame the `perFrame` oldest crates are destroyed
 * and as many placed in their slots, so that as many stay alive as
 * `spawnCrates` placed. Each slot's crate is the oldest when its turn comes
 * round, and the one it replaces has fallen from it meanwhile. The time
 * between frames, in ms.
 */
export function churnCrates(args: {
  prefab: AssetId;
  count: number;
  columns: number;
  spacing: number;
  height: number;
  perFrame: number;
  ms: number;
}): Promise<number[]> {
  return new Promise((resolve, reject) => {
    const world = window.__studioServices?.viewport.current()?.playWorld;
    const crates = window.__perfCrates;
    if (!world || !crates || crates.length !== args.count) {
      reject(new Error(`no running world, or not ${args.count} crates placed`));
      return;
    }
    const rows = Math.ceil(args.count / args.columns);
    const deltas: number[] = [];
    let next = 0;
    let started = -1;
    let last = -1;
    const tick = (): void => {
      const now = performance.now();
      if (last >= 0) deltas.push(now - last);
      else started = now;
      last = now;
      for (let k = 0; k < args.perFrame; k += 1) {
        const slot = next % args.count;
        next += 1;
        const oldest = crates[slot];
        if (oldest !== undefined) world.destroy(oldest);
        const crate = world.instantiate(args.prefab, {
          transform: {
            position: [
              ((slot % args.columns) - (args.columns - 1) / 2) * args.spacing,
              args.height,
              (Math.floor(slot / args.columns) - (rows - 1) / 2) * args.spacing,
            ],
            rotation: [0, 0, 0],
            scale: [1, 1, 1],
          },
        });
        if (crate === null) {
          reject(new Error(`the running world has no prefab ${args.prefab}`));
          return;
        }
        crates[slot] = crate;
      }
      if (now - started < args.ms) requestAnimationFrame(tick);
      else resolve(deltas);
    };
    requestAnimationFrame(tick);
  });
}

/**
 * Destroys every entity of the running world but these, then runs the world's
 * pass, in one task: how long, in ms.
 */
export function destroyAllBut(kept: readonly EntityId[]): Record<string, number> {
  const world = window.__studioServices?.viewport.current()?.playWorld;
  if (!world) throw new Error('no running world');
  const stays = new Set(kept);
  const units = [...world.document.entities.keys()].filter((id) => !stays.has(id));
  const started = performance.now();
  for (const unit of units) world.destroy(unit);
  world.reconcile();
  return { ms: performance.now() - started, units: units.length };
}

import { combineDisposables, type Disposable } from '@three-studio/core';
import type { EditorRegistries } from '@three-studio/editor';
import { overlay as colliderOverlay } from './collider/overlay';
import { pane as colliderPane } from './collider/pane';
import { newMaterial, toggleDebug } from './commands';
import { overlay as jointOverlay } from './joint/overlay';
import { physicsDebugOverlay } from './PhysicsDebug';
import { overlay as rigidbodyOverlay } from './rigidbody/overlay';
import { category } from './settings';
import { toolbarItems } from './toolbar';
import { view } from './view';

/*
 * Physics, the editor part: a collider's pane and the outlines of what is
 * selected, the solver's view over the game, the project's layers, and a
 * physics material in the Project panel. No Add menu: a body, a collider and a
 * joint are only ever attached to an entity.
 */

/** Registers what the editor shows of physics. Disposing takes it out again. */
export function activate(registries: EditorRegistries): Disposable {
  return combineDisposables([
    registries.panes.register(colliderPane),
    registries.overlays.register(rigidbodyOverlay),
    registries.overlays.register(colliderOverlay),
    registries.overlays.register(jointOverlay),
    registries.worldOverlays.register(physicsDebugOverlay),
    registries.commands.register(toggleDebug),
    registries.commands.register(newMaterial),
    ...toolbarItems.map((item) => registries.toolbar.register(item)),
    registries.settingsCategories.register(category),
    registries.assetKindViews.register(view),
  ]);
}

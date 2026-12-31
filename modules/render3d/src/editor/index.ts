import { combineDisposables, type Disposable } from '@three-studio/core';
import type { EditorRegistries } from '@three-studio/editor';
import { menu as cameraMenu } from './camera/menu';
import { overlay as cameraOverlay } from './camera/overlay';
import { unpackModel, unpackModelSection } from './commands';
import { defaultLights } from './drawing';
import { icons } from './icons';
import { menu as lightMenu } from './light/menu';
import { overlay as lightOverlay } from './light/overlay';
import { menu as meshMenu } from './mesh/menu';
import { overlay as meshOverlay } from './mesh/overlay';
import { pane as meshPane } from './mesh/pane';
import { overlay as modelOverlay } from './model/overlay';
import { pane as modelPane } from './model/pane';
import { toolbarItem } from './toolbar';
import { views } from './views';

/*
 * What a 3D scene is made of, the editor part: what the window adds to a scene
 * and shows of its meshes, models, lights and cameras, a model taken apart, and
 * the light of an edit view whose scene has none.
 */

/** Registers what the editor shows and does of them. Disposing takes it out again. */
export function activate(registries: EditorRegistries): Disposable {
  return combineDisposables([
    registries.panes.register(meshPane),
    registries.panes.register(modelPane),
    registries.addMenu.register(meshMenu),
    registries.addMenu.register(lightMenu),
    registries.addMenu.register(cameraMenu),
    registries.overlays.register(meshOverlay),
    registries.overlays.register(modelOverlay),
    registries.overlays.register(lightOverlay),
    registries.overlays.register(cameraOverlay),
    ...icons.map((icon) => registries.icons.register(icon)),
    ...views.map((view) => registries.assetKindViews.register(view)),
    registries.commands.register(unpackModel),
    registries.menuSections.register(unpackModelSection),
    registries.toolbar.register(toolbarItem),
    registries.drawings.register(defaultLights),
  ]);
}

/*
 * The public surface of the runtime.
 *
 * Inside the monorepo the apps reach modules directly — `@three-studio/runtime/world/World`
 * and friends — because Vite aliases the scope onto `src/`. Published, there is only
 * this barrel: the package exports one entry point, so anything a consumer is meant
 * to reach has to be named here.
 *
 * Re-exports are explicit rather than `export *` on purpose. One name collides
 * across modules — `Behaviour`, the script base class in `scripting/ScriptApi` and
 * the component-behaviour interface in `behaviour/Behaviour` — and a star re-export
 * would silently drop one side of it.
 */

import { ENGINE_VERSION } from '@three-studio/core';

/**
 * The same number as the editor's, because they ship together.
 *
 * It was a second copy of the string, which is a third if the `package.json`
 * beside it counts — and a version that can disagree with itself answers no
 * question anyone asks it. Nothing in this repository reads it; it is here for
 * a consumer of the published package, which is why it is still exported.
 */
export const RUNTIME_VERSION = ENGINE_VERSION;

/* The world: a scene document running, and the scene graph a host draws. */
export { World, isPerspective } from './world/World';
export type {
  EditWorldOptions,
  LoadSceneOptions,
  Phase,
  Subsystem,
  SubsystemDefinition,
  WorldMode,
  WorldOptions,
  WorldRegistries,
} from './world/World';
export { LoadedScene, SceneRoot } from './world/scenes';
export { EntityChannel } from './world/channel';
export { CAMERA_PRIORITY, CameraClaims } from './world/cameras';
export { SceneSlots } from './world/slots';
export type { Backdrop, ImageLight, SceneSlot, SlotClaim } from './world/slots';
export { SunService, sunOf } from './world/sun';
export type { Sun, SunSource } from './world/sun';
/* What a game is built from, made and filled by each app's composition root. */
export { activateRuntime, createRuntimeRegistries } from './registries';
export type { RuntimeRegistries } from './registries';
/* What a component type's behaviour is written with. A script's own `Behaviour` keeps the name. */
export type { Behaviour as ComponentBehaviour, BehaviourDefinition, BehaviourTarget } from './behaviour/Behaviour';
/* What a component type's system is written with, in the kernel or in a module. */
export { ComponentSystem, defineSystem } from './systems/ComponentSystem';
export type { SystemContext, SystemDefinition, SystemHandle } from './systems/ComponentSystem';
/* What draws beside the systems, in the kernel or in a module. */
export { defineDrawing } from './drawings';
export type { Drawing, DrawingDefinition } from './drawings';
export { Game } from './game/Game';
export type { GameOptions, GameView, SceneLoad, SceneSource } from './game/Game';
export { ENTITY_ID_KEY, SceneBinder } from './SceneBinder';
export type { SceneBinderOptions } from './SceneBinder';
export { isVisibleInHierarchy } from './systems/identity';
export { buildGeometry, geometryKeyOf } from './systems/geometry';
export { Reconciler } from './Reconciler';
export type { EntityView } from './Reconciler';

/* Rendering. `createRenderer` picks WebGPU and falls back to WebGL. */
export { createRenderer, rendererCount, rendererOptionsOf } from './RendererFactory';
export { forgetRenderLists, resizeRenderer, retireFrameBufferTarget } from './render/threeRenderer';
export { RenderHost, compileHidden, composeStack, drawLayers } from './render/RenderHost';
export type { CompileRenderer, LayerRenderer, PostEffect, RenderHostOptions } from './render/RenderHost';
export { ScreenLayers } from './world/screen';
export type { ScreenLayer } from './world/screen';
export type { CreateRendererOptions, RendererBackend, RendererHandle } from './RendererFactory';

/* Time. One clock for the simulation and every node material; see `time/StudioTime`. */
export { StudioTime } from './time/StudioTime';

/* Assets: resolving ids to URLs, holding what is loaded, applying import settings. */
export { extensionOf, NULL_ASSET_RESOLVER } from './assets/AssetResolver';
export type { AssetResolver } from './assets/AssetResolver';
export { AssetCache } from './assets/AssetCache';
export type { AssetHold, LoaderRegistries, PreloadHold } from './assets/AssetCache';
export { defineAssetLoader } from './assets/assetLoader';
export type { AssetLoader, AssetLoaderDefinition, AssetSource } from './assets/assetLoader';
export { loadBundles } from './assets/bundleLoader';
export type { BundleLoaderDefinition } from './assets/bundleLoader';
export { holdModel, modelShape } from './assets/holdModel';
export type { ModelHold, ModelNodeRef } from './assets/holdModel';
export { holdTexture } from './assets/holdTexture';
export type { TextureHold } from './assets/holdTexture';
export { imageLoader } from './assets/imageLoader';
export { disposeModel, loadModelFromUrl } from './assets/loadModel';
export type { LoadedModel } from './assets/loadModel';
export { modelLoader } from './assets/modelLoader';
export { applyModelSettings, applyTextureSettings } from './assets/importSettings';
export { describeNodes, resolveNode } from './assets/modelNodes';
export type { ModelNodeDesc, ModelShape } from './assets/modelNodes';

/*
 * Scripting: the base class a script extends, and what it acts through. What a
 * feature gives scripts is its contribution. The classes themselves come from
 * whoever runs them on an entity, a project's own files among others.
 */
export { Behaviour } from './scripting/ScriptApi';
export type { ScriptClass, ScriptMembers, ScriptProperties, ScriptPropertyDef } from './scripting/ScriptApi';
export type { Entity, EntityTransform, Message, PlaceOptions, ScriptWorld, SpawnOptions } from './scripting/Entity';
/* What a module runs classes of its own on: the handles, what each feature gives a script, the messages. */
export { handleOf, worldScriptsOf } from './scripting/ScriptWorld';
export type { WorldScripts } from './scripting/ScriptWorld';
/* A point and a rotation, as scripts and whatever simulates speak of them. */
export type { QuatLike, Vec3Like } from './vectors';
export type { ScriptMembersDefinition, ScriptSite } from './scripting/members';

/* Input: the keyboard, the mouse, and the axes and keys whatever else drives a game sets on it. */
export { Input, type InputOptions } from './input/Input';
export { inputOf } from './input/inputOf';
export { PressedKeys, type KeyEventLike } from './input/PressedKeys';
export { AT_REST, type AxisValue } from './input/VirtualControls';

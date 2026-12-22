/*
 * What the ratchet found, file by file: the assertions and the module state the
 * code still holds. `ratchet.test.ts` says what each kind counts, and compares
 * this record with the code both ways.
 *
 * Nobody writes a line here by hand. A count that went down is pasted from the
 * test's failure message, and that is the only way the record moves: a count
 * never goes up, and a file that is not listed holds nothing.
 */

/** What the ratchet counts, in the order a record line writes them. */
export const KINDS = ['as', 'nonNull', 'any', 'directive', 'state'] as const;

export type Kind = (typeof KINDS)[number];

/** A file's counts. A kind at zero is left out. */
export type Counts = { readonly [K in Kind]?: number };

/*
 * A Map rather than an object literal, because the ratchet reads this file too:
 * the day the last count is cleared, an empty `{}` at a module's top level would
 * count as a collection waiting to be filled, whatever its type says. An empty
 * `ReadonlyMap` is a table.
 */
export const RECORD: ReadonlyMap<string, Counts> = new Map([
  ['apps/desktop/src/main/build/buildFiles.ts', { as: 6, nonNull: 1 }],
  ['apps/desktop/src/main/build/buildPath.ts', { as: 1 }],
  ['apps/desktop/src/main/build/buildPlan.ts', { as: 1, nonNull: 1 }],
  ['apps/desktop/src/main/build/outputFolder.ts', { as: 1, state: 1 }],
  ['apps/desktop/src/main/build/writeBuild.ts', { as: 1 }],
  ['apps/desktop/src/main/devices/certificate.ts', { as: 1 }],
  ['apps/desktop/src/main/devices/deviceLink.ts', { nonNull: 2 }],
  ['apps/desktop/src/main/devices/routes.ts', { nonNull: 4 }],
  ['apps/desktop/src/main/glb.ts', { as: 30 }],
  ['apps/desktop/src/main/import/ImportSession.ts', { state: 1 }],
  ['apps/desktop/src/main/project.ts', { state: 1 }],
  ['apps/desktop/test/assetFolders.test.ts', { nonNull: 2 }],
  ['apps/desktop/test/buildManifest.test.ts', { as: 2, nonNull: 1 }],
  ['apps/desktop/test/buildPlan.test.ts', { nonNull: 2 }],
  ['apps/desktop/test/deviceCertificate.test.ts', { as: 1, state: 1 }],
  ['apps/desktop/test/deviceCertificateFile.test.ts', { as: 5 }],
  ['apps/desktop/test/deviceLaunch.test.ts', { nonNull: 6 }],
  ['apps/desktop/test/deviceLink.test.ts', { as: 1, state: 6 }],
  ['apps/desktop/test/devicePortHolder.test.ts', { nonNull: 3, state: 1 }],
  ['apps/desktop/test/deviceRoutes.test.ts', { as: 3, nonNull: 10, state: 14 }],
  ['apps/desktop/test/deviceServer.test.ts', { as: 6, nonNull: 29, state: 3 }],
  ['apps/desktop/test/deviceTransport.test.ts', { as: 1, state: 1 }],
  ['apps/desktop/test/exportBuild.test.ts', { as: 6, nonNull: 7 }],
  ['apps/desktop/test/glb.test.ts', { as: 3, nonNull: 87, state: 1 }],
  ['apps/desktop/test/importSession.test.ts', { as: 13, nonNull: 9 }],
  ['apps/desktop/test/modelCompanions.test.ts', { nonNull: 8 }],
  ['apps/desktop/test/prebuilt.test.ts', { state: 1 }],
  ['apps/desktop/test/sceneDiscovery.test.ts', { nonNull: 7 }],
  ['apps/desktop/test/sceneOperations.test.ts', { nonNull: 1 }],
  ['apps/desktop/test/textureProcessing.test.ts', { as: 2 }],
  ['apps/desktop/test/upgradeContracts.test.ts', { as: 2, nonNull: 2 }],
  ['apps/desktop/test/writeBuild.test.ts', { as: 1 }],
  ['apps/web-template/src/device/capture.ts', { as: 3 }],
  ['apps/web-template/src/device/main.ts', { as: 1, state: 1 }],
  ['apps/web-template/src/main.ts', { as: 1 }],
  ['apps/web-template/src/pageZoom.ts', { as: 2 }],
  ['apps/web-template/test/announce.test.ts', { as: 5 }],
  ['apps/web-template/test/deviceClient.test.ts', { as: 4, nonNull: 1 }],
  ['apps/web-template/test/deviceLogQueue.test.ts', { nonNull: 4 }],
  ['apps/web-template/test/deviceStats.test.ts', { as: 4, nonNull: 12 }],
  ['modules/particles/src/runtime/particleSprite.ts', { state: 1 }],
  ['packages/core/src/conform.ts', { as: 4 }],
  ['packages/core/src/logFormat.ts', { as: 2, nonNull: 1 }],
  ['packages/core/src/scene/graph.ts', { as: 1 }],
  ['packages/core/src/scene/prefab.ts', { as: 1 }],
  ['packages/core/test/assetChange.test.ts', { as: 1, nonNull: 1 }],
  ['packages/core/test/assetImporters.test.ts', { nonNull: 12 }],
  ['packages/core/test/collider.test.ts', { nonNull: 1 }],
  ['packages/core/test/componentTables.test.ts', { as: 1, nonNull: 3 }],
  ['packages/core/test/entityDefaults.test.ts', { as: 1 }],
  ['packages/core/test/fixtures.ts', { nonNull: 1 }],
  ['packages/core/test/prefab.test.ts', { as: 13, nonNull: 8 }],
  ['packages/core/test/registry.test.ts', { as: 4 }],
  ['packages/editor/src/components/audioSource/overlay.ts', { as: 2 }],
  ['packages/editor/src/components/light/menu.ts', { as: 1 }],
  ['packages/editor/src/panels/ConsolePanel.tsx', { as: 1 }],
  ['packages/editor/src/viewport/RotationReadout.ts', { as: 1 }],
  ['packages/editor/src/viewport/SelectionOutline.ts', { as: 1 }],
  ['packages/editor/test/audioPreview.test.ts', { as: 8 }],
  ['packages/editor/test/deviceView.test.ts', { nonNull: 10 }],
  ['packages/editor/test/dropPlane.test.ts', { nonNull: 6 }],
  ['packages/editor/test/fullScreen.test.ts', { as: 1 }],
  ['packages/editor/test/hierarchyGestures.test.ts', { nonNull: 27 }],
  ['packages/editor/test/inspectorSchema.test.ts', { as: 3 }],
  ['packages/editor/test/liveReload.test.ts', { as: 3, nonNull: 5, state: 3 }],
  ['packages/editor/test/multiTarget.test.ts', { as: 2, nonNull: 1 }],
  ['packages/editor/test/overlay.test.ts', { as: 3 }],
  ['packages/editor/test/parity.test.ts', { as: 4 }],
  ['packages/editor/test/placement.test.ts', { nonNull: 2 }],
  ['packages/editor/test/playSession.test.ts', { as: 4 }],
  ['packages/editor/test/sceneGestures.test.ts', { as: 4, nonNull: 4, state: 8 }],
  ['packages/editor/test/scripts.test.ts', { state: 3 }],
  ['packages/editor/test/viewState.test.ts', { as: 2 }],
  ['packages/runtime/src/MeshBatcher.ts', { nonNull: 2 }],
  ['packages/runtime/src/RendererFactory.ts', { as: 1, state: 2 }],
  ['packages/runtime/src/assets/loadModel.ts', { as: 2 }],
  ['packages/runtime/src/assets/modelNodes.ts', { as: 1 }],
  ['packages/runtime/src/audio/AudioMixer.ts', { as: 1 }],
  ['packages/runtime/src/components/light/LightSystem.ts', { as: 5 }],
  ['packages/runtime/src/components/model/missingModel.ts', { state: 2 }],
  ['packages/runtime/src/physics/meshShape.ts', { state: 1 }],
  ['packages/runtime/src/systems/WaterSurface.ts', { as: 4 }],
  ['packages/runtime/src/systems/geometry.ts', { as: 1 }],
  ['packages/runtime/src/systems/waterNormals.ts', { state: 1 }],
  ['packages/runtime/test/audio/behaviour.test.ts', { as: 2 }],
  ['packages/runtime/test/audio/engine.test.ts', { as: 2 }],
  ['packages/runtime/test/audio/fakeContext.ts', { as: 1 }],
  ['packages/runtime/test/audio/mixer.test.ts', { as: 3 }],
  ['packages/runtime/test/audio/rig.ts', { as: 2 }],
  ['packages/runtime/test/audio/voice.test.ts', { as: 4 }],
  ['packages/runtime/test/controllers/playerController.test.ts', { as: 3, state: 1 }],
  ['packages/runtime/test/input/input.test.ts', { as: 1, state: 3 }],
  ['packages/runtime/test/physics/events.test.ts', { state: 1 }],
  ['packages/runtime/test/physics/interpolation.test.ts', { nonNull: 2 }],
  ['packages/runtime/test/physics/joints.test.ts', { nonNull: 2, state: 1 }],
  ['packages/runtime/test/physics/rig.ts', { as: 2 }],
  ['packages/runtime/test/physics/scriptEvents.test.ts', { state: 1 }],
  ['packages/runtime/test/physics/scriptQueries.test.ts', { state: 1 }],
  ['packages/runtime/test/physics/step.test.ts', { state: 1 }],
  ['packages/runtime/test/physics/tuning.test.ts', { nonNull: 1, state: 1 }],
  ['packages/runtime/test/sceneBinder.test.ts', { as: 21, nonNull: 9, state: 1 }],
  ['packages/runtime/test/sceneDigest.ts', { as: 4 }],
  ['packages/runtime/test/systems/modelNodes.test.ts', { nonNull: 2 }],
  ['packages/runtime/test/systems/sky.test.ts', { as: 3 }],
  ['packages/runtime/test/systems/systems.test.ts', { as: 15 }],
  ['packages/runtime/test/systems/water.test.ts', { as: 6 }],
  ['packages/runtime/test/time/studioTime.test.ts', { as: 2 }],
]);

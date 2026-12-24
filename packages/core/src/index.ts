export {
  ENGINE_NAME,
  ENGINE_VERSION,
  PROJECT_FORMAT_VERSION,
  PREFAB_FORMAT_VERSION,
  PREFAB_ID_SEPARATOR,
  SCENE_FORMAT_VERSION,
  SCRIPT_API_VERSION,
} from './constants';
export {
  createAssetId,
  createComponentId,
  createEntityId,
  createId,
  createSceneId,
  fixedId,
  idMapOf,
  isAssetId,
  isCommandId,
  isComponentId,
  isComponentTypeId,
  isEntityId,
  isImporterId,
  isPanelId,
  isSceneId,
  isSettingId,
  isAssetKindId,
} from './ids';
export type {
  AssetId,
  ChannelId,
  CommandId,
  ComponentId,
  EntityId,
  HierarchyDecorationId,
  Id,
  ImporterId,
  MenuId,
  MenuSectionId,
  PanelId,
  RowButtonId,
  WindowServiceId,
  SceneId,
  ScriptMembersId,
  SettingId,
  SettingsCategoryId,
  SubsystemId,
  ToolbarItemId,
  ViewportToolId,
  WorldOverlayId,
} from './ids';
/* What every table of definitions is, and what each registration hands back. */
export { Registry } from './Registry';
export { combineDisposables } from './disposable';
export type { Disposable } from './disposable';

export {
  ASSETS_DIR,
  CACHE_DIR,
  PROJECT_FILE_NAME,
  SCENES_DIR,
  SCENE_FILE_SUFFIX,
  basePathProblem,
  decodeOpenProject,
  decodeProjectContents,
  decodeProjectFile,
  decodeProjectSummary,
  decodeSceneEntry,
  findScene,
  normalizeBasePath,
  resolveScene,
  sceneName,
} from './project/schema';
export {
  DEFAULT_LAYER_ID,
  MAX_COLLISION_LAYERS,
  createDefaultLayer,
  layerNamesProblem,
  layersTouch,
  setLayersTouch,
} from './project/layers';
export type { CollisionLayer } from './project/layers';
export { collisionLayerField } from './project/layers';

export {
  ASSET_MANIFEST_VERSION,
  ASSET_META_SUFFIX,
  ASSET_META_VERSION,
  decodeAssetEntryJson,
  decodeAssetImportResult,
  decodeAssetManifestJson,
  emptyManifest,
  hasImagePreview,
  isTslMaterial,
} from './assets/schema';
export type {
  AssetEntry,
  AssetEntryJson,
  AssetImportResult,
  AssetKind,
  AssetKindId,
  AssetKinds,
  AssetManifest,
  AssetManifestJson,
  AssetMeta,
  AssetSettings,
  AssetSettingsJson,
} from './assets/schema';
/* What an exported build carries, and where: written by the exporter, read by the player. */
export {
  BUILD_FORMAT_VERSION,
  BUILD_LAYOUT,
  decodeBuildManifest,
  type BuildManifest,
  type BuildScene,
} from './assets/buildManifest';
/* What a project says of its assets, whole at a window's opening and then by difference. */
export {
  applyAssetDelta,
  decodeAssetDelta,
  decodeAssetFolderChange,
  decodeAssetSnapshot,
  type AssetDelta,
  type AssetDeltaJson,
  type AssetFolderChange,
  type AssetSnapshot,
  type AssetSnapshotJson,
} from './assets/delta';
export {
  decodeAssetMeta,
  decodeAssetSettings,
  readAssetEntry,
  readAssetManifest,
  readImportSession,
  type SidecarRead,
} from './assets/sidecar';
/* What an asset is: a kind defined by its settings' schema, and the kernel's eight. */
export { defineAssetKind, type AssetKindDefinition } from './assets/kindDefinition';
export { valueLibrary, type LibraryFormat } from './assets/library';
/* The library kinds' documents, read, written and held by kind. */
export {
  decodeLibraries,
  documentsOf,
  encodeLibraries,
  heldFor,
  readDocument,
  writeDocument,
  type HeldDocuments,
  type Libraries,
  type LibraryKind,
  type LibraryTexts,
  type LibraryValues,
} from './assets/libraries';
export {
  MATERIAL_ASSET_VERSION,
  PHYSICS_MATERIAL_ASSET_VERSION,
  audioKind,
  materialKind,
  modelFormat,
  modelKind,
  physicsMaterialKind,
  prefabKind,
  scriptKind,
  shaderKind,
  textureKind,
  type AudioSettings,
  type ClipFacts,
  type MaterialSettings,
  type ModelFormat,
  type ModelSettings,
  type PhysicsMaterialSettings,
  type PrefabSettings,
  type ScriptSettings,
  type ShaderSettings,
  type TextureEncoding,
  type TextureSettings,
} from './assets/kinds';

/* How a file in the project is addressed from a page. */
export { ASSET_HOST, ASSET_SCHEME, assetUrl, encodePath, importedAssetPath } from './assets/url';

export {
  AssetImporter,
  IMPORT_HOST,
  IMPORT_SCHEME,
  ModelImporter,
  assetDisplayName,
  assetKindForFile,
  assetKindInfo,
  decodeImportPlanItem,
  decodeImportSessionState,
  defaultSettings,
  importerForFile,
  importerForKind,
  importPreviewUrl,
  importSuffixes,
  parseImportPreviewUrl,
} from './assets/import';
export type {
  AssetKindInfo,
  ImportConflict,
  ImportPlanItem,
  ImportPreviewRequest,
  ImportSessionState,
  ImportSessionStateJson,
  StagedFile,
  StagedFileJson,
  TextReader,
} from './assets/import';

/*
 * The field vocabulary sits at the root of `core` rather than under the
 * importers, because it stopped belonging to them: a script declares in it too,
 * and `ScriptPropertyDef` in the runtime is now an alias of `FieldDef`.
 */
export { fieldOptions } from './fields';
/* What the renderer sends, made safe before it reaches the disk. */
export { conform, isRecord } from './conform';
export { assertDefined } from './assert';
export { takeOut } from './takeOut';
export { formatBytes, formatCount } from './format';
export type { FieldDef, FieldOption } from './fields';
/* A type's fields written once, and what reading a value from outside answers. */
export { conditionHolds, planFields, planValue, variantDefaults, variantFactory } from './fieldSchema';
export type { FieldPlan, FieldValue, Infer, LinkedObject, Schema, SchemaField, ShownWhen, ValuePlan } from './fieldSchema';
export { schemaTypeText } from './schemaTypes';
/* What a type written as a schema is typed as, in the kernel or in a module. */
export type { Component } from './scene/primitives';
export {
  checked,
  checks,
  DIAGNOSTIC_CODES,
  decodeDiagnostic,
  decodeJson,
  decodeRefusedFile,
  formatDiagnostics,
  invalid,
  jsonObject,
  listDecoder,
  listOf,
  missing,
  nullable,
  oneOf,
  orNull,
  RecordReader,
  recordDecoder,
  unwrap,
  versionRefusal,
} from './decoded';
export type { Check, DecodePath, Decoded, Decoder, Diagnostic, DiagnosticCode, JsonObject, LeafChecks, RefusedFile } from './decoded';

export {
  collectSceneAssets,
  unknownComponentTypes,
  findAssetUsage,
  brokenReferencesOf,
  findBrokenReferences,
  findPrefabInstances,
  isUsed,
  totalUses,
} from './assets/references';
export type { AssetUsage, BrokenReference, EntityBrokenReferences } from './assets/references';
export type {
  OpenProject,
  ProjectContents,
  ProjectFile,
  SceneEntry,
  ProjectSummary,
} from './project/schema';

export type {
  AudioBus,
  AudioListenerComponent,
  AudioSourceComponent,
  CameraComponent,
  ColliderComponent,
  ComponentDoc,
  ComponentOfType,
  ComponentTable,
  ComponentTables,
  ComponentType,
  ComponentTypeId,
  ComponentTypes,
  EntityDoc,
  EnvironmentDef,
  GeometryDef,
  GeometryKind,
  Hex,
  JointComponent,
  LightComponent,
  LightKind,
  MaterialDef,
  MaterialSide,
  MeshComponent,
  PhysicsMaterialDef,
  PrefabInstanceComponent,
  PrefabOverride,
  ModelComponent,
  PlayerControllerComponent,
  RigidBodyComponent,
  SceneDoc,
  ScriptComponent,
  ScriptPropValue,
  ShadowSettings,
  SkySettings,
  Transform,
  UnknownComponentTable,
  UnknownComponentTables,
  Vec2,
  Vec3,
  WaterComponent,
  WaterSun,
} from './scene/schema';

/* Water's sun: which one, and where the sky's is. */
export { skySunDirection } from './scene/water';

export { AUDIO_BUSES } from './scene/schema';

export type {
  BackgroundMode,
  BodyType,
  ColliderShape,
  ColliderShapeKind,
  ColliderShapeOf,
  CombineRule,
  DistanceModel,
  EnvironmentMode,
  FogMode,
  JointKind,
  JointLimits,
  JointMotion,
  JointMotionOf,
  JointMotor,
  MeshBuild,
  PlayerControllerMode,
  TouchControlsMode,
} from './scene/schema';

export { createEmptyScene, createStarterScene } from './scene/defaults';
/* What a scene looks like before anything is placed in it, as its fields. */
export { createEnvironment, decodeEnvironment, environmentAssets, environmentSchema } from './scene/environment';
export { createEntity, createTransform } from './scene/entity';
/* The two shared vocabularies a component is built out of. */
export { createGeometry, geometryField, restingOffsetY } from './scene/geometry';
export { createMaterial, materialAssets, materialFields } from './scene/material';
export {
  conformPhysicsMaterial,
  createPhysicsMaterial,
  linkedPhysicsMaterial,
} from './scene/physicsMaterial';
export type { EntityTemplate } from './scene/entity';
/*
 * Each type described by its fields, whose `create()` is its blank component;
 * then each slice's own factories, from the slice that owns them, for what
 * knows more than a type's defaults.
 */
export { audioListenerType } from './components/audioListener';
export { cameraType } from './components/camera';
export { colliderType } from './components/collider';
export { jointType } from './components/joint';
export { lightType } from './components/light';
export { meshType } from './components/mesh';
export { audioSourceType } from './components/audioSource';
export { modelType } from './components/model';
export { playerControllerType } from './components/playerController';
export { prefabInstanceType } from './components/prefabInstance';
export { scriptType } from './components/script';
export { rigidbodyType } from './components/rigidbody';
export { waterType } from './components/water';
export { waterSchema } from './components/water/schema';
export { createAudioListenerEntity } from './components/audioListener/defaults';
export { createAudioSourceEntity } from './components/audioSource/defaults';
export { createCamera, createCameraEntity } from './components/camera/defaults';
export { createLight, createLightEntity } from './components/light/defaults';
export { createMeshComponent, createMeshEntity } from './components/mesh/defaults';
export { createModelEntity } from './components/model/defaults';
export { createPrefabInstance } from './components/prefabInstance/defaults';
export { createWaterEntity } from './components/water/defaults';

/* The component tables: every read and write of `scene.components`. */
export {
  componentsOf,
  componentsOfType,
  copyComponentsOf,
  deleteComponent,
  dropComponentsOf,
  entitiesWith,
  findComponent,
  findComponentById,
  findComponents,
  hasComponent,
  isComponentOfType,
  putComponent,
  renameEntityReferences,
  setComponentsOf,
} from './scene/components';
export type { ComponentHost } from './scene/components';

export {
  addableTypes,
  componentCandidates,
  componentAssets,
  componentEntities,
  createComponent,
  createComponentForEntity,
  defineComponent,
  isPlaceable,
  typesWithoutRuntime,
} from './components';
export type { ComponentDefinition } from './components';
/* What the core knows by registration, made and filled by each app's composition root. */
export { createCoreRegistries } from './registries';
export { activateCore } from './activate';
export type { CoreRegistries } from './registries';
export { defineSetting } from './settings/setting';
export type { Setting, SettingScope } from './settings/setting';
export { decodeProjectSettings, decodeSettingsJson, noOverrides, readSettings, withSetting, writeSettings } from './settings/values';
export type { SettingsJson, SettingsValues } from './settings/values';
export {
  DEVICES_CATEGORY,
  EDITOR_CATEGORY,
  PHYSICS_CATEGORY,
  PROJECT_CATEGORY,
  RENDERING_CATEGORY,
  SHORTCUTS_CATEGORY,
} from './settings/categories';
export {
  DEFAULT_BUILD_PROFILE_ID,
  buildActiveProfile,
  buildProfiles,
  fixedStepOf,
  physicsFixedRate,
  physicsGravity,
  physicsLayers,
  physicsMaxSubsteps,
  renderingAntialias,
  renderingBatching,
  renderingExposure,
  renderingForceWebGL,
  renderingMaxPixelRatio,
  renderingShadowMapSize,
  renderingShadows,
  scenesLoading,
  scenesPersistent,
} from './project/settings';
export type { BuildProfile, BuildTargetId } from './project/settings';
export { editorAssetCacheIdleBudget, editorSnapMove, editorSnapRotate, editorSnapScale } from './settings/editor';
export { shortcutsBindings } from './settings/shortcuts';

export { colliderShapeField, createColliderShape } from './components/collider/schema';
/*
 * A collider as physics builds it, and how far it hangs below the entity's
 * origin. Exported because the runtime's physics and its player controller
 * build from the same rules, and two of them would put a camera and a capsule
 * in different places.
 */
export { colliderGeometry, fitColliderShape, originAboveFeet } from './components/collider/geometry';
export type { BuiltShape, ColliderGeometry } from './components/collider/geometry';
export { createJointMotion, jointMotionField } from './components/joint/schema';
/* Where a joint holds on its entity: physics builds it there, and the gizmo draws it there. */
export { jointFrame } from './components/joint/frame';

export { decodeScene, sceneJsonOf, serializeScene } from './scene/serialization';
export { deepFreeze, jsonOf, stableJson } from './json';
export { sameData } from './sameData';
/* How a console call's arguments read: in the editor's Console, and on a device. */
export { formatLogArgs } from './logFormat';
/* One rule for a name that has to become a file. */
export { FORBIDDEN_FILE_NAME_CHARS, safeFileName } from './files';

export {
  applyPrefabOverride,
  createPrefabDoc,
  decodePrefab,
  expandPrefabs,
  instanceOwnerOf,
  instancedId,
  placePrefab,
  prefabFromEntities,
  prefabInstanceOf,
  prefabToScene,
  prefabVariantOf,
  sceneToPrefab,
  prefabJsonOf,
  splitInstancedId,
  variantBaseOf,
} from './scene/prefab';
export type { ExpandedScene, PrefabDoc, PrefabLibrary } from './scene/prefab';

export {
  decodeAppSettingsFile,
  decodeLayoutPreferences,
  decodeOutputFolders,
  decodeRecentProjects,
  emptyLayoutPreferences,
} from './preferences/schema';
export type {
  AppSettingsFile,
  LayoutPreferences,
  LayoutTemplateRecord,
  OutputFolders,
  RecentProjects,
  SerializedLayout,
} from './preferences/schema';

export { capabilitiesOf } from './scene/capabilities';
export type { EntityCapability } from './scene/capabilities';

/* Which body each collider rides: the build, the warnings and the editor ask here. */
export { bodyOf, collidersOfBody, jointEnds, physicsBodies } from './scene/bodies';
export type { JointEnds } from './scene/bodies';
/* What the types on one entity allow each other, as each declares it. */
export { componentFits, componentsFollowingDrawing, componentsToAdd } from './scene/componentRules';

export { entitiesFromNodes } from './scene/modelUnpack';
export type { ModelNode, UnpackedEntity } from './scene/modelUnpack';

export {
  collectDescendants,
  cycles,
  entityWorldMatrixPath,
  isAncestorOf,
} from './scene/query';

/*
 * The hierarchy is edited through here and nowhere else. Every one of these
 * refuses rather than corrupts, and returns instead of throwing — see the header
 * of `scene/graph.ts` for why both matter.
 */
export {
  cloneSubtree,
  dropSubtree,
  insertEntity,
  linkEntity,
  removeSubtree,
  removeSubtrees,
  reparentEntity,
  sweepLists,
  unlinkEntity,
  validateHierarchy,
} from './scene/graph';
export type { ListsToSweep } from './scene/graph';
/* A running world's scene: its own copy, which its game edits through the functions above. */
export { liveScene, mergeScene } from './scene/live';

/* What a device launch runs: the editor's in-memory state, as Play would run it. */
export {
  LAUNCH_SNAPSHOT_VERSION,
  decodeLaunchSnapshotJson,
  encodeLaunchSnapshot,
  receiveLaunch,
} from './devices/schema';
export type { LaunchSnapshot, LaunchSnapshotJson, ReceivedLaunch } from './devices/schema';
/* What the main keeps of the devices, and what the device server tells a window. */
export {
  createDeviceToken,
  decodeDeviceLogs,
  decodeDeviceScreenshot,
  decodeDeviceServerStatus,
  decodeDevicesFile,
  isUsableDeviceToken,
} from './devices/schema';
export type {
  DeviceCertificateStatus,
  DeviceInfo,
  DeviceLogs,
  DeviceScreenshot,
  DeviceServerState,
  DeviceServerStatus,
  DevicesFile,
  DeviceTransport,
  DeviceUrl,
  PortHolder,
} from './devices/schema';
/* The device server's settings: this person's, never a project's. */
export {
  DEFAULT_DEVICE_PORT,
  devicesAddress,
  devicesLaunchForceWebGL,
  devicesLaunchMaxPixelRatio,
  devicesLaunchStats,
  devicesLiveReload,
  devicesPort,
  devicesTransport,
  isDeviceAddress,
  isPort,
} from './devices/settings';
/*
 * What a device and the server say to each other. The client a phone runs
 * imports `./devices/protocol` itself rather than this barrel, so that its
 * bundle carries that one file.
 */
export {
  DEVICE_BODY_LIMIT,
  DEVICE_FORGET_MS,
  DEVICE_HEARTBEAT_MS,
  DEVICE_LIMIT,
  DEVICE_LOG_BYTES,
  DEVICE_LOG_FLUSH_MS,
  DEVICE_LOG_LINES,
  DEVICE_LOG_PENDING,
  DEVICE_LOG_RATE,
  DEVICE_LOG_TEXT,
  DEVICE_PING_MS,
  DEVICE_PROTOCOL_VERSION,
  DEVICE_RATE,
  DEVICE_RETRY_MS,
  DEVICE_SCREENSHOT_LIMIT,
  DEVICE_SCREENSHOT_RATE,
  DEVICE_SCREENSHOT_WAIT_MS,
  DEVICE_SILENCE_MS,
  DEVICE_STATS_MS,
  DEVICE_STATS_RATE,
  DEVICE_STATS_WARMUP_MS,
  DEVICE_STREAMS_PER_DEVICE,
  DEVICE_STREAM_TIMEOUT_MS,
  DEVICE_TRANSPORTS,
  conformHello,
  conformLogMessage,
  conformStatsReport,
  conformStatusReport,
  cutLogText,
  isDeviceId,
  isDeviceTransport,
  isRequestId,
  parseServerMessage,
} from './devices/protocol';
export type {
  DeviceBackend,
  DeviceHello,
  DeviceLogLevel,
  DeviceLogLine,
  DeviceLogMessage,
  DeviceMessageType,
  DeviceState,
  DeviceStats,
  DeviceStatsReport,
  DeviceStatusReport,
  ServerMessage,
} from './devices/protocol';
export { describeUserAgent, deviceLabel } from './devices/userAgent';
export type { DescribedUserAgent } from './devices/userAgent';
/* A device's numbers in words, as its row and its own overlay both write them. */
export { describeDeviceStats } from './devices/stats';
export type { DescribedDeviceStats } from './devices/stats';

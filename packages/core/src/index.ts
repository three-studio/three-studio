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
  DrawingId,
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
  StarterId,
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
  missingScene,
  normalizeBasePath,
  resolveScene,
  sceneName,
} from './project/schema';

export {
  ASSET_MANIFEST_VERSION,
  ASSET_META_SUFFIX,
  ASSET_META_VERSION,
  decodeAssetEntryJson,
  decodeAssetImportResult,
  decodeAssetManifestJson,
  emptyManifest,
  hasImagePreview,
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
/* What an asset is: a kind defined by its settings' schema, and the kernel's two. */
export { defineAssetKind, type AssetKindDefinition } from './assets/kindDefinition';
export { valueLibrary, type LibraryFormat } from './assets/library';
/* The library kinds' documents, read, written and held by kind. */
export {
  decodeLibraries,
  decodeLibraryTexts,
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
export { prefabKind, textureKind, type PrefabSettings, type TextureEncoding, type TextureSettings } from './assets/kinds';

/* How a file in the project is addressed from a page. */
export { ASSET_HOST, ASSET_SCHEME, assetUrl, encodePath, importedAssetPath } from './assets/url';

export {
  AssetImporter,
  IMPORT_HOST,
  IMPORT_SCHEME,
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
export { isRecord } from './conform';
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
  componentTypesIn,
  unknownComponentTypes,
  findAssetUsage,
  brokenReferencesOf,
  eachComponent,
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
  ComponentDoc,
  ComponentOfType,
  ComponentTable,
  ComponentTables,
  ComponentType,
  ComponentTypeId,
  ComponentTypes,
  EntityDoc,
  Hex,
  PrefabInstanceComponent,
  PrefabOverride,
  SceneDoc,
  Transform,
  UnknownComponentTable,
  UnknownComponentTables,
  Vec2,
  Vec3,
} from './scene/schema';

export { createEmptyScene, createNewScene, createStarterScene } from './scene/defaults';
/* What a core part puts in a new scene. */
export { defineStarter } from './scene/starter';
export type { StarterDefinition } from './scene/starter';
export { createEntity, createTransform } from './scene/entity';
export type { EntityTemplate } from './scene/entity';
/* The kernel's own type, and what makes an instance of a prefab. */
export { prefabInstanceType } from './components/prefabInstance';
export { createPrefabInstance } from './components/prefabInstance/defaults';

/* The component tables: every read and write of `scene.components`. */
export {
  componentsOf,
  componentsOfType,
  copyComponentsOf,
  copyUnknownComponentsOf,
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
export type { NamedByProject, Setting, SettingScope } from './settings/setting';
export { decodeProjectSettings, decodeSettingsJson, noOverrides, readSettings, withSetting, writeSettings } from './settings/values';
export type { SettingsJson, SettingsValues } from './settings/values';
export {
  EDITOR_CATEGORY,
  PROJECT_CATEGORY,
  RENDERING_CATEGORY,
  SHORTCUTS_CATEGORY,
} from './settings/categories';
export {
  DEFAULT_BUILD_PROFILE_ID,
  missingProfile,
  buildActiveProfile,
  buildProfiles,
  fixedStepOf,
  renderingAntialias,
  renderingExposure,
  renderingForceWebGL,
  renderingMaxPixelRatio,
  renderingShadows,
  scenesLoading,
  scenesPersistent,
  simulationFixedRate,
  simulationMaxSubsteps,
} from './project/settings';
export type { BuildProfile, BuildTargetId } from './project/settings';
export { editorAssetCacheIdleBudget, editorSnapMove, editorSnapRotate, editorSnapScale } from './settings/editor';
export { shortcutsBindings } from './settings/shortcuts';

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
  placedPrefabs,
  placePrefab,
  prefabFromEntities,
  prefabInstanceOf,
  prefabToScene,
  prefabVariantOf,
  renamedId,
  sceneToPrefab,
  prefabJsonOf,
  splitInstancedId,
  variantBaseOf,
} from './scene/prefab';
export type { ExpandedScene, PrefabDoc, PrefabLibrary } from './scene/prefab';

export {
  decodeAppSettingsFile,
  decodeLayoutPreferences,
  decodeRecentProjects,
  emptyLayoutPreferences,
} from './preferences/schema';
export type {
  AppSettingsFile,
  LayoutPreferences,
  LayoutTemplateRecord,
  RecentProjects,
  SerializedLayout,
} from './preferences/schema';

export { capabilitiesOf } from './scene/capabilities';
export type { EntityCapability } from './scene/capabilities';

/* What the types on one entity allow each other, as each declares it. */
export { componentFits, componentsFollowingDrawing, componentsToAdd } from './scene/componentRules';

export {
  collectDescendants,
  cycles,
  entityWorldMatrixPath,
  firstShown,
  hierarchyOrder,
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

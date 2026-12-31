import { mkdir, rm, utimes, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import {
  ASSETS_DIR,
  assertDefined,
  assetKindInfo,
  createComponentForEntity,
  createEmptyScene,
  createEntity,
  prefabFromEntities,
  insertEntity,
  serializeScene,
  type AssetId,
  type AssetKind,
  type AssetManifest,
  type ComponentDoc,
  type ComponentOfType,
  type EntityId,
  type EntityTemplate,
  type PrefabDoc,
  type SceneDoc,
  type SceneId,
  type Vec3,
  prefabKind,
  writeDocument,
} from '@three-studio/core';
import { createProject, type Project } from '@three-studio/project';
import { componentOf } from '../../../test/bench/moduleBench';
import { writeGlb } from '../../../test/samples/glb';
import { projectHost } from '../registries';
import { GEOMETRY, TEXTURES, baseColorPng, geometryGlb, texturesGlb, type GeometryRecipe, type TexturesRecipe } from './glb';
import { encodePng } from './png';

/*
 * The scratch projects the harness measures, one function per recipe.
 *
 * Each builds its documents and buffers in memory, and the app's own code puts
 * them on disk: `createProject` lays the project out, its first look at
 * `assets/` writes the sidecars and hands out the asset ids, its own doors write
 * the scenes. A project made a year from now is then one that build can open, and
 * a format change breaks the generators' test before it breaks a run.
 *
 * A component is made by its type's id, through the registries: what the scenes
 * are of is the harness's to say, whichever module each type belongs to.
 *
 * Deterministic in everything measured. Only the ids are random.
 */

/** What every project here is created with, as the desktop main gives it. */
const host = projectHost();
/** What it is written, scanned and read through. */
const { registries } = host;

/** Where the importers file a kind under `assets/`. */
function directoryOf(kind: AssetKind): string {
  return assertDefined(assetKindInfo(registries).get(kind), `the ${kind} kind`).directory;
}

/** A component of this type at its defaults. */
const make = <T extends ComponentDoc['type']>(type: T): ComponentOfType<T> => componentOf(registries, type);

type Mesh = ComponentOfType<'mesh'>;

/** A mesh of this shape and colour. */
function meshOf(geometry: Mesh['geometry'], color: string): Mesh {
  const mesh = make('mesh');
  return { ...mesh, geometry: { ...geometry }, material: { ...mesh.material, color } };
}

/** The material a mesh starts with. */
export function plainMaterial(): Mesh['material'] {
  return make('mesh').material;
}

/** A box, its faces of one quad each. */
function boxOf(width: number, height: number, depth: number): Mesh['geometry'] {
  return { kind: 'box', width, height, depth, widthSegments: 1, heightSegments: 1, depthSegments: 1 };
}

/** `items[index]`, wrapping round. */
function cycle<T>(items: readonly T[], index: number): T {
  const item = items[index % items.length];
  if (item === undefined) throw new Error('cycle() over an empty list');
  return item;
}

function place(scene: SceneDoc, template: EntityTemplate, parentId: EntityId | null = null): EntityTemplate {
  if (!insertEntity(scene, template, parentId)) throw new Error(`could not insert ${template.entity.name}`);
  return template;
}

// ---------------------------------------------------------------- the field

export interface RenderRecipe {
  readonly props: number;
  /** Props per row. Divides `props`. */
  readonly columns: number;
}

/**
 * September's render scene, again: 3 000 props on a 60 × 50 grid, a ground, a
 * shadowed sun, water, a main camera, and the analytic sky seen and lighting.
 * 3 005 entities, as many as September's, whose sky was the scene's own and
 * whose root was an entity called `Scene`.
 */
export const RENDER: RenderRecipe = { props: 3000, columns: 60 };

const PROP_SPACING = 3.5;

/**
 * The six shapes the props cycle through, chosen for their triangle counts: a
 * field of cubes measures the draw path alone, and half of these are heavy
 * enough that the vertex and shadow passes cost something.
 */
const PROP_SHAPES: readonly Mesh['geometry'][] = [
  { kind: 'sphere', radius: 0.6, widthSegments: 64, heightSegments: 32 },
  { kind: 'torusKnot', radius: 0.5, tube: 0.15, tubularSegments: 96, radialSegments: 16, p: 2, q: 3 },
  { kind: 'torus', radius: 0.5, tube: 0.18, radialSegments: 24, tubularSegments: 64 },
  { kind: 'capsule', radius: 0.4, height: 1, capSegments: 12, radialSegments: 24 },
  { kind: 'cylinder', radiusTop: 0.45, radiusBottom: 0.45, height: 1.4, radialSegments: 48 },
  boxOf(1, 1.6, 1),
];

/**
 * Six colours against six shapes, stepped so every shape meets every colour:
 * 36 distinct pairs, so 36 batches. One material and one shape would batch down
 * to a single draw, and "the pools hold 1" measures nothing.
 */
const PROP_COLORS: readonly string[] = ['#b64f3c', '#3c7fb6', '#5aa84f', '#c9a227', '#8a5ab6', '#c8ccd0'];

/** Half the field, in metres: what the ground, the sun and the camera are sized against. */
function halfField(recipe: RenderRecipe): { x: number; z: number } {
  return { x: (recipe.columns * PROP_SPACING) / 2, z: ((recipe.props / recipe.columns) * PROP_SPACING) / 2 };
}

/** Row-major, centred on the origin, shape and colour stepping at different rates. */
function placeProps(scene: SceneDoc, recipe: RenderRecipe): void {
  const half = halfField(recipe);
  for (let i = 0; i < recipe.props; i += 1) {
    const column = i % recipe.columns;
    const row = Math.floor(i / recipe.columns);
    const mesh = meshOf(cycle(PROP_SHAPES, i), cycle(PROP_COLORS, row + column));
    const prop = place(scene, createEntity(`Prop ${i}`, [mesh]));
    prop.entity.transform.position = [
      column * PROP_SPACING - half.x + PROP_SPACING / 2,
      1.2,
      row * PROP_SPACING - half.z + PROP_SPACING / 2,
    ];
  }
}

/**
 * A shadowed sun over a field of this half-size. `orthoSize` is the one setting
 * that must be told how big the scene is: three's default covers ten metres, and
 * the shadow pass would draw the whole field into a map showing a tenth of it.
 */
function placeSun(scene: SceneDoc, half: { x: number; z: number }): void {
  const light = make('light');
  const shadow = { ...light.shadow, orthoSize: Math.max(half.x, half.z) + 10, far: 400 };
  const sun = place(scene, createEntity('Directional Light', [{ ...light, kind: 'directional', intensity: 2, shadow }]));
  sun.entity.transform.position = [half.x, 90, half.z];
  sun.entity.transform.rotation = [(-50 * Math.PI) / 180, (-30 * Math.PI) / 180, 0];
}

/** The main camera, which Play starts on: there, and level unless it is told. */
function placeCameraAt(scene: SceneDoc, position: Vec3, rotation: Vec3 = [0, 0, 0]): void {
  const { transform } = place(scene, createEntity('Camera', [{ ...make('camera'), main: true }])).entity;
  transform.position = position;
  transform.rotation = rotation;
}

/** The main camera, pitched down onto the origin from the near edge. */
function placeCamera(scene: SceneDoc, half: { x: number; z: number }): void {
  placeCameraAt(scene, [0, 30, half.z + 40], [-Math.atan2(30, half.z + 40), 0, 0]);
}

/** The analytic sky in the morning, seen and lighting, so there is no texture to load. */
function placeSky(scene: SceneDoc): void {
  const source: ComponentOfType<'sky'>['source'] = {
    kind: 'procedural',
    intensity: 1,
    elevation: (24 * Math.PI) / 180,
    azimuth: (135 * Math.PI) / 180,
    turbidity: 2,
    rayleigh: 1,
    mieCoefficient: 0.005,
    mieDirectionalG: 0.8,
    sunDisc: true,
    cloudCoverage: 0.4,
    cloudDensity: 0.4,
    cloudScale: 0.0002,
    cloudElevation: 0.5,
    cloudSpeed: 0.0001,
  };
  place(scene, createEntity('Environment', [{ ...make('sky'), source }, make('environmentLight')]));
}

function placeGround(scene: SceneDoc, half: { x: number; z: number }, solid = false): void {
  const mesh = { ...meshOf(boxOf(half.x * 2 + 20, 1, half.z * 2 + 20), '#55595e'), castShadow: false };
  // Solid where bodies rest on it: the box Collider its mesh measures.
  const components = solid ? [mesh, createComponentForEntity(registries, 'collider', [mesh])] : [mesh];
  const ground = place(scene, createEntity('Ground', components));
  ground.entity.transform.position = [0, -0.5, 0];
}

/** The `render` recipe's scene, in memory. */
export function renderScene(recipe: RenderRecipe = RENDER): SceneDoc {
  const scene = createEmptyScene();
  const half = halfField(recipe);
  placeGround(scene, half);
  placeSun(scene, half);

  // Water across the middle of the field. It reflects, which renders
  // everything above it a second time from a mirrored camera: the most
  // expensive thing in the scene, and the reason it is here.
  const surface = make('water');
  const water = place(scene, createEntity('Water', [{ ...surface, geometry: { ...surface.geometry, width: 90, height: 90 } }]));
  water.entity.transform.position = [0, 0.35, 0];
  water.entity.transform.rotation = [-Math.PI / 2, 0, 0];

  placeCamera(scene, half);
  placeProps(scene, recipe);
  placeSky(scene);
  return scene;
}

/**
 * The `body` recipe's scene, in memory: the field, and one box that falls in
 * front of the camera. What a game pays for physics before its first frame,
 * read against the same scene without any.
 */
export function bodyScene(recipe: RenderRecipe = RENDER): SceneDoc {
  const scene = renderScene(recipe);
  const box = place(scene, createEntity('Falling box', fallingBox('#b5813a')));
  box.entity.transform.position = [0, 20, halfField(recipe).z];
  return scene;
}

// ---------------------------------------------------------------- the crowd

export interface LargeRecipe {
  readonly groups: number;
  /** Groups per row. Divides `groups`. */
  readonly columns: number;
  readonly childrenPerGroup: number;
}

/** 1 000 groups of 9 low-poly children on a 40 × 25 grid, a ground, a sun, a camera: 10 003 entities. */
export const LARGE: LargeRecipe = { groups: 1000, columns: 40, childrenPerGroup: 9 };

/** Low-poly, so the scene's cost is its entity count and not its triangles. */
const LOW_POLY: readonly Mesh['geometry'][] = [
  boxOf(0.8, 0.8, 0.8),
  { kind: 'sphere', radius: 0.45, widthSegments: 8, heightSegments: 6 },
  { kind: 'cylinder', radiusTop: 0.35, radiusBottom: 0.35, height: 0.9, radialSegments: 8 },
];

const GROUP_SPACING = 4.5;
const CHILD_SPACING = 1.2;

/** The `large` recipe's scene, in memory. */
export function largeScene(recipe: LargeRecipe = LARGE): SceneDoc {
  const scene = createEmptyScene();
  const half = {
    x: (recipe.columns * GROUP_SPACING) / 2,
    z: ((recipe.groups / recipe.columns) * GROUP_SPACING) / 2,
  };
  placeGround(scene, half);
  placeSun(scene, half);
  placeCamera(scene, half);

  const side = Math.ceil(Math.sqrt(recipe.childrenPerGroup));
  for (let g = 0; g < recipe.groups; g += 1) {
    const group = place(scene, createEntity(`Group ${g}`));
    group.entity.transform.position = [
      (g % recipe.columns) * GROUP_SPACING - half.x + GROUP_SPACING / 2,
      0.5,
      Math.floor(g / recipe.columns) * GROUP_SPACING - half.z + GROUP_SPACING / 2,
    ];
    for (let k = 0; k < recipe.childrenPerGroup; k += 1) {
      const mesh = meshOf(cycle(LOW_POLY, k), cycle(PROP_COLORS, g + k));
      const child = place(scene, createEntity(`Piece ${g}.${k}`, [mesh]), group.entity.id);
      child.entity.transform.position = [
        ((k % side) - (side - 1) / 2) * CHILD_SPACING,
        0,
        (Math.floor(k / side) - (side - 1) / 2) * CHILD_SPACING,
      ];
    }
  }
  return scene;
}

// ------------------------------------------------------------------ writers

/** Writes `scene` over the project's start scene, keeping that scene's id so `startScene` still names it. */
async function saveAsStartScene(project: Project, scene: SceneDoc): Promise<void> {
  const { sceneId, scenePath } = await project.load(null);
  scene.id = sceneId;
  await project.saveScene(scenePath, serializeScene(registries, scene));
}

/** Starts the project on `start`, and removes the scene `createProject` made. */
async function startOn(project: Project, start: SceneId): Promise<void> {
  const { sceneId: made } = await project.load(null);
  await project.setStartScene(start);
  await project.deleteScene(made);
}

/** Writes the `render` recipe's project into `parent`, and answers its path. */
export async function writeRenderProject(parent: string, recipe: RenderRecipe = RENDER): Promise<string> {
  const project = await createProject(host, 'Render', parent);
  await saveAsStartScene(project, renderScene(recipe));
  return project.path;
}

/** Writes the `body` recipe's project into `parent`, and answers its path. */
export async function writeBodyProject(parent: string, recipe: RenderRecipe = RENDER): Promise<string> {
  const project = await createProject(host, 'Body', parent);
  await saveAsStartScene(project, bodyScene(recipe));
  return project.path;
}

/** Writes the `large` recipe's project into `parent`, and answers its path. */
export async function writeLargeProject(parent: string, recipe: LargeRecipe = LARGE): Promise<string> {
  const project = await createProject(host, 'Large', parent);
  await saveAsStartScene(project, largeScene(recipe));
  return project.path;
}

// ------------------------------------------------------------------- assets

export interface AssetsRecipe {
  readonly textures: number;
  readonly folders: number;
}

/** September's: 3 000 16 × 16 PNGs of distinct colours, in 30 folders. */
export const ASSETS: AssetsRecipe = { textures: 3000, folders: 30 };

/**
 * Every texture's modification time, fixed. The manifest carries each file's
 * `mtimeMs`, a decimal whose digits vary with the moment it was written, so
 * the manifest's bytes — a count, judged identical — moved by a few bytes
 * from one generation to the next.
 */
const ASSET_TIME_SECONDS = Date.UTC(2026, 0, 1) / 1000;

const ASSET_SIDE = 16;

/** The scene a second window opens on, beside the starter one: a scene is shown in one window at a time. */
export const SECOND_SCENE = 'Second';

/** One of the recipe's textures: its path in the project, and the colour it is filled with. */
export interface AssetTexture {
  readonly path: string;
  readonly color: number;
}

/**
 * Every texture the recipe writes, by its path in the project.
 *
 * Folders rather than one flat directory, because a real project has them and
 * renaming one is the cheapest way to move a hundred assets at once. A colour
 * per file, so no two files hash alike: a scan of 3 000 copies of one hash is
 * not the scan a real project performs.
 */
export function assetTextures(recipe: AssetsRecipe = ASSETS): AssetTexture[] {
  const digits = String(recipe.textures - 1).length;
  return Array.from({ length: recipe.textures }, (_, i) => ({
    path: [
      ASSETS_DIR,
      directoryOf('texture'),
      `pack-${String(i % recipe.folders).padStart(2, '0')}`,
      `tex-${String(i).padStart(digits, '0')}.png`,
    ].join('/'),
    color: i,
  }));
}

/** Writes one of the recipe's textures into the project, as the recipe leaves it: its colour and its time. */
export async function writeAssetTexture(project: string, texture: AssetTexture): Promise<void> {
  const file = join(project, texture.path);
  const png = encodePng({
    width: ASSET_SIDE,
    height: ASSET_SIDE,
    fillRow: (_y, rgb) => {
      for (let x = 0; x < ASSET_SIDE; x += 1) {
        rgb[x * 3] = (texture.color >> 16) & 0xff;
        rgb[x * 3 + 1] = (texture.color >> 8) & 0xff;
        rgb[x * 3 + 2] = texture.color & 0xff;
      }
    },
  });
  await writeFile(file, png);
  await utimes(file, ASSET_TIME_SECONDS, ASSET_TIME_SECONDS);
}

/**
 * Paints one of the recipe's textures over, as another program would: a colour
 * none of them has, saved a day after. `writeAssetTexture` puts it back.
 */
export async function repaintAssetTexture(project: string, texture: AssetTexture): Promise<void> {
  await writeAssetTexture(project, { ...texture, color: texture.color ^ 0xff0000 });
  const aDayAfter = ASSET_TIME_SECONDS + 86_400;
  await utimes(join(project, texture.path), aDayAfter, aDayAfter);
}

/**
 * Writes the `assets` recipe's project into `parent`, sidecars included, and
 * answers its path. Its build profile ships every asset: what an export costs
 * is then the assets', where the starter scene names none.
 */
export async function writeAssetsProject(parent: string, recipe: AssetsRecipe = ASSETS): Promise<string> {
  const project = await createProject(host, 'Assets', parent);
  for (const texture of assetTextures(recipe)) {
    await mkdir(dirname(join(project.path, texture.path)), { recursive: true });
    await writeAssetTexture(project.path, texture);
  }
  await project.createScene(SECOND_SCENE, serializeScene(registries, createEmptyScene()));
  await project.listAssets();
  await project.setSettings({
    'project-build.profiles': [{ id: 'web', name: 'Web', target: 'web', scenes: [], includeAllAssets: true, title: '', basePath: '' }],
  });
  return project.path;
}

/** The side of the texture the assets scenario imports: four times the default Max size. */
const BIG_TEXTURE_SIDE = 8192;

/**
 * Writes `big.png` into `parent`, beside the project as a file to import is,
 * and answers its path. At the default Max size its import decodes it whole,
 * scales it to 2048² and writes that copy.
 */
export async function writeBigTexture(parent: string): Promise<string> {
  const file = join(parent, 'big.png');
  await writeFile(file, baseColorPng(BIG_TEXTURE_SIDE));
  return file;
}

// ------------------------------------------------------------------- models

/** The model's entry in a manifest, found by its path. */
export function assetAt(manifest: AssetManifest, path: string): AssetManifest['assets'][number] {
  const entry = manifest.assets.find((asset) => asset.path === path);
  if (!entry) throw new Error(`the scan did not list ${path}`);
  return entry;
}

/**
 * A scene holding one model, with a sun sized to a field of `half` and a main
 * camera: over the field, or at `cameraAt` looking down -z when given.
 */
async function saveModelScene(
  project: Project,
  manifest: AssetManifest,
  modelPath: string,
  half: { x: number; z: number },
  cameraAt?: Vec3,
): Promise<void> {
  const scene = createEmptyScene();
  placeSun(scene, half);
  if (cameraAt === undefined) placeCamera(scene, half);
  else placeCameraAt(scene, cameraAt);
  placeModel(scene, 'Model', assetAt(manifest, modelPath).id);
  await saveAsStartScene(project, scene);
}

function placeModel(scene: SceneDoc, name: string, assetId: AssetId): void {
  place(scene, createEntity(name, [{ ...make('model'), assetId }]));
}

function modelPathIn(name: string): string {
  return [ASSETS_DIR, directoryOf('model'), name].join('/');
}

/**
 * Writes the `geometry` recipe's project into `parent`, and answers its path.
 *
 * Loaded as written, and that takes a step of its own. The scan gives a new
 * model the importer's defaults, and above 2 MB those load it through a copy
 * whose geometry is quantised and meshopt-encoded, about a quarter of the
 * size. The brief asks for several hundred MB *loaded*: so right after the look
 * that creates its sidecar, compression is turned off as the Inspector would,
 * which leaves the marker that says the source needs nothing, and the copy
 * goes. The one compression this costs is paid per generation.
 */
export async function writeGeometryProject(parent: string, recipe: GeometryRecipe = GEOMETRY): Promise<string> {
  const project = await createProject(host, 'Geometry', parent);
  const modelPath = modelPathIn('geometry.glb');
  await writeFile(join(project.path, modelPath), writeGlb(geometryGlb(recipe)));

  const { settings, importedPath } = assetAt((await project.listAssets()).manifest, modelPath);
  if (settings.kind !== 'model') throw new Error(`${modelPath} was not scanned as a model`);
  await project.setAssetSettings(modelPath, { ...settings, compressGeometry: false });
  if (importedPath !== null) await rm(join(project.path, importedPath));

  // The grids span 50 × 2.2 m by 30 × 2.2 m.
  await saveModelScene(project, (await project.listAssets()).manifest, modelPath, { x: 60, z: 40 });
  return project.path;
}

/**
 * Writes the `textures` recipe's project into `parent`, and answers its path.
 *
 * The default import, which is what a user gets: the scan makes the capped copy
 * the model is loaded through, as the editor's would.
 */
export async function writeTexturesProject(parent: string, recipe: TexturesRecipe = TEXTURES): Promise<string> {
  const project = await createProject(host, 'Textures', parent);
  const modelPath = modelPathIn('textures.glb');
  await writeFile(join(project.path, modelPath), writeGlb(texturesGlb(recipe)));
  // The quads stand in a row 20 m long, facing +z: Play's camera stands back
  // just far enough to show the whole row, so the images are drawn large.
  await saveModelScene(project, (await project.listAssets()).manifest, modelPath, { x: 12, z: 6 }, [0, 1, 18]);
  return project.path;
}

// ----------------------------------------------------------------- scripted

export interface ScriptedRecipe {
  /** Props in each of `A` and `B`. Multiple of 10. */
  readonly props: number;
  /** Ballast scripts, each on an entity of `A`. */
  readonly ballast: number;
  /** `Heavy`, the scene the loading screen is shown in front of. */
  readonly heavy: RenderRecipe;
  /**
   * A model of images `Heavy` holds besides its field, so that it has
   * something to load. With nothing to preload a scene is ready at once, and
   * the loading screen gets no frame: building its world then blocks the
   * thread in one piece.
   */
  readonly heavyImages: TexturesRecipe;
}

/**
 * Five scenes and 53 scripts. `A` and `B` hold 100 props and a `Director`;
 * `Loading` a spinning cube; `Heavy` the render recipe's field and a model of
 * twelve 2 048² images; `Persistent` a `Keeper`. 50 ballast scripts of some
 * 200 lines sit on entities of `A`, so a bundle is worth retaining. The project
 * sets no loading scene and no persistent one: the scenario makes `Loading`
 * one after the switches it would otherwise stand in front of, and
 * `Persistent` one at the end.
 */
export const SCRIPTED: ScriptedRecipe = {
  props: 100,
  ballast: 50,
  heavy: RENDER,
  heavyImages: { primitives: 4, imageSide: 2048 },
};

/** What a ballast script's edit replaces: every edit → Play cycle bumps it. */
export const BALLAST_REVISION = 'const REVISION = 0;';

/*
 * The sources are lines joined rather than template literals: a line opening
 * with `import` or `export` reads as this file's own import to the
 * architecture test, which scans declarations by the line they open.
 */

const DIRECTOR = [
  `import { Behaviour } from '@three-studio/runtime';`,
  ``,
  `// The harness switches scenes from outside the game, through the API a script`,
  `// is handed: it reads it off the window once this scene has started.`,
  `export default class Director extends Behaviour {`,
  `  onStart(): void {`,
  `    Reflect.set(globalThis, '__perfScenes', this.scenes);`,
  `  }`,
  `}`,
  ``,
].join('\n');

// One instance per Play while it is kept: a switch that restarted its scene
// would publish another, started again and counting from nothing.
const KEEPER = [
  `import { Behaviour } from '@three-studio/runtime';`,
  ``,
  `export default class Keeper extends Behaviour {`,
  `  starts = 0;`,
  `  frames = 0;`,
  `  startedAt = 0;`,
  ``,
  `  onStart(): void {`,
  `    this.starts += 1;`,
  `    this.startedAt = performance.now();`,
  `    Reflect.set(globalThis, '__perfKeeper', this);`,
  `  }`,
  ``,
  `  onUpdate(): void {`,
  `    this.frames += 1;`,
  `  }`,
  `}`,
  ``,
].join('\n');

const SPINNER = [
  `import { Behaviour } from '@three-studio/runtime';`,
  ``,
  `export default class Spinner extends Behaviour {`,
  `  onUpdate(delta: number): void {`,
  `    this.transform.rotation.y += 2 * delta;`,
  `  }`,
  `}`,
  ``,
].join('\n');

/** About 200 lines that do next to nothing, once, at start: code for a bundle to carry. */
function ballastSource(index: number): string {
  const steps = Array.from({ length: 48 }, (_, step) => step);
  const name = `Ballast${String(index).padStart(2, '0')}`;
  return [
    `import { Behaviour } from '@three-studio/runtime';`,
    ``,
    BALLAST_REVISION,
    ``,
    `export default class ${name} extends Behaviour {`,
    `  total = 0;`,
    ``,
    `  onStart(): void {`,
    `    this.total = REVISION + ${steps.map((step) => `this.step${step}(${index + step})`).join(' + ')};`,
    `  }`,
    ...steps.flatMap((step) => [
      ``,
      `  step${step}(x: number): number {`,
      `    const a = Math.sin(x * ${(1 + step / 100).toFixed(2)} + ${index});`,
      `    return a * a + Math.cos(x * ${(0.5 + step / 200).toFixed(3)});`,
      `  }`,
    ]),
    `}`,
    ``,
  ].join('\n');
}

/** The ballast scripts' paths in the project, in order. */
export function ballastPaths(recipe: ScriptedRecipe = SCRIPTED): string[] {
  return Array.from({ length: recipe.ballast }, (_, index) =>
    [ASSETS_DIR, directoryOf('script'), `Ballast${String(index).padStart(2, '0')}.ts`].join('/'),
  );
}

/** A component running this script, with these values for its properties. */
function scriptOn(assetId: AssetId, props: Readonly<Record<string, string>> = {}): ComponentDoc {
  return { ...make('script'), assetId, props: { ...props } };
}

/** Writes the `scripted` recipe's project into `parent`, and answers its path. */
export async function writeScriptedProject(parent: string, recipe: ScriptedRecipe = SCRIPTED): Promise<string> {
  const project = await createProject(host, 'Scripted', parent);
  const scriptsDir = [ASSETS_DIR, directoryOf('script')].join('/');
  const sources = new Map<string, string>([
    [`${scriptsDir}/Director.ts`, DIRECTOR],
    [`${scriptsDir}/Spinner.ts`, SPINNER],
    [`${scriptsDir}/Keeper.ts`, KEEPER],
    ...ballastPaths(recipe).map((path, index): [string, string] => [path, ballastSource(index)]),
  ]);
  for (const [path, source] of sources) await writeFile(join(project.path, path), source, 'utf8');
  const heavyModel = modelPathIn('heavy.glb');
  await writeFile(join(project.path, heavyModel), writeGlb(texturesGlb(recipe.heavyImages)));
  const { manifest } = await project.listAssets();
  const script = (path: string): AssetId => assetAt(manifest, path).id;

  const field: RenderRecipe = { props: recipe.props, columns: 10 };
  const half = halfField(field);
  const directed = (): SceneDoc => {
    const scene = createEmptyScene();
    placeSun(scene, half);
    placeCamera(scene, half);
    placeProps(scene, field);
    place(scene, createEntity('Director', [scriptOn(script(`${scriptsDir}/Director.ts`))]));
    return scene;
  };

  const a = directed();
  for (const [index, path] of ballastPaths(recipe).entries()) {
    place(a, createEntity(`Ballast ${index}`, [scriptOn(script(path))]));
  }

  const loading = createEmptyScene();
  placeSun(loading, half);
  placeCamera(loading, half);
  const cube = { ...make('mesh'), geometry: boxOf(4, 4, 4) };
  place(loading, createEntity('Cube', [cube, scriptOn(script(`${scriptsDir}/Spinner.ts`))]));

  const start = (await project.createScene('A', serializeScene(registries, a))).scene.id;
  await project.createScene('B', serializeScene(registries, directed()));
  await project.createScene('Loading', serializeScene(registries, loading));
  const heavy = renderScene(recipe.heavy);
  placeModel(heavy, 'Images', assetAt(manifest, heavyModel).id);
  await project.createScene('Heavy', serializeScene(registries, heavy));
  const persistent = createEmptyScene();
  place(persistent, createEntity('Keeper', [scriptOn(script(`${scriptsDir}/Keeper.ts`))]));
  await project.createScene('Persistent', serializeScene(registries, persistent));
  // `A` starts the game, and the scene the project came with is not one of the five.
  await startOn(project, start);
  return project.path;
}

// ----------------------------------------------------------------- dynamics

export interface DynamicsRecipe {
  readonly boxes: number;
  /** Boxes per row. Divides `boxes`. */
  readonly columns: number;
}

/** A thousand boxes on a 40 × 25 grid. */
export const DYNAMICS: DynamicsRecipe = { boxes: 1000, columns: 40 };

const BOX_SPACING = 1.5;

/**
 * A few lines of arithmetic a frame and no call into the engine: what a
 * thousand scripts cost to run beside the bodies they ride, and nothing of
 * what an API call would add.
 */
const SPIN = [
  `import { Behaviour } from '@three-studio/runtime';`,
  ``,
  `export default class Spin extends Behaviour {`,
  `  angle = 0;`,
  ``,
  `  onUpdate(delta: number): void {`,
  `    this.angle = (this.angle + delta * 1.5) % (Math.PI * 2);`,
  `  }`,
  `}`,
  ``,
].join('\n');

/**
 * What the page's churn does, from a script, while the harness raises
 * `__perfChurn`: each frame the twenty oldest of a thousand crates destroyed
 * and as many placed in their slots, in the same grid as the page's. Read
 * against the page's churn, the difference is the façade's cost per spawn.
 * The grid's numbers are the scenario's `CRATES`.
 */
const SPAWNER = [
  `import { Behaviour, type Entity, type ScriptPropertyDef } from '@three-studio/runtime';`,
  ``,
  `const COUNT = 1000;`,
  `const COLUMNS = 40;`,
  `const ROWS = Math.ceil(COUNT / COLUMNS);`,
  `const SPACING = 1.5;`,
  `const PER_FRAME = 20;`,
  ``,
  `export default class Spawner extends Behaviour {`,
  `  static properties: Record<string, ScriptPropertyDef> = { crate: { type: 'asset', kind: 'prefab', label: 'Crate' } };`,
  ``,
  `  crate = '';`,
  `  private readonly crates: (Entity | null)[] = [];`,
  `  private next = 0;`,
  `  private readonly at = { x: 0, y: 20, z: 0 };`,
  ``,
  `  onUpdate(): void {`,
  `    if (Reflect.get(globalThis, '__perfChurn') !== true) return;`,
  `    for (let k = 0; k < PER_FRAME; k += 1) {`,
  `      const slot = this.next % COUNT;`,
  `      this.next += 1;`,
  `      this.crates[slot]?.destroy();`,
  `      this.at.x = ((slot % COLUMNS) - (COLUMNS - 1) / 2) * SPACING;`,
  `      this.at.z = (Math.floor(slot / COLUMNS) - (ROWS - 1) / 2) * SPACING;`,
  `      this.crates[slot] = this.world.instantiate(this.crate, { position: this.at });`,
  `    }`,
  `  }`,
  `}`,
  ``,
].join('\n');

/** A unit box that falls: its mesh, a dynamic Rigid Body, and the box Collider the mesh measures. */
function fallingBox(color: string): ComponentDoc[] {
  const mesh = meshOf(boxOf(1, 1, 1), color);
  return [mesh, make('rigidBody'), createComponentForEntity(registries, 'collider', [mesh])];
}

/**
 * The `dynamics` recipe's scene, in memory: a solid floor, a sun, a main
 * camera, the boxes resting on the floor, each running `spin`, and the
 * `Spawner`, given `crate` to instantiate. Resting from the first step, so
 * that they are asleep once Play has run two seconds.
 */
export function dynamicsScene(
  recipe: DynamicsRecipe,
  ids: { readonly spin: AssetId; readonly spawner: AssetId; readonly crate: AssetId },
): SceneDoc {
  const scene = createEmptyScene();
  const half = { x: (recipe.columns * BOX_SPACING) / 2, z: ((recipe.boxes / recipe.columns) * BOX_SPACING) / 2 };
  placeGround(scene, half, true);
  placeSun(scene, half);
  placeCamera(scene, half);
  place(scene, createEntity('Spawner', [scriptOn(ids.spawner, { crate: ids.crate })]));
  for (let i = 0; i < recipe.boxes; i += 1) {
    const box = place(scene, createEntity(`Box ${i}`, [...fallingBox('#3c7fb6'), scriptOn(ids.spin)]));
    box.entity.transform.position = [
      (i % recipe.columns) * BOX_SPACING - half.x + BOX_SPACING / 2,
      0.5,
      Math.floor(i / recipe.columns) * BOX_SPACING - half.z + BOX_SPACING / 2,
    ];
  }
  return scene;
}

/** What the scenario instantiates in the running world: a box that falls, with no script. */
function cratePrefab(): PrefabDoc {
  const scene = createEmptyScene();
  const crate = place(scene, createEntity('Crate', fallingBox('#b5813a')));
  return prefabFromEntities('Crate', scene, crate.entity.id);
}

/**
 * Writes the `dynamics` recipe's project into `parent`: its one scene,
 * `Dynamics`, its scripts and the `Crate` prefab. Answers its path and the
 * prefab's id, which the scenario hands the running world.
 */
export async function writeDynamicsProject(
  parent: string,
  recipe: DynamicsRecipe = DYNAMICS,
): Promise<{ path: string; crate: AssetId }> {
  const project = await createProject(host, 'Dynamics', parent);
  const spinPath = [ASSETS_DIR, directoryOf('script'), 'Spin.ts'].join('/');
  const spawnerPath = [ASSETS_DIR, directoryOf('script'), 'Spawner.ts'].join('/');
  await writeFile(join(project.path, spinPath), SPIN, 'utf8');
  await writeFile(join(project.path, spawnerPath), SPAWNER, 'utf8');
  const prefab = cratePrefab();
  const crate = prefab.id;
  await project.createDocument(prefabKind.id, 'Crate', writeDocument(registries, prefabKind, prefab), crate);
  const { manifest } = await project.listAssets();
  const ids = { spin: assetAt(manifest, spinPath).id, spawner: assetAt(manifest, spawnerPath).id, crate };
  const scene = serializeScene(registries, dynamicsScene(recipe, ids));
  const start = (await project.createScene('Dynamics', scene)).scene.id;
  // `Dynamics` starts the game, and the scene the project came with is not it.
  await startOn(project, start);
  return { path: project.path, crate };
}

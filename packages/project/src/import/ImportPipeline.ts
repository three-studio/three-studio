import { copyFile, mkdir, rename, rm, stat } from 'node:fs/promises';
import { basename, dirname, join, posix, relative, sep } from 'node:path';
import {
  ASSETS_DIR,
  ASSET_META_SUFFIX,
  assertDefined,
  assetDisplayName,
  createAssetId,
  createId,
  formatDiagnostics,
  importerForFile,
  type AssetEntry,
  type CoreRegistries,
  type ImportPlanItem,
  type StagedFile,
} from '@three-studio/core';
import { resolveInside } from '../paths';
import { AssetError, toPosix, uniqueFileName, uniqueFolderName } from '../assets/assetFiles';
import { newAssetMeta, writeAssetMeta } from '../assets/assetScan';

/**
 * The suffix a file wears while it is being copied in.
 *
 * No importer claims `.importing`, so a scan walks straight past one: a copy
 * interrupted half way is never adopted as an asset, which is the failure worth
 * designing against. A truncated model with a sidecar of its own looks exactly
 * like a real asset, and the only symptom is a mesh that will not load.
 */
const STAGING_SUFFIX = '.importing';

/** A staged file plus what only the project needs to know about it. */
export interface StagedSource extends StagedFile {
  hash: string;
}

/**
 * Copies one staged file into the project and writes its sidecar.
 *
 * The steps are the same for every format — where it lands, what it is called
 * when something is already called that, which side files come with it, what
 * goes in the sidecar — so they are written once here, and the parts that do
 * differ are asked of the file's importer.
 *
 * Nothing here runs until the author has confirmed the import. Up to that
 * point the session holds paths and settings and the project is untouched.
 */
export class ImportPipeline {
  constructor(
    private readonly registries: CoreRegistries,
    private readonly projectPath: string,
  ) {}

  async run(source: StagedSource, item: ImportPlanItem): Promise<AssetEntry> {
    const importer = importerForFile(this.registries, source.fileName);
    if (importer === undefined) {
      throw new AssetError(`Nothing imports ${source.fileName}.`);
    }

    // The plan is whatever the renderer sent, and this is where it becomes the
    // settings of a real asset. Decoded by the kind of the importer that
    // claimed the *source*, so the kind in the sidecar is the file's rather
    // than the plan's: a `.fbx` whose plan said `texture` is refused, never
    // written as one — and before anything of it reaches the project.
    const kind = assertDefined(this.registries.assetKinds.get(importer.kind), `the "${importer.kind}" asset kind`);
    const settings = kind.decode(item.settings, ['settings']);
    if (!settings.ok) {
      throw new AssetError(formatDiagnostics(`The settings for ${item.fileName} were refused:`, settings.diagnostics));
    }

    const base = posix.join(ASSETS_DIR, item.folder || importer.directory);

    // A model that brings files with it gets a folder of its own. They are
    // named from inside the model — `scene.bin`, `material.mtl` — so two
    // imports dropped side by side would overwrite each other's, and renaming
    // them is not an option: the reference is in the file.
    const companions = source.companions;
    const directory =
      companions.length === 0
        ? base
        : posix.join(
            base,
            await uniqueFolderName(this.projectPath, base, assetDisplayName(this.registries, item.fileName)),
          );
    await mkdir(resolveInside(this.projectPath, directory), { recursive: true });

    const unique =
      companions.length === 0
        ? await uniqueFileName(this.projectPath, directory, item.fileName)
        : item.fileName;
    const relativePath = posix.join(directory, unique);
    // The destination name comes from a file the author chose, so it goes
    // through the same guard as everything else.
    const destination = resolveInside(this.projectPath, relativePath);
    const staging = join(
      dirname(destination),
      `.${basename(destination)}.${createId()}${STAGING_SUFFIX}`,
    );

    const meta = newAssetMeta(this.registries, importer.kind, createAssetId(), source.hash, settings.value);

    try {
      await copyFile(source.sourcePath, staging);
      // The sidecar before the asset, deliberately. Interrupted between the
      // two, this leaves a sidecar with no asset — which the next scan deletes
      // — rather than an asset with no sidecar, which the next scan would adopt
      // under a *new* id. The second is worse: the file is half a model, and it
      // now looks like a first-class one.
      await writeAssetMeta(destination, meta);
      await rename(staging, destination);
    } catch (cause) {
      await rm(staging, { force: true });
      await rm(`${destination}${ASSET_META_SUFFIX}`, { force: true });
      throw cause;
    }

    await this.copyCompanions(source, directory, companions);

    const info = await stat(destination);
    return {
      id: meta.id,
      name: assetDisplayName(this.registries, unique),
      kind: importer.kind,
      path: relativePath,
      folder: toPosix(
        relative(join(this.projectPath, ASSETS_DIR), destination).split(sep).slice(0, -1).join(sep),
      ),
      sizeBytes: info.size,
      modifiedAt: info.mtimeMs,
      importedAt: meta.importedAt,
      hash: meta.hash,
      settings: meta.settings,
      // Built by the scan that follows an import, not here: this runs inside a
      // loop the dialog is waiting on, and decoding an 8192-square photograph
      // is half a second the author would spend staring at a spinner. It is a
      // `stat` away from being right, and nothing loads the asset in between.
      importedPath: null,
    };
  }

  private async copyCompanions(
    source: StagedSource,
    directory: string,
    companions: readonly string[],
  ): Promise<void> {
    for (const companion of companions) {
      // Each one keeps the sub-path the model refers to it by, and still has to
      // prove it stayed inside the project.
      const target = resolveInside(this.projectPath, posix.join(directory, toPosix(companion)));
      // And the source has to prove it stayed beside the model. A target inside
      // the project was never enough: `../../.ssh/id_rsa` beside a download
      // lands inside the project perfectly well, and is then shipped by the
      // next export as one of the model's files.
      const from = resolveInside(dirname(source.sourcePath), companion);
      try {
        await mkdir(dirname(target), { recursive: true });
        await copyFile(from, target);
      } catch {
        // Named but missing beside the source. The loader reports it, in terms
        // the author can act on.
      }
    }
  }
}

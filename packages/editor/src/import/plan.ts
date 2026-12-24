import type { AssetKindDefinition, AssetSettings, CoreRegistries, ImportPlanItem, StagedFile } from '@three-studio/core';

/** One line of the dialog: a staged file, and what the author has decided. */
export interface ImportRow {
  file: StagedFile;
  included: boolean;
  /** `null` when nothing imports the file, and there is nothing to decide. */
  settings: AssetSettings | null;
}

/**
 * A file with no importer cannot be included, and one the project already has
 * byte for byte starts excluded — importing it again is allowed, but it should
 * be a decision rather than the default.
 */
export function createRows(files: readonly StagedFile[]): ImportRow[] {
  return files.map((file) => ({
    file,
    included: file.importerId !== null && file.conflict?.kind !== 'duplicate',
    settings: file.settings,
  }));
}

/**
 * What the commit is asked to do.
 *
 * Pure, and the only thing that crosses to the main process: everything the
 * dialog knows that is not in here — the previews, the probes, the rows that
 * were unticked — stops at the boundary.
 */
export function buildImportPlan(rows: readonly ImportRow[], folder: string): ImportPlanItem[] {
  return rows.flatMap(({ file, included, settings }) =>
    included && settings !== null && file.importerId !== null ? [{ fileId: file.id, folder, fileName: file.fileName, settings }] : [],
  );
}

/**
 * Copies one row's settings onto every row of the same format.
 *
 * "Apply to all" means all of a kind, not all of everything: forty textures
 * dropped together usually want one answer, and the FBX beside them does not
 * even have the same fields. Matching on the importer rather than on the asset
 * kind is what keeps an OBJ's settings off an FBX.
 */
export function applySettingsToKin(
  kinds: CoreRegistries['assetKinds'],
  rows: readonly ImportRow[],
  sourceId: string,
): ImportRow[] {
  const source = rows.find((row) => row.file.id === sourceId);
  const settings = source?.settings;
  if (!source || settings == null) return [...rows];
  const kind = kinds.get(settings.kind);
  if (kind === undefined) return [...rows];

  return rows.map((row) => {
    if (row.file.id === sourceId || row.file.importerId !== source.file.importerId || row.settings === null) return row;
    return { ...row, settings: withOwnFacts(kind, settings, row.settings) };
  });
}

/** `source`'s settings, but what only `target`'s file says (`fromFile`), which no "apply to all" may overwrite. */
function withOwnFacts(kind: AssetKindDefinition, source: AssetSettings, target: AssetSettings): AssetSettings {
  const own = Object.entries(target).filter(([name]) => kind.settings[name]?.fromFile === true);
  const applied = kind.decode({ ...source, ...Object.fromEntries(own) }, []);
  return applied.ok ? applied.value : target;
}

/** Back to what the session staged, which is the only defaults that saw the file. */
export function resetRow(rows: readonly ImportRow[], id: string): ImportRow[] {
  return rows.map((row) =>
    row.file.id === id
      ? { ...row, settings: row.file.settings }
      : row,
  );
}

export function updateRowSettings(
  rows: readonly ImportRow[],
  id: string,
  settings: AssetSettings,
): ImportRow[] {
  return rows.map((row) => (row.file.id === id ? { ...row, settings } : row));
}

export interface ImportSummary {
  included: number;
  importable: number;
  unsupported: number;
  duplicates: number;
}

export function summarise(rows: readonly ImportRow[]): ImportSummary {
  return {
    included: rows.filter((row) => row.included).length,
    importable: rows.filter((row) => row.file.importerId !== null).length,
    unsupported: rows.filter((row) => row.file.importerId === null).length,
    duplicates: rows.filter((row) => row.file.conflict?.kind === 'duplicate').length,
  };
}

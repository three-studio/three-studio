import {
  type AssetEntry,
  type AssetUsage,
  type CoreRegistries,
  createAssetId,
  createPhysicsMaterial,
  findAssetUsage,
  fixedId,
  FORBIDDEN_FILE_NAME_CHARS,
  isUsed,
  physicsMaterialKind,
  type SceneDoc,
  totalUses,
} from '@three-studio/core';
import { SCRIPT_CHANNELS, callHost } from '@three-studio/host-api';
import { defineCommand, type Command, type EditorContext } from './command';
import { ipcErrorMessage } from './ipcError';
import type { AssetsService } from '../services/assets';
import type { ViewportServices } from '../viewport/viewportServices';

/**
 * Deletes an asset, after saying what it would take with it.
 *
 * The file leaves the project and no amount of Cmd+Z brings it back, so this is
 * the one operation that has to ask. Unity refuses outright when something
 * references an asset; asking instead is the middle ground — sometimes deleting
 * a used asset is exactly the intent, and an editor that only says no makes you
 * go around it in Finder.
 *
 * Not exported, for the reason `revealAsset` is not: one door.
 */
async function removeAsset(registries: CoreRegistries, services: ViewportServices, asset: AssetEntry): Promise<void> {
  const { assets, dialogs, notifications, documents } = services;
  const scene = documents.content();
  const usage = findAssetUsage(registries, asset.id, scene, assets.store.getState().libraries);

  const details = describe(registries, assets, scene, usage);
  const confirmed = await dialogs.askToConfirm({
    title: `Delete "${asset.name}"?`,
    message: isUsed(usage)
      ? `${totalUses(usage)} thing${totalUses(usage) === 1 ? '' : 's'} in this project use it. They will keep the reference and show nothing.`
      : 'Nothing in the open scene uses it. Other scenes have not been read, so this is about what is loaded now.',
    details,
    confirmLabel: 'Delete',
    destructive: true,
  });
  if (!confirmed) return;

  await assets.remove(asset.path);
  notifications.push({ kind: 'success', title: `Deleted "${asset.name}"` });
}

/*
 * The three folder gestures below stay functions, and the reason is structural
 * rather than a matter of taste.
 *
 * `Command.run` re-checks `can()` and returns early when it refuses. A refusal
 * has no value to hand back, so `run` cannot return one — and all three of these
 * return something a caller depends on: `DestinationBrowser` navigates into the
 * folder that was created (whose name may have been suffixed on collision),
 * follows the one that was renamed, and leaves the one that was deleted. Making
 * them commands would either drop that or force `run` to return `unknown` for
 * every command in the editor to serve one caller.
 *
 * So the line "no gesture called from React without going through the registry"
 * has an edge, and this is where it is: **a gesture whose result a caller reads
 * is a function call, not a command**. A command is something a person asked
 * for, dispatched by a menu, a key or a palette — none of which is in a position
 * to do anything with a return value. Creating a folder is both: `newFolder`
 * below is the command, which calls the function and drops its answer.
 */

/** Everything under a folder, itself included. */
function subtreeOf(store: AssetsService, path: string): { assets: AssetEntry[]; folders: string[] } {
  const manifest = store.store.getState().manifest;
  const prefix = `${path}/`;
  return {
    assets: manifest.assets.filter(
      (asset) => asset.folder === path || asset.folder.startsWith(prefix),
    ),
    folders: manifest.folders.filter((folder) => folder.startsWith(prefix)),
  };
}

/**
 * Renames a folder, asking first when it is not empty.
 *
 * The assets themselves are safe — an id lives in the sidecar beside its file
 * and the whole directory moves at once — but anything that wrote the path down
 * outside the editor is not, and the author is the only one who knows whether
 * something did.
 */
export async function renameFolder(services: ViewportServices, path: string): Promise<string | null> {
  const { assets: store, dialogs, notifications } = services;
  const current = path.split('/').pop() ?? path;

  const name = await dialogs.askForText({
    title: `Rename "${current}"`,
    label: 'Name',
    defaultValue: current,
    confirmLabel: 'Rename',
    validate: (value) =>
      value.trim() === ''
        ? 'A folder needs a name.'
        : FORBIDDEN_FILE_NAME_CHARS.test(value)
          ? 'A folder name cannot contain / \\ : * ? " < > | or a control character'
          : null,
  });
  if (name === null || name.trim() === current) return null;

  const { assets } = subtreeOf(store, path);
  if (assets.length > 0) {
    const confirmed = await dialogs.askToConfirm({
      title: `Rename "${current}"?`,
      message: `It holds ${assets.length} asset${assets.length === 1 ? '' : 's'}. Scenes reference assets by id, not by path, so none of them break — but anything outside the editor pointing at these files will.`,
      details: assets.slice(0, 12).map((asset) => `${asset.kind} · ${asset.name}`),
      confirmLabel: 'Rename',
    });
    if (!confirmed) return null;
  }

  const renamed = await store.renameFolder(path, name.trim());
  if (renamed === null) return null;
  notifications.push({ kind: 'success', title: `Renamed to "${renamed.split('/').pop()}"` });
  return renamed;
}

/**
 * Deletes a folder, and only ever an empty one.
 *
 * Deleting assets destroys the ids every scene reference is made of, so a
 * folder with anything in it is emptied first, one asset at a time, where
 * `deleteAsset` can report what each one would take with it.
 */
export async function deleteFolder(services: ViewportServices, path: string): Promise<boolean> {
  const { assets: store, dialogs, notifications } = services;
  const name = path.split('/').pop() ?? path;
  const { assets, folders } = subtreeOf(store, path);

  if (assets.length > 0 || folders.length > 0) {
    const holds = [
      assets.length > 0 && `${assets.length} asset${assets.length === 1 ? '' : 's'}`,
      folders.length > 0 && `${folders.length} folder${folders.length === 1 ? '' : 's'}`,
    ].filter((part): part is string => part !== false);

    await dialogs.askToConfirm({
      title: `"${name}" is not empty`,
      message: `It holds ${holds.join(' and ')}. Only an empty folder can be deleted here — delete what is inside first, so each asset can tell you what it would take with it.`,
      details: [
        ...folders.slice(0, 6).map((folder) => `Folder · ${folder.split('/').pop()}`),
        ...assets.slice(0, 12).map((asset) => `${asset.kind} · ${asset.name}`),
      ],
      confirmLabel: 'OK',
    });
    return false;
  }

  const confirmed = await dialogs.askToConfirm({
    title: `Delete "${name}"?`,
    message: 'The folder is empty, so nothing is lost.',
    confirmLabel: 'Delete',
    destructive: true,
  });
  if (!confirmed) return false;

  await store.removeFolder(path);
  if (store.store.getState().manifest.folders.includes(path)) return false;
  notifications.push({ kind: 'success', title: `Deleted "${name}"` });
  return true;
}

/**
 * Creates a folder inside `parent`, returning the path it actually got.
 *
 * Returns the created path rather than the requested one because the name is
 * suffixed on collision — navigating into what was asked for lands nowhere.
 */
export async function createFolder(services: ViewportServices, parent: string): Promise<string | null> {
  const name = await services.dialogs.askForText({
    title: 'New Folder',
    label: 'Name',
    defaultValue: 'New Folder',
    confirmLabel: 'Create',
    validate: (value) =>
      value.trim() === ''
        ? 'A folder needs a name.'
        : FORBIDDEN_FILE_NAME_CHARS.test(value)
          ? 'A folder name cannot contain / \\ : * ? " < > | or a control character'
          : null,
  });
  if (name === null) return null;

  const wanted = parent === '' ? name.trim() : `${parent}/${name.trim()}`;
  return services.assets.createFolder(wanted);
}

/**
 * A tile's or a row's folder button: the asset's file, in the file manager.
 *
 * The buttons used to call the bridge with `void`, so the main process's
 * refusal of a file moved away outside the editor went nowhere a person could
 * see — and the file manager says nothing about it either.
 */
export async function showAssetFile(services: ViewportServices, path: string): Promise<void> {
  try {
    await services.host.assets.revealInFileManager(path);
  } catch (cause) {
    services.notifications.push({
      kind: 'error',
      title: 'Could not show the file',
      description: ipcErrorMessage(cause),
    });
  }
}

/** One readable line per user, capped for the objects and for each kind of document: a wall of ids helps nobody decide. */
function describe(registries: CoreRegistries, assets: AssetsService, scene: SceneDoc, usage: AssetUsage): string[] {
  const lines = usage.entities.slice(0, 12).map((id) => `Object · ${scene.entities.get(id)?.name ?? id}`);
  for (const { id: kind, label } of registries.assetKinds.values()) {
    const ofKind = usage.documents.filter((document) => document.kind === kind);
    lines.push(...ofKind.slice(0, 6).map(({ assetId }) => `${label} · ${assets.byId(assetId)?.name ?? assetId}`));
  }
  // Never truncated, because there is only ever one of it — and because it is
  // the use nothing in the viewport points at: an entity that loses a texture
  // looks wrong, a scene that loses its sky looks like a different scene.
  if (usage.environment) lines.push(`Environment · ${scene.name}`);

  // A line each, so what the lines do not say is what was left out.
  const hidden = totalUses(usage) - lines.length;
  if (hidden > 0) lines.push(`…and ${hidden} more`);

  return lines;
}

/*
 * The asset gestures that are commands, declared beside the gestures themselves:
 * the two an asset is the target of, then the three that make something in the
 * folder the Project panel has open.
 *
 * **The first two remove no divergence, and that is worth saying plainly.** The
 * Edit and scene-file families each found callers guarding in their own words
 * and getting it wrong; here the three call sites already went through one
 * function and asked nothing. What a command buys is that a gesture with an id,
 * a label and a verdict is one the command palette can list and a script can
 * name.
 *
 * **`revealAsset` brings a panel forward, and that is not what Play once did.**
 * Play reached into the dock *as a side effect* of starting the game. Here,
 * putting the Project panel in front **is** the gesture: "show me this asset"
 * with the panel left behind whatever is on top of it has not happened.
 */

/** The asset this context names, or `undefined` if it names none or it is gone. */
function target(ctx: EditorContext) {
  return ctx.assetId === undefined ? undefined : ctx.services.assets.byId(ctx.assetId);
}

export const revealAsset = defineCommand({
  id: fixedId('command', 'revealAsset'),
  label: (ctx) => {
    const asset = target(ctx);
    return asset ? `Reveal "${asset.name}" in Project` : 'Reveal in Project';
  },
  can: (ctx) => target(ctx) !== undefined,
  /*
   * The assets service, and nothing else. There were once two ways to reveal an asset
   * and each did half the job: a gesture here cleared the folder and the
   * filters and brought the panel forward without ever setting `revealed`, so
   * nothing was highlighted, while the prefab buttons called the store's `reveal`
   * and left the Project tab behind whatever was in front of it. There is one
   * now, and the panel coming forward is `shell/panelFocus.ts` reacting to it.
   */
  run: (ctx) => {
    if (ctx.assetId !== undefined) ctx.services.assets.reveal(ctx.assetId);
  },
});

export const deleteAsset = defineCommand({
  id: fixedId('command', 'deleteAsset'),
  label: (ctx) => {
    const asset = target(ctx);
    return asset ? `Delete "${asset.name}"` : 'Delete Asset';
  },
  /**
   * Only that the asset is still there. Being *used* is not a refusal — the
   * gesture says what it would take with it and lets the author decide, which
   * is the whole argument in `deleteAsset` above.
   */
  can: (ctx) => target(ctx) !== undefined,
  run: async (ctx) => {
    const asset = target(ctx);
    if (asset) await removeAsset(ctx.registries, ctx.services, asset);
  },
});

/**
 * The folder the Project panel has open: where the commands below make what they
 * make, as an import lands there. `''`, the top, is Automatic for a file: its
 * kind's own folder.
 */
function openFolder(ctx: EditorContext): string {
  return ctx.services.assets.store.getState().folder;
}

/*
 * None writes the scene, so Play refuses none of them.
 */

export const newFolder = defineCommand({
  id: fixedId('command', 'newFolder'),
  label: () => 'New Folder',
  can: () => true,
  run: async (ctx) => {
    await createFolder(ctx.services, openFolder(ctx));
  },
});

export const newScript = defineCommand({
  id: fixedId('command', 'newScript'),
  label: () => 'New Script',
  can: () => true,
  run: async (ctx) => {
    const folder = openFolder(ctx);
    const name = await ctx.services.dialogs.askForText({
      title: 'New Script',
      label: 'Class name',
      defaultValue: 'NewScript',
      confirmLabel: 'Create',
      validate: (value) =>
        /^[A-Za-z_][A-Za-z0-9_]*$/.test(value.trim())
          ? null
          : 'A script name becomes a class name: letters, digits and underscores only.',
    });
    if (!name) return;
    try {
      await callHost(ctx.services.host, SCRIPT_CHANNELS.create, name, folder);
    } catch (cause) {
      console.error('[scripts] could not create the script:', cause);
    }
  },
});

export const newPhysicsMaterial = defineCommand({
  id: fixedId('command', 'newPhysicsMaterial'),
  label: () => 'New Physics Material',
  can: () => true,
  run: async (ctx) => {
    const { assets, dialogs } = ctx.services;
    const folder = openFolder(ctx);
    const name = await dialogs.askForText({
      title: 'New Physics Material',
      label: 'Name',
      defaultValue: 'Physics Material',
      confirmLabel: 'Create',
    });
    if (!name) return;
    try {
      assets.reveal(await assets.createDocument(physicsMaterialKind, name, createPhysicsMaterial(), createAssetId(), folder));
    } catch (cause) {
      console.error('[assets] could not create the physics material:', cause);
    }
  },
});

export const ASSET_COMMANDS: readonly Command[] = [
  revealAsset,
  deleteAsset,
  newFolder,
  newScript,
  newPhysicsMaterial,
];

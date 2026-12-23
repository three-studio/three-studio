import { AssetError } from '../assets/assetFiles';
import { compileScripts } from '../scripts/scripts';
import type { AssetKindBackend } from './kindBackend';

/**
 * A script: a build has no TypeScript in it, so every one of them ships compiled
 * into one module, a shared helper that no scene names among them.
 */
export const scriptBackend: AssetKindBackend = {
  id: 'script',

  async bundle(projectPath, assets, purpose) {
    if (assets.length === 0) return null;
    const { code, errors } = await compileScripts(projectPath, assets, purpose);
    if (errors.length > 0) throw new AssetError(`Scripts did not compile:\n${errors.join('\n')}`);
    return { fileName: 'scripts.mjs', text: code };
  },
};

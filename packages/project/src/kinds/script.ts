import { compileScripts } from '../scripts/compiler';
import { BundleRefused, type AssetKindBackend } from './kindBackend';

/**
 * A script: a build has no TypeScript in it, so every one of them ships compiled
 * into one file, a shared helper that no scene names among them.
 */
export const scriptBackend: AssetKindBackend = {
  id: 'script',

  async bundle(projectPath, assets, purpose) {
    if (assets.length === 0) return null;
    const { code, errors, warnings } = await compileScripts(projectPath, assets, purpose);
    if (errors.length > 0) throw new BundleRefused('Scripts did not compile', errors);
    return { fileName: 'scripts.js', text: code, warnings };
  },
};

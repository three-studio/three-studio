import { fileURLToPath } from 'node:url';
import { runnerImport, type Plugin } from 'vite';
import { isRecord } from '../../packages/core/src/conform.ts';
import { threeWebgpuAlias, workspaceAliases } from '../../workspace-aliases';

/** Writes `modules.json` beside the player's page: what each of its modules brings, and the files it is. */
export function playerModules(): Plugin {
  return {
    name: 'player-modules',
    async generateBundle(_options, bundle) {
      // By Vite's runner: activating a module takes the repository's sources,
      // which a config cannot import — Node would look for them in `dist/`.
      const { module } = await runnerImport<unknown>(fileURLToPath(new URL('./modulesJson.ts', import.meta.url)), {
        resolve: { alias: [...workspaceAliases, threeWebgpuAlias] },
        logLevel: 'warn',
      });
      const modulesJson = isRecord(module) ? module['modulesJson'] : undefined;
      if (typeof modulesJson !== 'function') throw new Error('tools/player/modulesJson.ts exports no modulesJson.');
      const source: unknown = modulesJson(Object.values(bundle).filter((output) => output.type === 'chunk'));
      if (typeof source !== 'string') throw new Error('modulesJson gave no text.');
      this.emitFile({ type: 'asset', fileName: 'modules.json', source });
    },
  };
}

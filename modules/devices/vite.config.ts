import { defineConfig } from 'vite';
import { workspaceAliases } from '../../workspace-aliases';

/*
 * The device client, the module's `player` part, built by the module.
 *
 * Beside the module's other parts, never in the player's folder: that one is
 * what an export copies, and a game someone publishes must not carry a script
 * that reports to an editor. The device server adds this one to the pages it
 * serves, in memory.
 *
 * One classic script, without a chunk or a global of its own: the server puts
 * it first in `<head>`, where it runs before the player's deferred module and
 * hears everything the player says. `es2020`, since a phone's browser may be
 * older than the desktop's that the player targets, and this script has to
 * run wherever the page at least loads.
 */
export default defineConfig({
  resolve: {
    alias: [...workspaceAliases],
  },
  build: {
    outDir: 'dist',
    // It holds the package's other parts too, once `build:packages` has run.
    emptyOutDir: false,
    target: 'es2020',
    rollupOptions: {
      input: 'src/player/index.ts',
      output: {
        format: 'iife',
        entryFileNames: 'client.js',
        inlineDynamicImports: true,
      },
    },
  },
});

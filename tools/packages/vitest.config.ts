import { defineConfig } from 'vitest/config';
import { workspaceAliases } from '../../workspace-aliases';

/*
 * The packages checked from outside, which `npm run check:packages` runs and
 * `npm test` does not: it builds them all and installs them with npm.
 */
export default defineConfig({
  // For the check itself, which borrows the performance harness' Chrome: what it checks finds none of these.
  resolve: { alias: workspaceAliases },
  test: {
    include: ['tools/packages/check.ts'],
    environment: 'node',
    globalSetup: './test/temporaryFolder.ts',
    // The first install downloads three, sharp and the rest: more than a minute.
    hookTimeout: 10 * 60_000,
    testTimeout: 2 * 60_000,
  },
});

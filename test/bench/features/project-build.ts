import type { Feature } from '../feature';

/** The export of a project: a dialog in the window, the work in the main process. */
export const projectBuild: Feature = {
  id: 'project-build',
  registers: [],
  sources: [
    'packages/editor/src/commands/exportCommands.ts',
    'packages/editor/src/shell/PackageDialog.tsx',
    'packages/host-api/src/buildSize.ts',
  ],
  needs: [],
};

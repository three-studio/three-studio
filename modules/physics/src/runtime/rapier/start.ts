import RAPIER from '@dimforge/rapier3d-compat';

/**
 * Rapier is WebAssembly and must be initialised before any API is touched. The
 * `-compat` build inlines the module, so there is no extra file to serve.
 */
export function startSolver(): Promise<void> {
  return RAPIER.init();
}

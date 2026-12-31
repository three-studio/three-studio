import type { SystemContext } from '@three-studio/runtime';
import { systemContext } from '../../../packages/runtime/test/binders';
import { batches } from '../src/runtime/batches';
import { materials } from '../src/runtime/materials';

/** What a system mounted with no binder is handed, with the two drawings the module's own systems ask. */
export function drawnContext(...given: Parameters<typeof systemContext>): SystemContext {
  const ctx = systemContext(...given);
  for (const drawing of [materials, batches]) drawing.create(ctx);
  return ctx;
}

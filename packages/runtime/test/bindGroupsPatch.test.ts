import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

/**
 * three 0.185 keeps a bind group it has destroyed in two places that nothing
 * ever empties, and through its nodes each one keeps the light it lit with,
 * the light's shadow and the shadow's camera:
 *
 * - the set each texture keeps of the bind groups that sample it, which only
 *   the texture's own dispose clears — and the `DFG_LUT` every PBR material
 *   samples is a module's constant, never disposed;
 * - `NodeBuilder`'s cache of shared bind groups (a scene's light uniforms),
 *   one map per render context, keyed by the uniforms' node ids: a scene's
 *   lights are new nodes, so every scene a window ever drew left an entry.
 *
 * The editor switching scenes in place, ten times between two scenes of a
 * hundred props, kept 1.4 MB of the scenes it left; patched, what grows is the
 * engine's compiled code. A game switching scenes in its one world kept them
 * too. `patches/three+0.185.1.patch` drops a destroyed bind group from both.
 *
 * Asserted against the installed build, which is what `three/webgpu` resolves
 * to, as the FBXLoader patch is: what breaks is the patch silently not being
 * applied, after an install without the `postinstall` or a version that moves
 * the lines.
 */
describe('the bind groups patch', () => {
  const require = createRequire(import.meta.url);
  const source = readFileSync(require.resolve('three/webgpu'), 'utf8');

  it("drops a destroyed bind group from the set of each texture it sampled", () => {
    expect(source).toContain('sampledData.bindGroups.delete( bindGroup )');
  });

  it("drops a destroyed shared bind group from NodeBuilder's cache", () => {
    expect(source).toContain('bindGroup.sharedIn = { groups: bindingGroupsCache, key: cacheKey };');
    expect(source).toContain('shared.groups.delete( shared.key )');
  });
});

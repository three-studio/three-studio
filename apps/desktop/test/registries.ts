import {
  ASSET_META_VERSION,
  activateCore,
  assertDefined,
  createCoreRegistries,
  type AssetKind,
  type CoreRegistries,
} from '@three-studio/core';

/**
 * The desktop main's registries with the kernel's built-ins in them, as its
 * composition root makes them: core alone.
 *
 * A test file holds one at its top and hands it to whatever it decodes, exports
 * or writes. A test that registers something of its own makes registries of its
 * own, so what it adds reaches no other test.
 */
export function builtInRegistries(): CoreRegistries {
  const registries = createCoreRegistries();
  activateCore(registries);
  return registries;
}

/**
 * A sidecar's text as this build writes one, for a test that puts an asset in
 * place by hand: the kind's defaults, with `settings` laid over them.
 */
export function sidecarText(id: string, kind: AssetKind, settings: Readonly<Record<string, unknown>> = {}): string {
  const definition = assertDefined(builtInRegistries().assetKinds.get(kind), `the "${kind}" asset kind`);
  return JSON.stringify({
    version: ASSET_META_VERSION,
    id,
    kind,
    kindVersion: definition.version,
    importedAt: 1,
    hash: 'h',
    settings: { ...definition.create(), ...settings },
  });
}

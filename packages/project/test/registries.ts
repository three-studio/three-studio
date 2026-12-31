import { ASSET_META_VERSION, activateCore, assertDefined, type AssetKind } from '@three-studio/core';
import { activateBackend, createBackendRegistries, type BackendRegistries } from '../src/backend/registries';

/** The backend's registries, filled as a root fills them, for whatever a test reads or writes. */
export function builtInRegistries(): BackendRegistries {
  const registries = createBackendRegistries();
  activateCore(registries);
  activateBackend(registries);
  return registries;
}

/**
 * A sidecar's text as this build writes one, for a test that puts an asset in
 * place by hand: the kind's defaults, with `settings` laid over them. `using`
 * is for a kind of the samples', which the kernel's registries do not hold.
 */
export function sidecarText(
  id: string,
  kind: AssetKind,
  settings: Readonly<Record<string, unknown>> = {},
  using: BackendRegistries = builtInRegistries(),
): string {
  const definition = assertDefined(using.assetKinds.get(kind), `the "${kind}" asset kind`);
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

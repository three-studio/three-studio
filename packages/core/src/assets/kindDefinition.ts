import { isRecord } from '../conform';
import { invalid, shown, type DecodePath, type Decoded } from '../decoded';
import { planFields, type Infer, type Schema } from '../fieldSchema';
import type { AssetKind, AssetSettings } from './kind';
import type { LibraryFormat } from './library';

/*
 * An asset kind, defined once and registered by its owner's core part.
 *
 * A kind's settings used to be said four times: an interface, an importer's
 * defaults, an importer's rows for the import dialog, and a hand-written
 * decoder in two places — the bridge's, and `conformAssetSettings`'s fill of a
 * sidecar from the defaults. A kind is now its schema, as a component type is:
 * the type is inferred from it, and the defaults, the decoder and the dialog's
 * rows are derived.
 */

/**
 * `D` is a library kind's document, `R` the registries it is read with (see
 * `LibraryFormat`): `registries.ts` holds every kind as one read with its own.
 */
export interface AssetKindDefinition<S = AssetSettings, D = unknown, R = unknown> {
  readonly id: AssetKind;
  /**
   * Moves when its settings' fields do. A sidecar records it, and one written
   * at another version is refused, named, rather than read as this one.
   */
  readonly version: number;
  /** 'Physics material': a row's Type, a dialog's format. */
  readonly label: string;
  /** 'Physics materials': a filter, a line of the export's report. */
  readonly plural: string;
  /** Where it stands among the kinds, lowest first, in tens: those filters, that report, what `check` reads. */
  readonly order: number;
  /** Its settings' fields, beside the `kind` every settings value carries. */
  readonly settings: Schema;
  /** Its settings at their defaults: a new object each time. */
  create(): S;
  /** A sidecar's settings: its `kind` this one's, every field decoded, strictly. */
  decode(value: unknown, path: DecodePath): Decoded<S>;
  /** Set for a library kind: how its documents are filed. */
  readonly library?: LibraryFormat<D, R>;
}

/**
 * A kind, from its settings' schema. Throws on a schema that contradicts
 * itself, as `planFields` does: found the first time its file is loaded.
 *
 * Its `AssetKinds` line is written beside it, from the same schema constant —
 * never from the definition, which would type the map from itself.
 */
export function defineAssetKind<const K extends AssetKind, const S extends Schema, D = never, R = unknown>(spec: {
  readonly id: K;
  readonly version: number;
  readonly label: string;
  readonly plural: string;
  readonly order: number;
  readonly settings: S;
  readonly library?: LibraryFormat<D, R>;
}): AssetKindDefinition<{ readonly kind: K } & Infer<S>, D, R> {
  const plan = planFields(spec.settings);
  return {
    ...(spec.library === undefined ? {} : { library: spec.library }),
    id: spec.id,
    version: spec.version,
    label: spec.label,
    plural: spec.plural,
    order: spec.order,
    settings: spec.settings,
    create: () => ({ kind: spec.id, ...structuredClone(plan.defaults) }),
    decode: (value, path) => {
      if (!isRecord(value)) return { ok: false, diagnostics: [invalid(path, 'an object', value)] };
      const { kind, ...fields } = value;
      if (kind !== spec.id) {
        return {
          ok: false,
          diagnostics: [{ code: 'variant.unknown', message: `expected ${shown(spec.id)}, found ${shown(kind)}`, path: [...path, 'kind'] }],
        };
      }
      const decoded = plan.decode(fields, path);
      return decoded.ok ? { ok: true, value: { kind: spec.id, ...decoded.value } } : decoded;
    },
  };
}

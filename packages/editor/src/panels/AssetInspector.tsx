import { formatDiagnostics, type AssetEntry, type AssetSettings, type Schema } from '@three-studio/core';
import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { useStore } from 'zustand';
import { assetKindContribution, GENERIC_ASSET_ICON, type AssetKindView } from '../assets/kindView';
import type { PreviewFacts } from '../import/preview/facts';
import type { PreviewSurface } from '../import/preview/PreviewSurface';
import { SettingsPane, settingsSignature } from '../import/settingsPane';
import {
  applyAssetSettings,
  documentValues,
  editAssetValue,
  settingsChanged,
  showsSettings,
} from '../inspector/AssetInspector';
import { assetFieldBundle, type AssetFieldActions } from '../inspector/assetField';
import { deriveRows } from '../inspector/derivePane';
import { SchemaPane } from '../inspector/schemaPane';
import { useRegistries } from '../registriesContext';
import { selectLibraries } from '../services/assets';
import { contained } from '../services/contained';
import { useServices } from '../servicesContext';
import { usePanel } from '../shell/panel';
import { openAsset } from './project/face';
import { formatBytes } from './project/labels';

const BUTTON =
  'rounded-xs border border-line-soft px-2.5 py-1 text-2xs text-ink-muted hover:bg-surface-3 hover:text-ink disabled:opacity-40 disabled:hover:bg-transparent';
const PRIMARY =
  'rounded-xs bg-accent px-3 py-1 text-2xs text-white hover:brightness-110 disabled:opacity-40 disabled:hover:brightness-100';

type Kind = Parameters<typeof documentValues>[0];

/**
 * An asset as the Inspector shows it, from what its kind registers: the
 * header, its document's values when they are a schema's, its settings as a
 * draft, its view's preview.
 *
 * Keyed on the asset by the panel, so the draft is dropped when another asset
 * or an entity is inspected, as the settings view's Cancel drops its own.
 */
export function AssetInspector({ asset, actions }: { asset: AssetEntry; actions: AssetFieldActions }) {
  const registries = useRegistries();
  const services = useServices();
  const kind = registries.assetKinds.get(asset.kind);
  const view = registries.assetKindViews.get(asset.kind);
  // None until a row is edited, so that what another window applies shows in a
  // pane left alone.
  const [edited, setEdited] = useState<AssetSettings | null>(null);
  const draft = edited ?? asset.settings;
  const [facts, setFacts] = useState<PreviewFacts | null>(null);
  // The model preview is one more view of the window's renderer, drawn each
  // frame: not while the Inspector's tab is behind another. Nor while the import
  // dialog is up, whose own preview takes the renderer's one preview view.
  const { visible } = usePanel();
  const importing = useStore(services.import.store, (state) => state.sessionId !== null);

  const contribution = assetKindContribution(asset.kind);
  const lines = facts === null ? [] : contained(services.console, contribution, () => facts.describe(draft), []);
  const Icon = view?.icon ?? GENERIC_ASSET_ICON;
  const values = kind === undefined ? null : documentValues(kind);

  return (
    <div className="flex h-full w-full flex-col overflow-auto bg-surface-1">
      <div className="flex shrink-0 items-start gap-2 border-b border-line p-2">
        <Icon size={22} strokeWidth={1.25} className="mt-0.5 shrink-0 text-ink-muted" />
        <div className="min-w-0 flex-1">
          <p className="truncate text-xs text-ink">{asset.name}</p>
          <p className="truncate text-2xs text-ink-dim">
            {kind?.label ?? asset.kind} · {formatBytes(asset.sizeBytes)} · imported{' '}
            {new Date(asset.importedAt).toLocaleDateString()}
          </p>
          <p className="truncate text-2xs text-ink-dim">{asset.path}</p>
          {lines.map((line) => (
            <p key={line} className="truncate text-2xs text-ink-muted">
              {line}
            </p>
          ))}
        </div>
        {view?.open !== undefined && (
          <button type="button" className={BUTTON} onClick={() => openAsset(registries.assetKindViews, services, asset)}>
            Open
          </button>
        )}
      </div>
      {kind !== undefined && values !== null && <DocumentValues kind={kind} schema={values} asset={asset} actions={actions} />}
      {kind !== undefined && showsSettings(kind, draft) && (
        <Settings kind={kind} asset={asset} draft={draft} onDraft={setEdited} facts={facts} />
      )}
      {view?.preview !== undefined && visible && !importing && (
        <Preview asset={asset} view={view} draft={draft} onFacts={setFacts} />
      )}
    </div>
  );
}

/**
 * A library document that is a schema's values — a material, a physics
 * material —, edited as the rows of a mesh's linked material are: written to its
 * file as one undo step, tuned during Play. A file the project refused says why.
 */
function DocumentValues({
  kind,
  schema,
  asset,
  actions,
}: {
  kind: Kind;
  schema: Schema;
  asset: AssetEntry;
  actions: AssetFieldActions;
}) {
  const services = useServices();
  const containerRef = useRef<HTMLDivElement>(null);
  const paneRef = useRef<SchemaPane | null>(null);
  // What moves the values with no row edited: an undo, a save, what Play tuned.
  const libraries = useStore(services.assets.store, selectLibraries);
  const tuningRevision = useStore(services.play.store, (state) => state.tuningRevision);
  const playState = useStore(services.play.store, (state) => state.playState);
  const values = services.play.tunedAssetValues(kind.id, asset.id);
  const rows = values === null ? null : deriveRows(schema, values);
  const signature = rows === null || values === null ? null : settingsSignature(rows, values);

  useEffect(() => {
    const container = containerRef.current;
    if (container === null || rows === null) return;
    const pane = new SchemaPane(
      container,
      rows,
      () => services.play.tunedAssetValues(kind.id, asset.id) ?? {},
      (row, value, { last }) => editAssetValue(services, kind, asset, row, value, last),
      [assetFieldBundle(actions)],
    );
    paneRef.current = pane;
    return () => {
      paneRef.current = null;
      pane.dispose();
    };
    // Built for the rows the signature names; values are pulled in below.
  }, [services, kind, asset.id, signature, actions]);

  useEffect(() => {
    paneRef.current?.refresh();
  }, [libraries, tuningRevision, playState]);

  if (values === null) {
    const refused = services.assets.library(kind).refused.get(asset.id);
    return (
      <p className="whitespace-pre-wrap border-b border-line p-2 text-2xs text-ink-dim">
        {refused === undefined ? 'Not read yet.' : formatDiagnostics(refused.path, refused.diagnostics)}
      </p>
    );
  }
  return <div ref={containerRef} className="shrink-0 border-b border-line p-1.5" />;
}

/**
 * The kind's settings as a draft, applied or reverted: Apply writes the
 * sidecar and the scaled copy, and the asset is loaded again wherever it is
 * drawn, in the edit view and in a running Play.
 */
function Settings({
  kind,
  asset,
  draft,
  onDraft,
  facts,
}: {
  kind: Kind;
  asset: AssetEntry;
  draft: AssetSettings;
  /** The draft as edited, or `null` for the asset's own settings again; from what it is now, for an edit made meanwhile. */
  onDraft: Dispatch<SetStateAction<AssetSettings | null>>;
  facts: PreviewFacts | null;
}) {
  const services = useServices();
  const containerRef = useRef<HTMLDivElement>(null);
  const paneRef = useRef<SettingsPane | null>(null);
  const [applying, setApplying] = useState(false);
  const rows = deriveRows(kind.settings, draft);
  const signature = settingsSignature(rows, draft);
  const changed = settingsChanged(asset, draft);

  useEffect(() => {
    const container = containerRef.current;
    if (container === null) return;
    const pane = new SettingsPane(container, rows, draft, (edited) => {
      // What a control wrote, decoded by the kind: settings again, or no edit.
      const decoded = kind.decode(edited, []);
      if (decoded.ok) onDraft(decoded.value);
    });
    paneRef.current = pane;
    return () => {
      paneRef.current = null;
      pane.dispose();
    };
    // Built for the rows the signature names; the draft is adopted below.
  }, [kind, onDraft, signature]);

  // Revert and a preview's action change the draft from outside the pane.
  useEffect(() => {
    paneRef.current?.adopt(draft);
  }, [draft]);

  const contribution = assetKindContribution(asset.kind);
  return (
    <div className="shrink-0 border-b border-line p-1.5">
      <div ref={containerRef} />
      <div className="flex flex-wrap items-center gap-1.5 pt-1.5">
        {/* What the preview offers from what it read: a model's Fit to 1 m, from its bounds as imported. */}
        {facts?.actions?.map((action) => (
          <button
            key={action.label}
            type="button"
            className={BUTTON}
            onClick={() => onDraft(contained(services.console, contribution, () => action.apply(draft), draft))}
          >
            {action.label}
          </button>
        ))}
        <span className="flex-1" />
        <button type="button" className={BUTTON} disabled={!changed || applying} onClick={() => onDraft(null)}>
          Revert
        </button>
        <button
          type="button"
          className={PRIMARY}
          disabled={!changed || applying}
          onClick={() => {
            setApplying(true);
            void applyAssetSettings(services, asset, draft).then((applied) => {
              setApplying(false);
              // The asset's own settings now, unless a row was edited while they were applied.
              if (applied) onDraft((now) => (now === draft ? null : now));
            });
          }}
        >
          Apply
        </button>
      </div>
    </div>
  );
}

/**
 * The kind's preview of the asset as imported — a model held through the
 * project's cache —, the draft applied to it as it changes. Opened again once
 * new settings are applied, on the asset loaded afresh. Contained as the import
 * dialog's is: a throw costs the preview, said once.
 */
function Preview({
  asset,
  view,
  draft,
  onFacts,
}: {
  asset: AssetEntry;
  view: AssetKindView;
  draft: AssetSettings;
  onFacts: (facts: PreviewFacts | null) => void;
}) {
  const services = useServices();
  const containerRef = useRef<HTMLDivElement>(null);
  const surfaceRef = useRef<PreviewSurface | null>(null);
  // Read when the surface opens rather than as dependencies: the asset's entry
  // is a new object at every refresh, and the draft at every edit, and neither
  // is a reason to read the file again.
  const opened = useRef({ asset, draft });
  opened.current = { asset, draft };
  const applied = useStore(services.assets.store, (state) => state.reloads.at.get(asset.id) ?? 0);

  useEffect(() => {
    const container = containerRef.current;
    if (container === null) return;
    const contribution = assetKindContribution(view.id);
    const loading = contained(services.console, contribution, () => view.preview?.() ?? null, null);
    let cancelled = false;
    void (async () => {
      let surface: PreviewSurface | null;
      try {
        surface = await loading;
      } catch (cause) {
        services.console.fault(contribution, cause);
        return;
      }
      if (surface === null) return;
      if (cancelled) {
        surface.dispose();
        return;
      }
      surfaceRef.current = surface;
      try {
        const facts = await surface.open(container, { asset: opened.current.asset }, services);
        if (cancelled) return;
        onFacts(facts);
        contained(services.console, contribution, () => surface.update?.(opened.current.draft), undefined);
      } catch (cause) {
        console.warn('[inspector] preview failed', cause);
      }
    })();
    return () => {
      cancelled = true;
      surfaceRef.current?.dispose();
      surfaceRef.current = null;
    };
  }, [services, view, onFacts, applied]);

  useEffect(() => {
    const surface = surfaceRef.current;
    if (surface === null) return;
    contained(services.console, assetKindContribution(view.id), () => surface.update?.(draft), undefined);
  }, [services, view, draft]);

  return <div ref={containerRef} className="relative h-56 shrink-0 overflow-hidden bg-surface-0/60" />;
}

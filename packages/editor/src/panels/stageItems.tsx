import { variantBaseOf, prefabKind } from '@three-studio/core';
import { tooltip } from '@three-studio/ui';
import { Boxes, ChevronLeft, MousePointerClick, TriangleAlert } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useStore } from 'zustand';
import { stop } from '../commands/playCommands';
import { useServices } from '../servicesContext';
import { captureHintText, type GameHold } from '../viewport/viewState';
import { statsShown, useStage } from './stage';
import { libraryIn } from '../services/assets';

/*
 * The kernel's items over the Viewport's stage, each in its place (`stage.*`),
 * each deciding from the stage whether it shows. The place positions them and
 * leaves the pointer to the view; an item that wants a click takes it back
 * (`pointer-events-auto`).
 */

/** How long the full-screen hint stays before it fades, in milliseconds. */
const FULL_SCREEN_HINT_MS = 4000;

/**
 * Over the edit image, held still from the press of Play until the game's first
 * frame takes its place. It says that the picture is not the game yet, and not
 * a frozen editor either: the compile and the load are under way.
 */
export function StartingPill() {
  if (!useStage().view.overlays.starting) return null;
  return (
    <span className="flex items-center gap-1.5 rounded-sm bg-surface-0/80 px-2 py-1 text-2xs text-ink-muted">
      {/* The progress toast's spinner: one way of saying "under way". */}
      <span
        className="h-3 w-3 shrink-0 animate-spin rounded-full border-2 border-current border-t-transparent text-accent"
        aria-hidden
      />
      Starting…
    </span>
  );
}

/** The picture holds still while the game is paused, and this says why. */
export function PausedBadge() {
  if (!useStage().view.overlays.paused) return null;
  return <span className="rounded-sm bg-surface-0/80 px-2 py-1 text-2xs text-pause">Paused</span>;
}

/**
 * The running scene's set-up problems, placed where the eye lands rather than
 * tucked away: every one of them fails silently in the simulation.
 */
export function SceneProblems() {
  const shown = useStage().view.overlays.problems;
  const warnings = useStore(useServices().play.store, (s) => s.warnings);
  if (!shown || warnings.length === 0) return null;

  return (
    <div className="pointer-events-auto max-w-md rounded-sm border border-warn/40 bg-surface-0/90 p-2">
      <div className="mb-1 flex items-center gap-1.5 text-2xs font-medium text-warn">
        <TriangleAlert size={12} />
        {warnings.length === 1 ? 'Scene problem' : `${warnings.length} scene problems`}
      </div>
      <ul className="flex flex-col gap-1">
        {warnings.map((warning) => (
          <li key={warning} className="text-2xs leading-snug text-ink-muted" data-selectable>
            {warning}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** What a click, or Esc, will do now, and how to stop: `captureHintText`'s words. */
export function CaptureHint() {
  const { view, holdingScreen } = useStage();
  if (!view.overlays.captureHint) return null;
  return <CaptureHintText holds={view.gameHolds} holdingScreen={holdingScreen} />;
}

/** Apart from `CaptureHint`, so its fade starts again each time the hint comes back. */
function CaptureHintText({ holds, holdingScreen }: { holds: GameHold; holdingScreen: boolean }) {
  const text = captureHintText(holds, { fullScreen: holdingScreen, stopKey: useServices().shortcuts.hint(stop.id) });
  const [shown, setShown] = useState(true);

  // Full screen is the game as a player sees it, so the hint goes after a
  // moment — and comes back each time its words change: a game that has lost
  // the keyboard full screen says so.
  useEffect(() => {
    setShown(true);
    if (!holdingScreen) return;
    const timer = setTimeout(() => setShown(false), FULL_SCREEN_HINT_MS);
    return () => clearTimeout(timer);
  }, [holdingScreen, text]);

  if (text === '') return null;
  return (
    <span
      className={`flex items-center gap-1.5 rounded-sm bg-surface-0/70 px-2 py-1 text-2xs text-ink-muted transition-opacity duration-700 ${
        shown ? 'opacity-100' : 'opacity-0'
      }`}
    >
      <MousePointerClick size={11} />
      {text}
    </span>
  );
}

/**
 * The counters over the view. The lines about the edit view — the fly speed,
 * and the fallback light — only while the scene is edited (`editStats`): not
 * over the game, nor over the edit image held while it starts; the counters
 * above them follow whatever is drawn.
 */
export function ViewportStats() {
  const stage = useStage();
  const showStats = useStore(useServices().viewport.store, (s) => s.showStats);
  if (!statsShown(stage, showStats)) return null;
  return <StatsBox editStats={stage.view.overlays.editStats} />;
}

/** Apart from `ViewportStats`, so that hidden stats follow no counter: they change a few times a second. */
function StatsBox({ editStats }: { editStats: boolean }) {
  const { store } = useServices().viewport;
  const backend = useStore(store, (s) => s.backend);
  const fps = useStore(store, (s) => s.fps);
  const drawCalls = useStore(store, (s) => s.drawCalls);
  const triangles = useStore(store, (s) => s.triangles);
  const flySpeed = useStore(store, (s) => s.flySpeed);
  const fallbackLighting = useStore(store, (s) => s.fallbackLighting);

  return (
    <div className="rounded-sm border border-line-soft/60 bg-surface-0/75 px-2 py-1.5 font-mono text-2xs text-ink-muted backdrop-blur-sm">
      <div className="flex justify-between gap-4">
        <span>Backend</span>
        <span className={backend === 'webgpu' ? 'text-play' : 'text-warn'}>{backend?.toUpperCase() ?? '…'}</span>
      </div>
      <div className="flex justify-between gap-4">
        <span>FPS</span>
        <span className="text-ink">{fps}</span>
      </div>
      <div className="flex justify-between gap-4">
        <span>Draw calls</span>
        <span className="text-ink">{drawCalls}</span>
      </div>
      <div className="flex justify-between gap-4">
        <span>Tris</span>
        <span className="text-ink">{triangles.toLocaleString()}</span>
      </div>
      {editStats && (
        <div className="flex justify-between gap-4">
          <span>Fly</span>
          <span className="text-ink">{flySpeed.toFixed(1)} m/s</span>
        </div>
      )}
      {/* Only while it is on, and last, so it reads as a note about this scene
          rather than as one more counter — and so the numbers above it do not
          move when it appears. What it says is that this view is lit by
          something Play and a build do not have, which over the game is not
          true of anything on screen. */}
      {editStats && fallbackLighting && (
        <div className="flex justify-between gap-4">
          <span>Lighting</span>
          <span className="text-warn">Editor default</span>
        </div>
      )}
    </div>
  );
}

/**
 * The trail of prefabs that are open, and how to get back out of any of them.
 *
 * The only thing on screen that distinguishes Prefab Mode from an ordinary
 * scene — everything else looks the same because it *is* the same, a document
 * in the same editor. Unity tints the view and puts the same breadcrumb across
 * the top: a mode you cannot see you are in is a mode you will save the wrong
 * thing from.
 */
export function PrefabModeBar() {
  const shown = useStage().view.overlays.prefabBar;
  const services = useServices();
  const stack = useStore(services.documents.store, (s) => s.prefabs);
  const closeTo = (depth: number) => void services.documents.closePrefabs(depth);
  const prefabs = useStore(services.assets.store, (s) => libraryIn(s, prefabKind).documents);

  const deepest = stack.at(-1);
  if (!shown || deepest === undefined) return null;

  const deepestPrefab = prefabs.get(deepest.assetId);
  const base = deepestPrefab ? variantBaseOf(deepestPrefab) : null;
  const baseName = base ? (prefabs.get(base)?.name ?? 'a missing prefab') : null;

  return (
    <div className="pointer-events-auto flex h-7 items-center gap-1 border-b border-prefab/40 bg-prefab/15 px-2 backdrop-blur-sm">
      <button
        type="button"
        onClick={() => closeTo(0)}
        {...tooltip('Back to the scene — every prefab is saved on the way out')}
        className="flex items-center gap-1 rounded-sm px-1.5 py-0.5 text-2xs text-ink-muted hover:bg-surface-3 hover:text-ink"
      >
        <ChevronLeft size={12} />
        Scene
      </button>

      {stack.map((frame, index) => {
        const last = index === stack.length - 1;
        return (
          <span key={frame.assetId} className="flex items-center gap-1">
            <span className="text-ink-dim">/</span>
            <Boxes size={12} className="text-prefab" />
            {last ? (
              <span className="text-2xs text-ink">{frame.name}</span>
            ) : (
              <button
                type="button"
                // Leaving to a frame saves everything below it, so clicking a
                // crumb is a way back rather than a way to lose work.
                onClick={() => closeTo(index + 1)}
                className="rounded-sm px-1 py-0.5 text-2xs text-ink-muted hover:bg-surface-3 hover:text-ink"
              >
                {frame.name}
              </button>
            )}
          </span>
        );
      })}

      {baseName !== null && <span className="text-2xs text-ink-dim">· variant of {baseName}</span>}
      <span className="ml-auto text-2xs text-ink-dim">Saved when you leave</span>
    </div>
  );
}

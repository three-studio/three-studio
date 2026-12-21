import { useEffect, useLayoutEffect, useRef, useState, type DragEvent, type RefObject } from 'react';
import { acceptsAssetDrag, placeAsset } from '../commands/placeEntity';
import { currentContext } from '../commands/command';
import { stop } from '../commands/playCommands';
import { useStore } from 'zustand';
import { useShallow } from 'zustand/react/shallow';
import { useRegistries } from '../registriesContext';
import { useServices } from '../servicesContext';
import { usePanel } from '../shell/panel';
import { followTool } from '../tools/followTool';
import { viewState } from '../viewport/viewState';
import type { ToolbarPlace } from '../registries';
import { ToolbarGroup } from '../shell/ToolbarGroup';
import { StageContext } from './stage';
import { droppedAssetId } from '../assets/assetDrag';
import { EditToolbar } from './EditToolbar';
import { PlayBar } from './PlayBar';

/**
 * The Keyboard Lock API, which TypeScript's DOM library does not carry: only
 * Chromium ships it, and Electron is Chromium.
 */
interface KeyboardLock {
  lock(keyCodes?: string[]): Promise<void>;
  unlock(): void;
}

/** Whether this navigator carries the Keyboard Lock API; Chromium's does. */
function hasKeyboardLock(nav: Navigator): nav is Navigator & { readonly keyboard: KeyboardLock } {
  return 'keyboard' in nav;
}

function keyboardLock(): KeyboardLock | undefined {
  return hasKeyboardLock(navigator) ? navigator.keyboard : undefined;
}

/**
 * The places over the stage, back to front, and where each lays its items:
 * stacked in order, inert to the pointer but for what an item takes back. The
 * bar across the top above the rest, as Prefab Mode's always was.
 */
const STAGE_PLACES: readonly (readonly [ToolbarPlace, string])[] = [
  ['stage.bar', 'inset-x-0 top-0 z-10 flex flex-col'],
  ['stage.topLeft', 'left-2 top-2 flex flex-col items-start gap-1'],
  ['stage.top', 'inset-x-0 top-2 flex flex-col items-center gap-1'],
  ['stage.topRight', 'right-2 top-2 flex flex-col items-end gap-1'],
  ['stage.centre', 'inset-0 flex flex-col items-center justify-center gap-1'],
  ['stage.bottom', 'inset-x-0 bottom-2 flex flex-col items-center gap-1'],
];

/**
 * Where the scene is edited and the game is played.
 *
 * One panel for both, as Unreal plays in the level viewport: the edit view
 * while stopped, the game during Play, in the same place. Each has a canvas of
 * its own, stacked on the stage, and `viewState` says which one is on top. Their
 * own canvas, but not their own renderer: a second `WebGPURenderer` in the same
 * document would destroy this one's output target every frame. The one renderer
 * draws whichever view is on top and hands its canvas a copy — see
 * `Presentation`.
 */
export function ViewportPanel() {
  const registries = useRegistries();
  const services = useServices();
  const { viewport: viewports, play } = services;
  // What the box cannot say: dockview parks an inactive tab at full size, so a
  // hidden panel goes on being drawn unless something tells the viewport. The
  // dock is the only thing that knows, and it says so through the panel's
  // state, for both of the views this tab holds.
  const { visible } = usePanel();
  useEffect(() => {
    void viewports.acquire().then((v) => v.setOnScreen(visible));
  }, [visible, viewports]);

  const stageRef = useRef<HTMLDivElement>(null);
  const editHostRef = useRef<HTMLDivElement>(null);
  const gameHostRef = useRef<HTMLDivElement>(null);
  const rendererError = useStore(viewports.store, (s) => s.rendererError);
  // What decides the view, as primitives compared one by one: the panel
  // renders when the transport moves, when the game's first frame is in and at
  // Stop, and when the game takes or loses the keyboard or the mouse, which the
  // capture hint says — never per frame, nor at a tune.
  const inputs = useStore(
    play.store,
    useShallow((s) => ({
      playState: s.playState,
      gameShown: s.gameShown,
      gameHasKeys: s.gameHasKeys,
      gameHasMouse: s.gameHasMouse,
    })),
  );
  const [dropping, setDropping] = useState(false);
  const view = viewState(inputs);
  const holdingScreen = usePlayFullScreen(stageRef);

  useEffect(() => {
    let cancelled = false;
    let stopTool: (() => void) | null = null;

    // A viewport that could not be made is said in the service's
    // `rendererError`, which this panel shows in its place.
    void viewports.acquire().then(
      (viewport) => {
        if (cancelled || !editHostRef.current || !gameHostRef.current) return;
        viewport.attach({ edit: editHostRef.current, game: gameHostRef.current });
        // The tool hears the edit canvas while it is on the panel's stage.
        stopTool = followTool(registries, services, viewport);
      },
      () => undefined,
    );

    return () => {
      cancelled = true;
      stopTool?.();
      // The canvases outlive this component — a Reset Layout or a template
      // remounts the panel — so hand them back rather than leaving them
      // parented to containers React is about to drop.
      viewports.current()?.detach();
    };
    // Play state is not in here: both canvases stay on the stage for as long as
    // the panel lives, and Play changes only which one is on top. Nothing is
    // moved, re-parented or resized at the press.
  }, [registries, services, viewports]);

  // The game has just come on top, and Play gives it the keyboard. A layout
  // effect, so that its host has been made visible: a hidden element takes no
  // focus, and the game hears keys only while its canvas holds it.
  useLayoutEffect(() => {
    if (view.canvas === 'game') viewports.current()?.gameCameOnTop();
  }, [viewports, view.canvas]);

  // The only failure that takes the view: without a renderer there is no view
  // to keep. A Play that fails is said in a toast, over the edit view.
  if (rendererError) {
    return (
      <div className="flex h-full w-full flex-col items-center justify-center gap-2 bg-surface-1 px-6 text-center">
        <p className="text-error">The renderer failed to start.</p>
        <p className="text-2xs text-ink-muted" data-selectable>
          {rendererError}
        </p>
      </div>
    );
  }

  /**
   * Dropping an asset from the Project panel places it where the cursor is.
   * What it becomes is its kind's view's, and whether the game lets it in
   * `placeAsset`'s.
   */
  const onDrop = (event: DragEvent) => {
    const assetId = droppedAssetId(event.dataTransfer);
    setDropping(false);
    if (assetId === null) return;
    event.preventDefault();

    const viewport = viewports.current();
    if (!viewport) return;
    // Measured on the edit canvas, which keeps its box on the stage during Play.
    const point = viewport.dropPoint(event.clientX, event.clientY);
    placeAsset(registries.assetKindViews, currentContext(registries, services), assetId, { point: [point.x, point.y, point.z] });
  };

  return (
    <div className="flex h-full w-full flex-col overflow-hidden bg-surface-0">
      {view.header === 'play' ? <PlayBar /> : <EditToolbar />}
      {/* The stage: what Play Full Screen takes, the header left behind, and
          the drop target. The drop target is the canvas's box, not the
          panel's. `dropPoint` measures the pointer against the canvas, and a
          drop on the toolbar above it would be a ray above the view: the entity
          would land far off, nowhere near where it was let go. */}
      <div
        ref={stageRef}
        data-viewport-stage
        // The progress cursor while the game starts: the edit host is inert
        // then, so the stage under it is what the pointer is over.
        className={`relative min-h-0 flex-1 overflow-hidden bg-surface-0 ${view.overlays.starting ? 'cursor-progress' : ''}`}
        onDragOver={(event) => {
          // Cancelled for what the view can place, in every mode, so that its
          // drop arrives here even during Play, where `placeAsset` says
          // the refusal in the toast: a drop the browser refused on its own would
          // say nothing at all. Today the dock cancels every `dragover` over a
          // group anyway, in the capture phase, so that a panel can be docked
          // there — which is why a texture's drop arrives too, and why what a
          // drop does is decided at the drop, not here.
          //
          // What is decided here is the promise: a copy and the dashed border,
          // only for what can be placed and only while the edit view is on top,
          // where a drop places.
          const types = event.dataTransfer.types;
          if (!acceptsAssetDrag(registries.assetKindViews, types)) return;
          event.preventDefault();
          if (!view.overlays.dropTarget) return;
          event.dataTransfer.dropEffect = 'copy';
          setDropping(true);
        }}
        onDragLeave={() => setDropping(false)}
        onDrop={onDrop}
      >
        {/* The two canvases, stacked, the one on top chosen by `viewState`.
            Inserted by `EditorViewport.attach` and outliving this component,
            so neither is rendered by React.

            The one underneath is `invisible` — `visibility: hidden` — and never
            `display: none`. Both keep their box: nothing is resized when Play
            starts or stops, the game's aspect and a drop's point are measured
            against a real box, and a canvas can be drawn into before it is
            shown, which a box of zero cannot. And a hidden element takes
            neither the pointer nor the focus, so each canvas keeps to the input
            that listens on it: the edit canvas cannot be pressed or tabbed to
            while the game plays, nor the game's while the scene is edited. */}
        <div
          ref={editHostRef}
          // No pointer and no focus at the DOM from the press of Play, over the
          // guards in the code: the edit view is not the editor's to drive
          // until Stop.
          inert={view.input !== 'editor'}
          className={`absolute inset-0 ${view.canvas === 'edit' ? '' : 'invisible'}`}
        />
        <div ref={gameHostRef} className={`absolute inset-0 ${view.canvas === 'game' ? '' : 'invisible'}`} />
        {view.overlays.dropTarget && dropping && (
          <div className="pointer-events-none absolute inset-2 rounded-sm border-2 border-dashed border-accent" />
        )}
        <StageContext.Provider value={{ view, holdingScreen }}>
          {STAGE_PLACES.map(([place, layout]) => (
            <div key={place} className={`pointer-events-none absolute ${layout}`}>
              <ToolbarGroup place={place} />
            </div>
          ))}
        </StageContext.Provider>
      </div>
    </div>
  );
}

/**
 * Play Full Screen: the stage takes the whole screen, and leaving the screen
 * ends the test. Unreal's way, which is Esc there and Shift+Esc here: the stop
 * is a binding (the shortcuts service's), and plain Esc stays the game's.
 *
 * Plain Esc would otherwise be Chromium's: it leaves full screen before the
 * page hears it. The keyboard lock hands it to the page instead, and holding it
 * for about two seconds still gets out — Chromium's own way out of a lock,
 * which lands in `onChange` like any other exit and stops the game.
 *
 * The request is made from an effect, after the click that ran Play Full Screen
 * has brought the Viewport forward — reopening it if it was closed. Chromium
 * accepts a full-screen request for a few seconds after a click, which is what
 * lets it come from an effect.
 *
 * @returns Whether the stage holds the screen right now, as the document
 *   reports it. `fullScreen` is what was asked for; this is what happened.
 */
function usePlayFullScreen(stageRef: RefObject<HTMLDivElement | null>): boolean {
  const registries = useRegistries();
  const services = useServices();
  const isRunning = useStore(services.play.store, (s) => s.playState !== 'stopped');
  const fullScreen = useStore(services.play.store, (s) => s.fullScreen);
  const [holdingScreen, setHoldingScreen] = useState(false);

  useEffect(() => {
    const stage = stageRef.current;
    if (!isRunning || !fullScreen || stage === null) return;
    let ended = false;

    const onChange = () => {
      const holding = document.fullscreenElement === stage;
      setHoldingScreen(holding);
      if (!holding && services.play.store.getState().playState !== 'stopped') {
        stop.run(currentContext(registries, services));
      }
    };
    document.addEventListener('fullscreenchange', onChange);

    stage
      .requestFullscreen()
      .then(() => {
        // Granted after the session ended: a Play that failed within the
        // request's time, which a compile error answered from cache can do in
        // milliseconds. The stage is still in the document to be granted it,
        // and nothing would give the screen back, Escape locked.
        if (ended) {
          if (document.fullscreenElement === stage) void document.exitFullscreen();
          return;
        }
        return keyboardLock()?.lock(['Escape']);
      })
      .catch((cause: unknown) => {
        // Refused: the game goes on in the Viewport, where it still plays.
        console.error('[play] full screen was refused, so the game stays in the Viewport:', cause);
      });

    return () => {
      ended = true;
      document.removeEventListener('fullscreenchange', onChange);
      keyboardLock()?.unlock();
      // How the screen is given back at Stop. The game used to have a panel of
      // its own, whose root went away with the game and took the full screen
      // with it; the stage stays, so it has to let go here.
      if (document.fullscreenElement === stage) void document.exitFullscreen();
      setHoldingScreen(false);
    };
  }, [registries, services, isRunning, fullScreen, stageRef]);

  return holdingScreen;
}

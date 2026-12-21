import {
  DockviewReact,
  type DockviewApi,
  type DockviewReadyEvent,
  type DockviewTheme,
  type IDockviewPanelProps,
} from 'dockview-react';
import { TriangleAlert } from 'lucide-react';
import { useCallback, useEffect, useMemo, useSyncExternalStore, type FunctionComponent } from 'react';
import { useStore } from 'zustand';
import { PanelPlaceholder } from '../panels/PanelShell';
import type { EditorRegistries } from '../registries';
import { Contained } from './Contained';
import {
  CONSOLE_PANEL,
  HIERARCHY_PANEL,
  INSPECTOR_PANEL,
  MISSING_PANEL,
  PROJECT_PANEL,
  PanelContext,
  VIEWPORT_PANEL,
  type Panel,
} from './panel';
import { MissingPanel } from './MissingPanel';
import { watchPanelFocus } from './panelFocus';
import { watchViewportClose } from './viewportClose';
import { useRegistries } from '../registriesContext';
import { useServices } from '../servicesContext';

/**
 * A panel as the dock mounts it: contained, so a panel that throws shows its
 * failure in its own tab and the dock lives; and told whether its tab is on
 * screen, which only the dock knows, through `usePanel()` rather than the
 * dock's own props.
 */
function docked(panel: Panel): FunctionComponent<IDockviewPanelProps> {
  const { component: Body, title } = panel;
  const contribution = { kind: 'panel', id: panel.id };
  return function Docked({ api }: IDockviewPanelProps) {
    const subscribe = useCallback(
      (onChange: () => void) => {
        const sub = api.onDidVisibilityChange(onChange);
        return () => sub.dispose();
      },
      [api],
    );
    const visible = useSyncExternalStore(subscribe, () => api.isVisible);
    const state = useMemo(() => ({ visible }), [visible]);
    // Made once, so a change of visibility renders the panels that read it
    // and not every panel's whole body.
    const body = useMemo(
      () => (
        <Contained
          contribution={contribution}
          fallback={<PanelPlaceholder icon={TriangleAlert} title={`${title} could not be drawn`} milestone="The Console says why." />}
        >
          <Body />
        </Contained>
      ),
      [],
    );
    return <PanelContext.Provider value={state}>{body}</PanelContext.Provider>;
  };
}

/**
 * Panel id -> component, from the registered panels: a panel's id is its
 * component's key, which is what a saved layout names. Built once per dock,
 * after every part has registered.
 *
 * Ids are persisted inside every saved layout, the working one and the
 * templates, and nothing migrates them. A layout naming an id no part
 * registers shows that panel as missing (`keepMissingPanels`) before dockview
 * reads it, so the dock never meets a component it does not know.
 */
function dockComponents(registries: EditorRegistries): Record<string, FunctionComponent<IDockviewPanelProps>> {
  return {
    ...Object.fromEntries(registries.panels.values().map((panel) => [panel.id, docked(panel)])),
    [MISSING_PANEL]: MissingPanel,
  };
}

/** The gutter between two panels, and between the panels and the rest of the window, in pixels. */
const DOCK_GAP = 4;

/**
 * dockview's dark theme, with the panels set apart by gutters rather than lines.
 *
 * The class is the one the dock already carried, so the gap is all that is new.
 * The theme also goes on dockview's shell, where the floating groups live. With
 * no theme passed, the shell wore dockview's default, `abyss`.
 */
const DOCK_THEME: DockviewTheme = {
  name: 'studio',
  className: 'dockview-theme-dark',
  colorScheme: 'dark',
  gap: DOCK_GAP,
};

/**
 * Unity's default arrangement: hierarchy on the left, the Viewport in the
 * middle where Unity has its Scene and Game tabs, inspector down the full right
 * edge, Project/Console across the bottom of the centre column.
 *
 * Insertion order matters — the inspector is added before the bottom dock so it
 * spans the full window height rather than stopping above it.
 */
function applyDefaultLayout(api: DockviewApi, registries: EditorRegistries): void {
  const titled = (id: Panel['id']) => ({ id, component: id, title: registries.panels.get(id)?.title ?? id });

  api.addPanel(titled(VIEWPORT_PANEL));

  api.addPanel({
    ...titled(HIERARCHY_PANEL),
    initialWidth: 240,
    position: { referencePanel: VIEWPORT_PANEL, direction: 'left' },
  });

  api.addPanel({
    ...titled(INSPECTOR_PANEL),
    initialWidth: 320,
    position: { referencePanel: VIEWPORT_PANEL, direction: 'right' },
  });

  api.addPanel({
    ...titled(PROJECT_PANEL),
    initialHeight: 220,
    position: { referencePanel: VIEWPORT_PANEL, direction: 'below' },
  });

  api.addPanel({
    ...titled(CONSOLE_PANEL),
    inactive: true,
    position: { referencePanel: PROJECT_PANEL, direction: 'within' },
  });

  api.getPanel(VIEWPORT_PANEL)?.api.setActive();
}

/**
 * The dock, remounted whole each time the default arrangement is asked for
 * (`layout.resetToDefault`): the count of requests is its key, and a fresh dock
 * with nothing stored builds the default.
 */
export function DockLayout() {
  const resets = useStore(useServices().layout.store, (s) => s.resets);
  return <DockviewHost key={resets} />;
}

function DockviewHost() {
  const registries = useRegistries();
  const services = useServices();
  const components = useMemo(() => dockComponents(registries), [registries]);
  // What the arrangement does about state: bring the Viewport forward when the
  // game starts, the Project panel when an asset is revealed, the Inspector
  // when Scene Settings… is asked for. It used to be `commands/` calling
  // `showPanel` itself — see `panelFocus.ts`.
  useEffect(() => watchPanelFocus(services), [services]);

  const onReady = useCallback((event: DockviewReadyEvent) => {
    services.layout.attachDock(event.api);
    // Closing the Viewport during Play stops the game. Once per dock: a remount
    // disposes this one, listeners and all, and the next is watched by its own
    // call.
    watchViewportClose(registries, services, event.api);

    // Subscribed before the layout is built so the initial arrangement is
    // persisted too, and debounced because dragging a sash emits a change per
    // frame.
    let saveTimer: ReturnType<typeof setTimeout> | undefined;
    event.api.onDidLayoutChange(() => {
      clearTimeout(saveTimer);
      saveTimer = setTimeout(() => services.layout.save(event.api.toJSON()), 250);
    });

    const stored = services.layout.stored();
    if (stored) {
      try {
        event.api.fromJSON(stored);
        return;
      } catch {
        // Anything else dockview refuses; start over rather than leaving the
        // user with an empty window. A panel no part registers never gets
        // here: `stored` hands it back as missing.
        event.api.clear();
      }
    }
    applyDefaultLayout(event.api, registries);
  }, [registries, services]);

  return (
    // The same gutter around the outside, so the bars above and below are set
    // apart from the panels the way the panels are from each other.
    <div className="h-full w-full" style={{ padding: DOCK_GAP }}>
      <DockviewReact
        components={components}
        onReady={onReady}
        className="dockview-theme-dark studio-dock h-full w-full"
        theme={DOCK_THEME}
        // The separator lines go; the gap is the separation now.
        hideBorders
        // Panels own GPU resources and DOM that is expensive to rebuild, so hidden
        // tabs keep their DOM instead of being unmounted.
        defaultRenderer="always"
        disableFloatingGroups={false}
      />
    </div>
  );
}

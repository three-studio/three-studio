import {
  CONSOLE_PANEL,
  HIERARCHY_PANEL,
  INSPECTOR_PANEL,
  PROJECT_PANEL,
  VIEWPORT_PANEL,
  type Panel,
} from '../shell/panel';
import { ConsolePanel } from './ConsolePanel';
import { HierarchyPanel } from './HierarchyPanel';
import { InspectorPanel } from './InspectorPanel';
import { ProjectPanel } from './ProjectPanel';
import { ViewportPanel } from './ViewportPanel';

/**
 * The kernel's panels, in the Window menu's order. A module's follow them.
 *
 * Each place is where the default arrangement has the panel, so one brought
 * back on its own lands where it was.
 */
export const KERNEL_PANELS: readonly Panel[] = [
  {
    id: VIEWPORT_PANEL,
    title: 'Viewport',
    component: ViewportPanel,
    /*
     * Above the Project panel, else right of the Hierarchy, else wherever the
     * active group is. It is where the game plays, and Play brings it back when
     * it was closed: as one more tab of the active group, it could land in the
     * 220-pixel strip along the bottom and show the game there.
     */
    place: {
      beside: [
        { panel: PROJECT_PANEL, direction: 'above' },
        { panel: HIERARCHY_PANEL, direction: 'right' },
      ],
      otherwise: 'active',
    },
  },
  {
    id: HIERARCHY_PANEL,
    title: 'Hierarchy',
    component: HierarchyPanel,
    place: { beside: [{ panel: VIEWPORT_PANEL, direction: 'left' }], otherwise: 'left' },
  },
  {
    id: INSPECTOR_PANEL,
    title: 'Inspector',
    component: InspectorPanel,
    place: { beside: [{ panel: VIEWPORT_PANEL, direction: 'right' }], otherwise: 'right' },
  },
  {
    id: PROJECT_PANEL,
    title: 'Project',
    component: ProjectPanel,
    place: { beside: [{ panel: VIEWPORT_PANEL, direction: 'below' }], otherwise: 'below' },
  },
  {
    id: CONSOLE_PANEL,
    title: 'Console',
    component: ConsolePanel,
    place: { beside: [{ panel: PROJECT_PANEL, direction: 'within' }], otherwise: 'below' },
  },
];

import type { StudioBridge } from '@three-studio/host-api';
import type { OverlayStack } from '@three-studio/ui';
import type { AssetsService } from '../services/assets';
import type { ConsoleService } from '../services/console';
import type { DevicesService } from '../services/devices';
import type { DialogsService } from '../services/dialogs';
import type { DocumentsService } from '../services/documents';
import type { ImportService } from '../services/import';
import type { LayoutService } from '../services/layout';
import type { NotificationsService } from '../services/notifications';
import type { PlayService } from '../services/play';
import type { ProjectService } from '../services/project';
import type { ScriptsService } from '../services/scripts';
import type { SettingsService } from '../services/settings';
import type { ShortcutsService } from '../services/shortcuts';
import type { UiService } from '../services/ui';
import type { WindowService } from '../services/windowService';

/**
 * The window's services but the viewport's own: what the viewport, and Play
 * inside it, are made with.
 *
 * `EditorServices` extends it with the viewport service, which makes the
 * viewport. Were the viewport handed `EditorServices`, the types alone would
 * close a loop — the services name the viewport service, which names the
 * viewport, which names the services — so everything the viewport reaches takes
 * this instead, as it takes `ViewportRegistries` for the same reason.
 */
export interface ViewportServices {
  /** The host's client, which the preload built and the root hands over. */
  readonly host: StudioBridge;
  /** Every surface that covers the window — a dialog, a menu, the asset picker. */
  readonly overlays: OverlayStack;
  /** Play, Pause and Stop, the running game's facts, and what a Play tunes. */
  readonly play: PlayService;
  /** The scene and the prefabs opened over it, each with its history and selection; the deepest is what is shown. */
  readonly documents: DocumentsService;
  /** The project, its scene, and the cache of its loaded files. */
  readonly project: ProjectService;
  /** The manifest, the libraries, the Project panel's browsing, and every write to an asset file. */
  readonly assets: AssetsService;
  /** The import dialog. */
  readonly import: ImportService;
  /** The project's scripts, compiled and imported. */
  readonly scripts: ScriptsService;
  /** The device server as this window follows it, and its own launches. */
  readonly devices: DevicesService;
  /** The dock and its arrangements: the one in use, the ones saved under a name. */
  readonly layout: LayoutService;
  /** Which key runs which command, and the platform's and the keyboard's names for keys. */
  readonly shortcuts: ShortcutsService;
  /** A row renamed, the palette, a panel asked for: what a gesture asks of the window's chrome. */
  readonly ui: UiService;
  /** The toasts. */
  readonly notifications: NotificationsService;
  /** The one text prompt and the one confirmation the window may be asking. */
  readonly dialogs: DialogsService;
  /** The Console's lines, this window's and the devices'. */
  readonly console: ConsoleService;
  /** The project's settings and this person's, read by their handles. */
  readonly settings: SettingsService;
  /** The modules', made after every service of the kernel's. The kernel follows their stores; a module reaches its own by its definition. */
  readonly contributed: readonly WindowService[];
}

import type { Platform } from '@three-studio/host-api';

/**
 * The platform's primary modifier, in a menu's words and as a test of a press.
 *
 * Made from the platform the host says the window runs on (`platformKeys`),
 * which the shortcuts service holds. This module read `window.studio` when it
 * loaded, so a test that stubbed the bridge afterwards still got the platform of
 * no bridge at all, and every test of a key ran as if on Linux.
 */
export interface PlatformKeys {
  readonly isMac: boolean;
  /** Modifier prefix for shortcut hints: `⌘S` on macOS, `Ctrl+S` elsewhere. */
  readonly mod: string;
  readonly shift: string;
  /**
   * True when the platform's primary modifier is held (Cmd on macOS, Ctrl
   * elsewhere). Structurally typed so React's synthetic events pass too.
   */
  hasModifier(event: { metaKey: boolean; ctrlKey: boolean }): boolean;
}

export function platformKeys(platform: Platform): PlatformKeys {
  const isMac = platform === 'darwin';
  return {
    isMac,
    mod: isMac ? '⌘' : 'Ctrl+',
    shift: isMac ? '⇧' : 'Shift+',
    hasModifier: (event) => (isMac ? event.metaKey : event.ctrlKey),
  };
}

/**
 * The words for showing a file where it lives, in the platform's own: `Show in
 * Finder`, `Show in Explorer`, and `Show in File Manager` where the desktop
 * decides which one opens.
 *
 * Every menu entry, toast button and tooltip that does this reads it here. They
 * said `Show in Finder` on every platform, beside two tooltips that said
 * `Reveal in file manager` for the same gesture.
 */
export function showInFileManagerLabel(platform: Platform): string {
  switch (platform) {
    case 'darwin':
      return 'Show in Finder';
    case 'win32':
      return 'Show in Explorer';
    default:
      return 'Show in File Manager';
  }
}

/**
 * The event landed in a text field, so the user is writing rather than acting.
 *
 * Both the shortcut layer and the fly camera have to ask this, and they have to
 * agree: a divergence means a key that switches a tool while it also types a
 * letter. It lives here rather than in either of them because `useShortcuts`
 * reaches for the viewport and the viewport would then reach back.
 */
export function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return (
    target.isContentEditable ||
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement
  );
}

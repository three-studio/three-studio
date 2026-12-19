import { ErrorBoundary } from '@three-studio/ui';
import { MenuBar } from './MenuBar';
import { ToolbarGroup } from './ToolbarGroup';

/**
 * The row under the title bar: the menus on the left, the transport in the
 * middle with the device button off its right edge, the rest on the right —
 * each place filled by its registered items.
 *
 * It does not drag the window. It used to, and a press on it went to the
 * system rather than to the page, so a menu left open above it stayed open.
 * Only the title bar drags now.
 */
export function Toolbar() {
  return (
    <div className="relative flex shrink-0 items-center gap-0.5 bg-surface-0 px-2">
      <ErrorBoundary area="Menu bar">
        <MenuBar />
      </ErrorBoundary>

      {/* The centre sits dead centre regardless of how wide the flanking groups get. */}
      <div className="pointer-events-none absolute left-1/2 flex -translate-x-1/2 items-center gap-0.5">
        <div className="pointer-events-auto relative flex items-center gap-0.5">
          <ToolbarGroup place="main.centre" />
          {/* Off the centre's right edge rather than inside it, so the centre stays centred. */}
          <div className="absolute left-full top-0 ml-3 flex items-center gap-0.5">
            <ToolbarGroup place="main.beside" />
          </div>
        </div>
      </div>

      <div className="flex-1" />

      <div className="flex items-center gap-2">
        <ToolbarGroup place="main.end" />
      </div>
    </div>
  );
}

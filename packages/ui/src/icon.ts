import type { ComponentType } from 'react';

/**
 * An icon, as a component drawing itself at a size.
 *
 * What every surface that shows a contribution's icon takes — a toolbar button,
 * a menu row, a panel's placeholder, a Hierarchy row. lucide's icons are such
 * components; a module may bring an SVG of its own instead, and nothing it
 * hands the editor names the icon library the kernel happens to use. The line
 * weight is lucide's prop, which an icon of a module's own may read or ignore.
 */
export type Icon = ComponentType<{
  readonly size?: number;
  readonly strokeWidth?: number;
  readonly className?: string;
}>;

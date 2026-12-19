import { Eye } from 'lucide-react';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { Icon } from '../src';

/*
 * A contribution's icon is a component, so a module may bring an SVG of its
 * own where the kernel's are lucide's. What is pinned is that both are one type,
 * and that the kit draws either at the size it asks.
 */

/** An SVG of a module's own: a plain function component, no icon library behind it. */
function Mark({ size = 16, className }: { readonly size?: number; readonly className?: string }) {
  return createElement('svg', { width: size, height: size, className, viewBox: '0 0 16 16' }, createElement('circle', { r: 6 }));
}

describe('an icon', () => {
  it('is a plain SVG component as well as one of lucide', () => {
    const icons: readonly Icon[] = [Mark, Eye];
    const drawn = icons.map((icon) => renderToStaticMarkup(createElement(icon, { size: 13, strokeWidth: 1.75 })));
    expect(drawn[0]).toBe('<svg width="13" height="13" viewBox="0 0 16 16"><circle r="6"></circle></svg>');
    expect(drawn[1]).toContain('width="13"');
  });
});

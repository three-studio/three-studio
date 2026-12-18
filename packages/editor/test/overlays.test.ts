import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { OverlayProvider, createOverlayStack, useOverlayStack, type OverlayKind } from '../src/ui/overlays';

/*
 * The stack is what tells the editor's shortcuts that a key is not theirs. It
 * is small on purpose; what matters is that it stays honest about which surface
 * is on top, because that is who Escape belongs to.
 */

const surface = (id: string, kind: OverlayKind = 'modal') => ({ id, kind, close: vi.fn() });
const ids = (stack: ReturnType<typeof createOverlayStack>): string[] => {
  const found: string[] = [];
  for (let top = stack.top(); top !== null; top = stack.top()) {
    found.unshift(top.id);
    stack.close(top.id);
  }
  return found;
};

describe('the overlay stack', () => {
  it('is empty while the window is uncovered', () => {
    const stack = createOverlayStack();
    expect(stack.covers()).toBe(false);
    expect(stack.top()).toBeNull();
  });

  it('reports the surface that opened last', () => {
    const stack = createOverlayStack();
    stack.open(surface('dialog'));
    stack.open(surface('menu'));

    expect(stack.top()?.id).toBe('menu');
    expect(stack.covers()).toBe(true);
  });

  it('uncovers the one beneath when the top closes', () => {
    const stack = createOverlayStack();
    stack.open(surface('dialog'));
    stack.open(surface('menu'));
    stack.close('menu');

    // A menu opened from inside a dialog closes alone. Both used to close,
    // because each had captured Escape on `document` for itself.
    expect(stack.top()?.id).toBe('dialog');
  });

  it('removes one from the middle without disturbing the order', () => {
    const stack = createOverlayStack();
    stack.open(surface('a'));
    stack.open(surface('b'));
    stack.open(surface('c'));
    stack.close('b');

    expect(ids(stack)).toEqual(['a', 'c']);
  });

  it('ignores a close for something that is not open', () => {
    const stack = createOverlayStack();
    stack.open(surface('dialog'));
    stack.close('dialog');
    stack.close('dialog');

    expect(stack.top()).toBeNull();
  });

  it('replaces a second copy of one id and moves it to the top', () => {
    // React mounts effects twice in development strict mode. Stacking would
    // leave a surface behind that no unmount can ever pop, and the editor would
    // stay deaf to its own shortcuts for the rest of the session.
    const stack = createOverlayStack();
    stack.open(surface('dialog'));
    stack.open(surface('menu'));
    stack.open(surface('dialog'));

    expect(ids(stack)).toEqual(['menu', 'dialog']);
  });

  it('says whether a surface of a kind covers the window', () => {
    // The viewport stops drawing under a modal, not under a menu.
    const stack = createOverlayStack();
    stack.open(surface('menu', 'popover'));
    expect(stack.covers('popover')).toBe(true);
    expect(stack.covers('modal')).toBe(false);

    stack.open(surface('dialog', 'modal'));
    expect(stack.covers('modal')).toBe(true);
  });

  it('tells its subscribers of each change until they leave', () => {
    const stack = createOverlayStack();
    const listener = vi.fn();
    const leave = stack.subscribe(listener);
    stack.open(surface('dialog'));
    stack.close('dialog');
    stack.close('dialog');
    expect(listener).toHaveBeenCalledTimes(2);

    leave();
    stack.open(surface('dialog'));
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it('keeps one window’s surfaces out of another’s', () => {
    const first = createOverlayStack();
    const second = createOverlayStack();
    first.open(surface('dialog'));

    expect(second.covers()).toBe(false);
  });
});

describe('the stack in React', () => {
  function Probe() {
    return useOverlayStack().covers() ? 'covered' : 'uncovered';
  }

  it('is the provider’s', () => {
    const stack = createOverlayStack();
    stack.open(surface('dialog'));

    expect(renderToString(createElement(OverlayProvider, { stack, children: createElement(Probe) }))).toBe('covered');
  });

  it('throws without a provider, rather than leaving the shortcuts on under a surface', () => {
    expect(() => renderToString(createElement(Probe))).toThrow(/no OverlayProvider/);
  });
});

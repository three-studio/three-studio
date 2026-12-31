import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { OverlayProvider, TextPrompt, createOverlayStack, type TextPromptOptions } from '../src';

/*
 * A question opens on the name it proposes. Its field takes the keyboard as it
 * appears, with that name selected so that typing replaces it: one that was
 * filled a moment later had nothing to select, and what was typed went on the
 * end of the proposal.
 */

// There is no DOM here: what the prompt puts at the end of the body is read where the tree holds it.
vi.mock('react-dom', async (original) => ({
  ...(await original<typeof import('react-dom')>()),
  createPortal: (children: ReactNode) => children,
}));
vi.stubGlobal('document', { body: null });

/** The markup of a question's first render. */
function asked(prompt: TextPromptOptions): string {
  const question = createElement(TextPrompt, { prompt, onSubmit: () => {}, onCancel: () => {} });
  return renderToStaticMarkup(createElement(OverlayProvider, { stack: createOverlayStack(), children: question }));
}

describe('a question', () => {
  it('holds the name it proposes from its first render, ready to be accepted', () => {
    const markup = asked({ title: 'New Script', defaultValue: 'NewScript' });
    expect(markup).toContain('value="NewScript"');
    expect(markup).not.toContain('disabled=""');
  });

  it('says from its first render what is wrong with that name', () => {
    const markup = asked({
      title: 'New Script',
      defaultValue: 'NewScript',
      validate: (name) => (name === 'NewScript' ? 'A script has that name.' : null),
    });
    expect(markup).toContain('A script has that name.');
    expect(markup).toContain('disabled=""');
  });
});

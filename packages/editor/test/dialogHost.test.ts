import { OverlayProvider, createOverlayStack } from '@three-studio/ui';
import { createElement, isValidElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { currentContext } from '../src/commands/command';
import { projectSettings, studioSettings } from '../src/commands/projectCommands';
import { RegistriesContext } from '../src/registriesContext';
import { ServicesContext } from '../src/servicesContext';
import type { EditorServices } from '../src/services/services';
import type { EditorDialog } from '../src/services/ui';
import { Boundary, Contained } from '../src/shell/Contained';
import { shownDialog } from '../src/shell/DialogHost';
import { builtInRegistries } from './registries';
import { captureConsole, testServices } from './services';

/*
 * The window's one dialog, handed over whole by whoever opens it and drawn
 * contained: one that throws is said once and closed, and nothing of the
 * failure is left when it is opened again.
 */

// There is no DOM here: what a dialog puts at the end of the body is read where the tree holds it.
vi.mock('react-dom', async (original) => ({
  ...(await original<typeof import('react-dom')>()),
  createPortal: (children: ReactNode) => children,
}));
vi.stubGlobal('document', { body: null });

const registries = builtInRegistries();

/** The markup of the dialog a window shows, whole. */
function shown(services: EditorServices): string {
  const children = createElement(
    RegistriesContext.Provider,
    { value: registries },
    createElement(ServicesContext.Provider, { value: services }, shownDialog(services.ui.store.getState().dialog, services.ui.closeDialog)),
  );
  return renderToStaticMarkup(createElement(OverlayProvider, { stack: createOverlayStack(), children }));
}

/** What the window draws its dialog in, as React would mount it. */
function boundaryOf(services: EditorServices): Boundary {
  const element = shownDialog(services.ui.store.getState().dialog, services.ui.closeDialog);
  if (!isValidElement<Parameters<typeof Contained>[0]>(element)) throw new Error('no dialog is shown');
  expect(element.type).toBe(Contained);
  const { contribution, children, onFault } = element.props;
  return new Boundary({ console: services.console, contribution, fallback: null, children, onFault });
}

describe('the settings', () => {
  it('open on the page asked for: the project’s, or the editor’s', () => {
    const services = testServices({ registries });
    projectSettings.run(currentContext(registries, services));
    expect(shown(services)).toContain('>Project</h3>');
    studioSettings.run(currentContext(registries, services));
    expect(shown(services)).toContain('>Editor</h3>');
    services.ui.closeDialog();
    expect(shown(services)).toBe('');
  });
});

describe('a dialog', () => {
  const own: EditorDialog = { id: 'own.dialog', component: () => createElement('p', null, 'Own') };

  it('is drawn as it was handed over, and closes itself', () => {
    const services = testServices({ registries });
    const closing: EditorDialog = {
      id: 'own.closing',
      component: ({ onClose }) => {
        onClose();
        return null;
      },
    };
    services.ui.openDialog(own);
    expect(shown(services)).toBe('<p>Own</p>');
    services.ui.openDialog(closing);
    shown(services);
    expect(services.ui.store.getState().dialog).toBeNull();
  });

  it('that throws is said once and closed, and opens again afresh', () => {
    const services = testServices({ registries });
    const lines = captureConsole(services.console);

    for (let opened = 0; opened < 2; opened += 1) {
      services.ui.openDialog(own);
      const boundary = boundaryOf(services);
      expect(boundary.state.failed).toBe(false);
      boundary.componentDidCatch(new Error('boom'));
      expect(services.ui.store.getState().dialog).toBeNull();
    }

    expect(lines()).toHaveLength(1);
    expect(lines()[0]).toContain('The dialog own.dialog threw');
    expect(lines()[0]).toContain('boom');
  });
});

import { fixedId } from '@three-studio/core';
import { describe, expect, it } from 'vitest';
import { testServices } from './services';

/*
 * What a gesture asks of the window's chrome — a row renamed, the palette, a
 * panel brought forward — is the ui service's, one per window.
 */

describe('the ui service', () => {
  it('holds the row being renamed until the view ends it', () => {
    const { ui } = testServices();
    const crate = fixedId('entity', 'crate');
    ui.beginRename(crate);
    expect(ui.store.getState().renaming).toBe(crate);
    ui.endRename();
    expect(ui.store.getState().renaming).toBeNull();
  });

  it('opens and closes the palette', () => {
    const { ui } = testServices();
    ui.openPalette();
    expect(ui.store.getState().paletteOpen).toBe(true);
    ui.closePalette();
    expect(ui.store.getState().paletteOpen).toBe(false);
  });

  it('counts each request for a panel, a second one included', () => {
    const { ui } = testServices();
    ui.requestSceneSettings();
    ui.requestSceneSettings();
    ui.requestConsole();
    expect(ui.store.getState()).toMatchObject({ sceneSettingsRequests: 2, consoleRequests: 1 });
  });

  it("is one window's", () => {
    const first = testServices().ui;
    const second = testServices().ui;
    first.openPalette();
    expect(second.store.getState().paletteOpen).toBe(false);
  });
});

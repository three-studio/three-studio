import { describe, expect, it } from 'vitest';
import { platformKeys, showInFileManagerLabel } from '../src/platform';
import { testHost, testServices } from './services';

/*
 * One gesture — show a file where it lives — went by two names: `Show in Finder`,
 * typed into two toasts on every platform, and `Reveal in file manager` on two
 * tooltips of the Project panel. The words now come from one place, in the
 * platform's own.
 */
describe('the words for showing a file', () => {
  it("are the platform's own", () => {
    expect(showInFileManagerLabel('darwin')).toBe('Show in Finder');
    expect(showInFileManagerLabel('win32')).toBe('Show in Explorer');
    expect(showInFileManagerLabel('linux')).toBe('Show in File Manager');
  });
});

describe("the platform's modifier", () => {
  it('is Cmd on a Mac and Ctrl elsewhere', () => {
    const cmd = { metaKey: true, ctrlKey: false };
    const ctrl = { metaKey: false, ctrlKey: true };
    expect(platformKeys('darwin').hasModifier(cmd)).toBe(true);
    expect(platformKeys('darwin').hasModifier(ctrl)).toBe(false);
    expect(platformKeys('win32').hasModifier(ctrl)).toBe(true);
    expect(platformKeys('linux').hasModifier(cmd)).toBe(false);
  });

  /*
   * Read from the platform the host names, which the window's services hold.
   * It was read from `window.studio` when the module loaded: a test that stubbed
   * a bridge afterwards still ran on no platform at all.
   */
  it("is the window's host's", () => {
    const keysOn = (platform: 'darwin' | 'win32') =>
      testServices({ host: testHost({}, { platform }).bridge }).shortcuts.keys;
    expect(keysOn('darwin')).toMatchObject({ isMac: true, mod: '⌘', shift: '⇧' });
    expect(keysOn('win32')).toMatchObject({ isMac: false, mod: 'Ctrl+', shift: 'Shift+' });
  });
});

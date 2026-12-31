import { afterAll, beforeAll, describe, expect, it, onTestFinished } from 'vitest';
import type { ToolPointer } from '../src/viewport/toolSurface';
import { ViewportInput, type InputSubjects } from '../src/viewport/ViewportInput';

/*
 * Who gets the edit view's pointer: the camera, the gizmo, or the tool — and,
 * from the press of Play, none of them. The edit image stays on screen while
 * the game starts, and a press on it must neither fly the camera nor drag a
 * handle into an edit the scene lock refuses. The release is heard on the
 * window, so a click anywhere — the toolbar's Pause included — used to give the
 * camera back to a view the game was starting in.
 */

beforeAll(() => {
  // The release and the tool's moves are heard on the window.
  Object.assign(globalThis, { window: new EventTarget() });
});

afterAll(() => {
  Reflect.deleteProperty(globalThis, 'window');
});

/** A pointer event as the arbitration reads it: the button, the buttons held, where, and Alt. */
function pointer(type: string, init: { button?: number; buttons?: number; altKey?: boolean; clientX?: number } = {}): Event {
  return Object.assign(new Event(type), { button: 0, buttons: 0, clientX: 50, clientY: 50, altKey: false, ...init });
}

/** The arbitration on a canvas of its own, its subjects and its tool recording what they are told. */
function arbitration(options: { editorInput?: boolean; engaged?: boolean } = {}) {
  const calls: string[] = [];
  const note = (what: string) => (event: ToolPointer) => calls.push(`${what} ${event.clientX}`);
  const subjects: InputSubjects = {
    editorInput: options.editorInput ?? true,
    controls: { setEnabled: (on) => calls.push(`controls ${on ? 'on' : 'off'}`) },
    gizmo: {
      isEngaged: options.engaged ?? false,
      setEnabled: (on) => calls.push(`gizmo ${on ? 'on' : 'off'}`),
    },
    tool: {
      handlers: {
        press: note('press'),
        move: note('move'),
        release: (event, cancelled) => calls.push(`release ${event.clientX}${cancelled ? ' cancelled' : ''}`),
      },
      fault: () => calls.push('fault'),
    },
  };
  const canvas = new EventTarget();
  const input = new ViewportInput(canvas, subjects);
  input.installTool();
  onTestFinished(() => input.dispose());
  /** What the tool heard, the camera's and the gizmo's calls left out. */
  const heard = () => calls.filter((call) => !call.startsWith('controls') && !call.startsWith('gizmo'));
  return { calls, heard, canvas };
}

describe('the view’s pointer, once Play is pressed', () => {
  it('neither switches the handles off nor touches the camera on a right press', () => {
    const { calls, canvas } = arbitration({ editorInput: false });

    canvas.dispatchEvent(pointer('pointerdown', { button: 2 }));

    expect(calls).toEqual([]);
  });

  it('does not give the camera back at a release anywhere', () => {
    const { calls, canvas } = arbitration({ editorInput: false });

    window.dispatchEvent(pointer('pointerup'));
    window.dispatchEvent(pointer('pointercancel'));
    canvas.dispatchEvent(pointer('lostpointercapture'));

    expect(calls).toEqual([]);
  });

  it('reaches no tool: no press, no hover', () => {
    const { calls, canvas } = arbitration({ editorInput: false });

    canvas.dispatchEvent(pointer('pointerdown'));
    canvas.dispatchEvent(pointer('pointermove'));
    window.dispatchEvent(pointer('pointerup'));

    expect(calls).toEqual([]);
  });
});

describe('the view’s pointer, while the scene is edited', () => {
  it('gives the camera back at a release anywhere', () => {
    const { calls } = arbitration();

    window.dispatchEvent(pointer('pointerup'));

    expect(calls).toEqual(['controls on']);
  });

  it('hands a left press to the tool, then its moves and its release, on the window', () => {
    const { heard, canvas } = arbitration();

    canvas.dispatchEvent(pointer('pointerdown', { clientX: 10 }));
    window.dispatchEvent(pointer('pointermove', { buttons: 1, clientX: 20 }));
    window.dispatchEvent(pointer('pointerup', { clientX: 30 }));
    // After the release, a move is no longer the press's.
    window.dispatchEvent(pointer('pointermove', { clientX: 40 }));

    expect(heard()).toEqual(['press 10', 'move 20', 'release 30']);
  });

  it('ends the press as cancelled when the pointer is cancelled or its capture lost', () => {
    const { heard, canvas } = arbitration();

    canvas.dispatchEvent(pointer('pointerdown', { clientX: 10 }));
    canvas.dispatchEvent(pointer('lostpointercapture', { clientX: 11 }));
    canvas.dispatchEvent(pointer('pointerdown', { clientX: 12 }));
    window.dispatchEvent(pointer('pointercancel', { clientX: 13 }));

    expect(heard()).toEqual(['press 10', 'release 11 cancelled', 'press 12', 'release 13 cancelled']);
  });

  it('keeps right, middle and Alt presses for the camera, and a press the handles took for the gizmo', () => {
    const { heard, canvas } = arbitration();
    canvas.dispatchEvent(pointer('pointerdown', { button: 2 }));
    canvas.dispatchEvent(pointer('pointerdown', { button: 1 }));
    canvas.dispatchEvent(pointer('pointerdown', { altKey: true }));
    expect(heard()).toEqual([]);

    const onHandle = arbitration({ engaged: true });
    onHandle.canvas.dispatchEvent(pointer('pointerdown'));
    expect(onHandle.heard()).toEqual([]);
  });

  it('hands a hover to the tool: a move over the canvas with nothing held', () => {
    const { heard, canvas } = arbitration();

    canvas.dispatchEvent(pointer('pointermove', { clientX: 5 }));
    canvas.dispatchEvent(pointer('pointermove', { buttons: 2, clientX: 6 }));

    expect(heard()).toEqual(['move 5']);
  });
});

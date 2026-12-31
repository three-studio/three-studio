import { useLayoutEffect, useRef, useState } from 'react';
import { Floating } from './Floating';
import { focusAndSelect } from './focusAndSelect';
import { useOverlay } from './overlays';

export interface TextPromptOptions {
  title: string;
  label?: string;
  defaultValue?: string;
  placeholder?: string;
  confirmLabel?: string;
  /** Return a message to block confirmation, or `null` to allow it. */
  validate?: (value: string) => string | null;
}

export interface ConfirmOptions {
  title: string;
  /** What is about to happen, in the terms the user thinks in. */
  message: string;
  /** Lines of detail — what would break, what would be lost. */
  details?: readonly string[];
  confirmLabel?: string;
  /** Colours the confirm button as a destructive action. */
  destructive?: boolean;
  /**
   * A third answer, set apart on the left: Don't Save beside Save and Cancel.
   * Heard through `onAlternative`.
   */
  alternative?: { label: string };
}

/**
 * A prompt for one line of text, shown while `prompt` is set.
 *
 * Mounted once near a window's root, always in the tree, so any part of the UI
 * can ask for a name without owning a dialog of its own; the caller holds the
 * question and hears the answer. Both prompts are drawn by `Floating`, scrim
 * included: they are modals, and the topmost of them.
 */
export function TextPrompt({
  prompt,
  onSubmit: submit,
  onCancel: cancel,
}: {
  prompt: TextPromptOptions | null;
  onSubmit: (value: string) => void;
  onCancel: () => void;
}) {
  // Kept with the question it answers, so that the next one opens on its own
  // proposal, and from its first render: a field filled by an effect took the
  // keyboard while still empty, with nothing in it to select.
  const [typed, setTyped] = useState<{ readonly prompt: TextPromptOptions; readonly value: string } | null>(null);
  const field = useRef<HTMLInputElement>(null);

  // On each question rather than as the field mounts: one asked over another
  // finds the field already there.
  useLayoutEffect(() => focusAndSelect(field.current), [prompt]);

  useOverlay('modal', cancel, prompt !== null);

  if (!prompt) return null;

  const value = typed?.prompt === prompt ? typed.value : (prompt.defaultValue ?? '');
  const error = prompt.validate?.(value) ?? null;
  const canConfirm = value.trim() !== '' && error === null;

  return (
    <Floating
      layer="prompt"
      className="inset-0 flex items-start justify-center bg-black/50 pt-32"
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) cancel();
      }}
    >
      <form
        className="w-80 rounded-sm border border-line-soft bg-surface-2 p-3 shadow-xl shadow-black/50"
        onSubmit={(event) => {
          event.preventDefault();
          if (canConfirm) submit(value.trim());
        }}
      >
        <h2 className="mb-2 text-ink">{prompt.title}</h2>

        {prompt.label && <label className="mb-1 block text-2xs text-ink-muted">{prompt.label}</label>}
        <input
          ref={field}
          value={value}
          placeholder={prompt.placeholder}
          onChange={(event) => setTyped({ prompt, value: event.target.value })}
          className="w-full rounded-sm bg-surface-3 px-2 py-1.5 text-ink outline-none focus:ring-1 focus:ring-accent"
        />

        {error !== null && <p className="mt-1 text-2xs text-error">{error}</p>}

        <div className="mt-3 flex justify-end gap-2">
          <button
            type="button"
            onClick={cancel}
            className="rounded-sm px-3 py-1.5 text-2xs text-ink-muted hover:text-ink"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={!canConfirm}
            className="rounded-sm bg-accent px-3 py-1.5 text-2xs font-medium text-white hover:bg-accent/85 disabled:opacity-40"
          >
            {prompt.confirmLabel ?? 'OK'}
          </button>
        </div>
      </form>
    </Floating>
  );
}

/**
 * The yes-or-no counterpart, for actions no undo can take back.
 *
 * Cancel is the default focus and Escape cancels: the dangerous button should
 * never be the one a reflex press lands on.
 */
export function ConfirmPrompt({
  confirm,
  onAccept: accept,
  onAlternative: alternate,
  onCancel: cancel,
}: {
  confirm: ConfirmOptions | null;
  onAccept: () => void;
  /** For a confirmation that offers an `alternative`. */
  onAlternative?: () => void;
  onCancel: () => void;
}) {

  useOverlay('modal', cancel, confirm !== null);

  if (!confirm) return null;

  return (
    <Floating
      layer="prompt"
      className="inset-0 flex items-start justify-center bg-black/50 pt-32"
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) cancel();
      }}
    >
      <div className="w-96 rounded-sm border border-line-soft bg-surface-2 p-3 shadow-xl shadow-black/50">
        <h2 className="mb-1.5 text-ink">{confirm.title}</h2>
        <p className="text-2xs leading-relaxed text-ink-muted">{confirm.message}</p>

        {confirm.details && confirm.details.length > 0 && (
          <ul className="mt-2 max-h-40 overflow-auto rounded-sm bg-surface-1 p-2 text-2xs text-ink-dim">
            {/* Indexed: two objects can carry the same name, and often do. */}
            {confirm.details.map((line, index) => (
              <li key={`${index}:${line}`} className="truncate py-0.5">
                {line}
              </li>
            ))}
          </ul>
        )}

        <div className="mt-3 flex justify-end gap-2">
          {confirm.alternative && (
            // Apart from the other two, as macOS sets Don't Save: the answer
            // that loses work is never next to the one that keeps it.
            <button
              type="button"
              onClick={alternate}
              className="mr-auto rounded-sm px-3 py-1.5 text-2xs text-ink-muted hover:text-ink"
            >
              {confirm.alternative.label}
            </button>
          )}
          <button
            type="button"
            ref={(element) => element?.focus({ preventScroll: true })}
            onClick={cancel}
            className="rounded-sm px-3 py-1.5 text-2xs text-ink-muted hover:text-ink"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={accept}
            className={`rounded-sm px-3 py-1.5 text-2xs font-medium text-white ${
              confirm.destructive ? 'bg-error hover:bg-error/85' : 'bg-accent hover:bg-accent/85'
            }`}
          >
            {confirm.confirmLabel ?? 'OK'}
          </button>
        </div>
      </div>
    </Floating>
  );
}

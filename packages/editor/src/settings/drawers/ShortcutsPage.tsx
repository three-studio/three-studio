import type { CommandId, shortcutsBindings } from '@three-studio/core';
import { Field, tooltip } from '@three-studio/ui';
import { X } from 'lucide-react';
import { useState, type KeyboardEvent } from 'react';
import { currentContext } from '../../commands/command';
import { useRegistries } from '../../registriesContext';
import { useServices } from '../../servicesContext';
import {
  defaultBindings,
  shortcutTable,
  type KeyPress,
  type ShortcutBinding,
  type ShortcutsService,
} from '../../services/shortcuts';
import type { DrawerProps } from '../drawer';
import { INPUT } from '../DerivedRow';

/** The author's bindings, as `shortcuts.bindings` holds them: a key to a command, or `null` to silence it. */
type Overrides = typeof shortcutsBindings.default;

/** A key in force for this command, in the table's order: the first the one a menu shows. */
export function keysOf(table: ReadonlyMap<ShortcutBinding, CommandId | null>, command: CommandId): ShortcutBinding[] {
  return [...table].filter(([, bound]) => bound === command).map(([binding]) => binding);
}

/**
 * The overrides with `binding` running `value` — a command, or nothing.
 *
 * An override equal to the default is dropped rather than written: a key put
 * back where it came from leaves no trace, so a later change of the default —
 * a module's new version — reaches it. Taking a key another command runs is
 * the same write, and frees it there: the table is keyed by binding.
 */
function bound(overrides: Overrides, defaults: ReadonlyMap<ShortcutBinding, CommandId>, binding: ShortcutBinding, value: CommandId | null): Overrides {
  const next = { ...overrides };
  if ((defaults.get(binding) ?? null) === value) delete next[binding];
  else next[binding] = value;
  return next;
}

export function withKey(overrides: Overrides, defaults: ReadonlyMap<ShortcutBinding, CommandId>, binding: ShortcutBinding, command: CommandId): Overrides {
  return bound(overrides, defaults, binding, command);
}

/** Without `binding`: a default is silenced with `null`, an override of the author's dropped. */
export function withoutKey(overrides: Overrides, defaults: ReadonlyMap<ShortcutBinding, CommandId>, binding: ShortcutBinding): Overrides {
  return bound(overrides, defaults, binding, null);
}

/** Whether an override concerns this command: it names it, or it changed one of its default keys. */
function touches(defaults: ReadonlyMap<ShortcutBinding, CommandId>, command: CommandId, [binding, value]: [string, CommandId | null]): boolean {
  return value === command || defaults.get(binding) === command;
}

/**
 * The command back to the keys it declares: every override that names it or
 * changed one of its defaults dropped — a key another command took from it
 * included, since Reset promises the defaults.
 */
export function withReset(overrides: Overrides, defaults: ReadonlyMap<ShortcutBinding, CommandId>, command: CommandId): Overrides {
  return Object.fromEntries(Object.entries(overrides).filter((entry) => !touches(defaults, command, entry)));
}

/** What a press does while a command waits for its key: Escape cancels; a press no binding names is not taken. */
export function pressOf(
  shortcuts: Pick<ShortcutsService, 'bindingOf'>,
  event: KeyPress,
): { readonly kind: 'cancel' } | { readonly kind: 'key'; readonly binding: ShortcutBinding } | null {
  if (event.key === 'Escape' && !event.shiftKey) return { kind: 'cancel' };
  const binding = shortcuts.bindingOf(event);
  return binding === null ? null : { kind: 'key', binding };
}

const CHIP = 'inline-flex items-center gap-0.5 rounded-xs border border-line-soft bg-surface-0 px-1.5 py-0.5 text-2xs text-ink';
const LINK = 'rounded-sm px-1.5 py-0.5 text-2xs text-ink-muted hover:bg-surface-3 hover:text-ink';

/**
 * `shortcuts.bindings`' drawer: every registered command with its keys under
 * the draft, each removable, a key added by pressing it, a command reset to
 * the keys it declares; then the tools' keys, read only.
 *
 * The window's keys change at Save, through the setting — the shortcuts
 * service follows it —, never as a key is pressed here: Cancel must leave
 * every key where it was.
 *
 * The tools' keys are listed and not editable: they are places on the
 * keyboard, under the same finger on every layout, not bindings (`ShortcutBinding`).
 */
export function ShortcutsPage({ value, onChange }: DrawerProps<Overrides>) {
  const registries = useRegistries();
  const services = useServices();
  const { shortcuts } = services;
  const commands = registries.commands.values();
  // The registries are complete before the first render, so once per opening.
  const [defaults] = useState(() => defaultBindings(commands, shortcuts.keys.isMac));
  const [filter, setFilter] = useState('');
  const [waiting, setWaiting] = useState<CommandId | null>(null);
  const [conflict, setConflict] = useState<{ readonly command: CommandId; readonly binding: ShortcutBinding; readonly owner: CommandId } | null>(null);

  const table = shortcutTable(commands, shortcuts.keys.isMac, value);
  const ctx = currentContext(registries, services);
  // A command's label is contained where it is declared (`defineCommand`).
  const labelOf = (id: CommandId) => registries.commands.get(id)?.label(ctx) ?? id;
  const needle = filter.trim().toLowerCase();
  const rows = commands.map((command) => ({ id: command.id, label: command.label(ctx) })).filter((row) => row.label.toLowerCase().includes(needle));
  const tools = registries.tools.values().filter((tool) => tool.label.toLowerCase().includes(needle));

  const onPress = (command: CommandId) => (event: KeyboardEvent<HTMLButtonElement>) => {
    // Every press is the capture's, whatever it makes: none reaches the
    // window's keys — a bare W would change the view's tool behind the dialog,
    // an Escape close it.
    event.stopPropagation();
    if (event.key === 'Tab') return;
    const press = pressOf(shortcuts, event);
    if (press === null) return;
    event.preventDefault();
    setWaiting(null);
    if (press.kind === 'cancel') return;
    const owner = table.get(press.binding) ?? null;
    if (owner === command) return;
    if (owner === null) onChange(withKey(value, defaults, press.binding, command));
    else setConflict({ command, binding: press.binding, owner });
  };

  return (
    <div className="flex flex-col gap-1">
      <input value={filter} onChange={(event) => setFilter(event.target.value)} placeholder="Filter" aria-label="Filter commands" className={INPUT} />
      {rows.map(({ id, label }) => (
        <div key={id} className="flex flex-col border-b border-line-soft py-1">
          <div className="flex items-center gap-1.5">
            <span className="min-w-0 flex-1 truncate text-2xs text-ink">{label}</span>
            {keysOf(table, id).map((binding) => (
              <span key={binding} className={CHIP}>
                {shortcuts.format(binding)}
                <button
                  type="button"
                  aria-label={`Remove ${shortcuts.format(binding)}`}
                  onClick={() => onChange(withoutKey(value, defaults, binding))}
                  className="text-ink-dim hover:text-error"
                >
                  <X size={10} />
                </button>
              </span>
            ))}
            <button
              type="button"
              onClick={() => {
                setConflict(null);
                setWaiting(id);
              }}
              onKeyDown={waiting === id ? onPress(id) : undefined}
              onBlur={() => setWaiting((before) => (before === id ? null : before))}
              className={LINK}
            >
              {waiting === id ? 'Press a key…' : 'Add Key…'}
            </button>
            <button
              type="button"
              disabled={!Object.entries(value).some((entry) => touches(defaults, id, entry))}
              {...tooltip('Back to its own keys')}
              onClick={() => onChange(withReset(value, defaults, id))}
              className={`${LINK} disabled:opacity-40 disabled:hover:bg-transparent`}
            >
              Reset
            </button>
          </div>
          {conflict?.command === id && (
            <div className="flex items-center gap-1.5 pt-1 text-2xs text-warn">
              <span className="flex-1">
                {shortcuts.format(conflict.binding)} is used by {labelOf(conflict.owner)}
              </span>
              <button
                type="button"
                onClick={() => {
                  onChange(withKey(value, defaults, conflict.binding, id));
                  setConflict(null);
                }}
                className={LINK}
              >
                Take
              </button>
              <button type="button" onClick={() => setConflict(null)} className={LINK}>
                Cancel
              </button>
            </div>
          )}
        </div>
      ))}
      {tools.length > 0 && (
        <Field label="Tools" hint="Picked by a key's place on the keyboard, whatever its letter: not rebound here.">
          {tools.map((tool) => (
            <div key={tool.id} className="flex items-center gap-1.5 py-1">
              <span className="min-w-0 flex-1 truncate text-2xs text-ink">{tool.label}</span>
              {tool.key !== undefined && <span className={CHIP}>{shortcuts.positionalKeyLabel(tool.key)}</span>}
              <span className="text-2xs text-ink-dim">by position</span>
            </div>
          ))}
        </Field>
      )}
    </div>
  );
}

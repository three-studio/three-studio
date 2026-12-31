import type { Disposable } from './disposable';

/**
 * A table of definitions, filled by activation: component types, systems,
 * behaviours, importers.
 *
 * One class for all of them. Each had its own map, its own spelling of register,
 * look up and list, and three of them replaced a second registration in
 * silence, so which of two definitions of one id ran depended on the order a
 * bundler happened to evaluate modules in.
 *
 * Made by a composition root, or a test, and handed down: never a module's own,
 * which would make what is registered depend on what happens to be imported.
 */
export class Registry<Id extends string, Entry extends { readonly id: Id }> {
  private readonly entries = new Map<Id, Entry>();
  /**
   * The entries in order, as one array rebuilt on each change, so a caller
   * listing them per render or per file allocates nothing.
   */
  private listed: readonly Entry[] = [];

  /**
   * `kind` names what it holds, for the refusal: `'component type'`,
   * `'importer'`. `orderOf` reads the rank its entries declare, where their
   * order is seen or felt: left to registration, a module's would always come
   * after the kernel's, and a built-in would move the day it became a module.
   */
  constructor(
    private readonly kind: string,
    private readonly orderOf?: (entry: Entry) => number,
  ) {}

  /**
   * Files `entry` under its own id. Throws when the id is taken: two modules
   * claiming one id fail at start-up, by name, instead of the second winning.
   *
   * Disposing the result removes this entry, once. A registration disposed and
   * then disposed again does nothing, even if its id has been registered anew
   * meanwhile: what it removes is itself, never whatever sits under the id.
   */
  register(entry: Entry): Disposable {
    if (this.entries.has(entry.id)) {
      throw new Error(`The ${this.kind} "${entry.id}" is already registered.`);
    }
    this.entries.set(entry.id, entry);
    this.list();

    let registered = true;
    return {
      dispose: () => {
        if (!registered) return;
        registered = false;
        this.entries.delete(entry.id);
        this.list();
      },
    };
  }

  get(id: Id): Entry | undefined {
    return this.entries.get(id);
  }

  /** By the rank they declare, else in registration order. The same array until the next registration or disposal. */
  values(): readonly Entry[] {
    return this.listed;
  }

  private list(): void {
    const { orderOf } = this;
    const entries = [...this.entries.values()];
    // Stable: two of one rank keep the order they registered in.
    this.listed = orderOf === undefined ? entries : entries.sort((a, b) => orderOf(a) - orderOf(b));
  }
}

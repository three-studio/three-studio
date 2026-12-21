import type { StoreApi } from 'zustand';

/**
 * What a service shows of its store: read and watched, never written from
 * outside.
 *
 * Each service makes its store inside its factory and changes it only through
 * its own methods, so a state change has one place to be looked for. React
 * reads it with zustand's `useStore(store, selector)`, code outside React with
 * `getState()` and `subscribe()`.
 */
export type ReadonlyStore<S> = Pick<StoreApi<S>, 'getState' | 'getInitialState' | 'subscribe'>;

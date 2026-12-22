import type { Project } from '../project';

/** What a handler is given of the call it answers. */
export interface BackendCall {
  readonly host: BackendHost;
}

/**
 * What the app's process offers its features. One per process, made by the
 * main's root.
 *
 * Apart from `ProjectHost`, which is what a project needs wherever it runs, a
 * command line included: this one is the app's.
 */
export interface BackendHost {
  /** The open project; refused when there is none. */
  project(): Project;
}

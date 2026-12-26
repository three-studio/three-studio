import { pageAudio } from '../pageAudio';

/**
 * What time it is for one engine: the page's, less every moment its host held it.
 *
 * Web Audio plays by the page's clock, which nothing stops but suspending the
 * context every engine shares. Counted on this one, what a voice counts — how
 * far in it is, its delay, its fades, its end — stands still with a held game,
 * whatever a step asks of it meanwhile.
 */
export class EngineClock {
  /** How far behind the page's it runs: how long it was held, in all. */
  private behind = 0;
  /** What it stands at while it is held. */
  private stoodAt: number | null = null;

  get now(): number {
    return this.stoodAt ?? pageNow() - this.behind;
  }

  get suspended(): boolean {
    return this.stoodAt !== null;
  }

  setSuspended(suspended: boolean): void {
    const { now } = this;
    if (!suspended) this.behind = pageNow() - now;
    this.stoodAt = suspended ? now : null;
  }

  /** When the page's clock will read what this one calls `time`, unless it is held before. */
  onPage(time: number): number {
    return time + this.behind;
  }
}

/** Nothing yet, until something opens the page's output: a context's clock starts there too. */
function pageNow(): number {
  return pageAudio().opened?.currentTime ?? 0;
}

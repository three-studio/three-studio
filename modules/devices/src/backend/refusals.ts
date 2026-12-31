/**
 * How long a refused certificate waits for that address to get through before
 * the address is listed as waiting. A browser that has accepted the
 * certificate may still refuse it on each new connection, then connect again
 * at once past the error — Electron's does — so only a refusal that nothing
 * follows is a browser held at the warning.
 */
const REFUSAL_GRACE_MS = 1_000;

/**
 * Addresses whose browser refused the certificate, until a request from one is
 * answered — which is that browser having accepted it. For one run of the
 * server alone: a start, a stop or a change of transport begins it again.
 */
export class Refusals {
  private readonly waiting = new Set<string>();
  /** Refusals waiting out `REFUSAL_GRACE_MS`, by address. */
  private readonly refusing = new Map<string, ReturnType<typeof setTimeout>>();

  constructor(
    private readonly onChange: () => void,
    private readonly trace: (line: string) => void,
  ) {}

  list(): string[] {
    return [...this.waiting];
  }

  /**
   * A browser refused the certificate. Unless that address gets through within
   * the grace, it is listed until a request from it is answered, so that the
   * editor can say which device is held at the warning, waiting for someone to
   * accept.
   */
  refused(address: string, code: string): void {
    if (this.waiting.has(address) || this.refusing.has(address)) return;
    const timer = setTimeout(() => {
      this.refusing.delete(address);
      this.waiting.add(address);
      this.trace(`${address} refused the certificate (${code})`);
      this.onChange();
    }, REFUSAL_GRACE_MS);
    // Never what keeps the app alive.
    timer.unref();
    this.refusing.set(address, timer);
  }

  /** A request at all, from an address that refused: its handshake went through this time, so its browser has accepted it. */
  accepted(address: string): void {
    clearTimeout(this.refusing.get(address));
    this.refusing.delete(address);
    if (this.waiting.delete(address)) this.onChange();
  }

  /** The refusals of the run before are nobody's. */
  forget(): void {
    for (const timer of this.refusing.values()) clearTimeout(timer);
    this.refusing.clear();
    this.waiting.clear();
  }
}

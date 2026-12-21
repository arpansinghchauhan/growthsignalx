import type { Clock } from './clock';

/**
 * One request at a time per host, with at least `gapMs` between the end of one request and the
 * start of the next (ADR-0004). Different hosts do not wait for each other.
 *
 * The gate lives in one process. Two workers (or a worker and `pnpm reach`) each have their own,
 * so together they can reach a host more often than every `gapMs`. Run one fetch worker, or add a
 * shared lock (database or Redis) before running more.
 */
export class HostGate {
  private readonly tails = new Map<string, Promise<void>>();
  private readonly readyAt = new Map<string, number>();

  constructor(
    private readonly clock: Clock,
    private readonly gapMs: number,
  ) {}

  /** Resolves when the host may be called. Call the returned function when the request is over. */
  async acquire(host: string): Promise<() => void> {
    const previous = this.tails.get(host) ?? Promise.resolve();
    let release!: () => void;
    const done = new Promise<void>((resolve) => (release = resolve));
    this.tails.set(
      host,
      previous.then(() => done),
    );
    await previous;
    const wait = (this.readyAt.get(host) ?? 0) - this.clock.now();
    if (wait > 0) await this.clock.sleep(wait);
    return () => {
      this.readyAt.set(host, this.clock.now() + this.gapMs);
      release();
    };
  }
}

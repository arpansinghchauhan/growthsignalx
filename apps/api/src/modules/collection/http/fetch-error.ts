import type { FetchErrorKind } from '../../../core/database/generated/client';

export type { FetchErrorKind };

/** A collection failure that the fetch job records on the FetchRun (Feature003 §3). */
export class FetchError extends Error {
  constructor(
    readonly kind: FetchErrorKind,
    message: string,
    readonly httpStatus?: number,
    /** True when robots.txt refused this one address (kind `blocked`): it says nothing about the rest of the source. */
    readonly robotsRefused = false,
  ) {
    super(message);
    this.name = 'FetchError';
  }

  /**
   * These never get another try in the same run: the source is marked unavailable. A robots.txt
   * refusal only skips the address it names, so it is not one of them.
   */
  get stopsRun(): boolean {
    return this.kind === 'tls' || (this.kind === 'blocked' && !this.robotsRefused);
  }
}

import type { FetchErrorKind } from '../../../core/database/generated/client';

export type { FetchErrorKind };

/** A collection failure that the fetch job records on the FetchRun (Feature003 §3). */
export class FetchError extends Error {
  constructor(
    readonly kind: FetchErrorKind,
    message: string,
    readonly httpStatus?: number,
  ) {
    super(message);
    this.name = 'FetchError';
  }

  /** These two never get another try in the same run: the source is marked unavailable. */
  get stopsRun(): boolean {
    return this.kind === 'tls' || this.kind === 'blocked';
  }
}

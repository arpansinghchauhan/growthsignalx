/**
 * The durable outcome of a personal-data check that did not certify, kept in the existing `IntakeItem.error` text (no schema
 * change): `pii_incomplete:<reason>#<attempts>@v<version>` for a finished run that could not certify, and
 * `pii_failed:<reason>#<attempts>@v<version>` for a run that failed before anything was saved, and
 * `pii_attempt:started#<attempts>@v<version>` written when an attempt is RESERVED (before any model work, under the record lock) (model transport error, a
 * missing document). `version` is the record version the attempts were made at: a marker for an EARLIER version is history
 * and never blocks a check of a later one. At `PII_MAX_ATTEMPTS` the record is terminal at that version.
 */
export type PiiMarkerKind = 'attempt' | 'incomplete' | 'failed';

export interface PiiMarker {
  kind: PiiMarkerKind;
  reason: string;
  attempts: number;
  version: number;
}

export function formatPiiMarker(marker: PiiMarker): string {
  return `pii_${marker.kind}:${marker.reason}#${marker.attempts}@v${marker.version}`;
}

export function parsePiiMarker(error: string | null | undefined): PiiMarker | null {
  const match = /^pii_(attempt|incomplete|failed):([^#]*)#(\d+)@v(\d+)$/.exec(error ?? '');
  if (!match) return null;
  return {
    kind: match[1] as PiiMarkerKind,
    reason: match[2]!,
    attempts: Number(match[3]),
    version: Number(match[4]),
  };
}

/** Attempts already made at `version`, over every intake item of the record (history at other versions counts for nothing). */
export function attemptsAt(errors: (string | null | undefined)[], version: number): number {
  let most = 0;
  for (const error of errors) {
    const marker = parsePiiMarker(error);
    if (marker && marker.version === version) most = Math.max(most, marker.attempts);
  }
  return most;
}

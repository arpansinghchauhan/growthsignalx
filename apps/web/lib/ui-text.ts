import hi from '../i18n/hi.json';

/** Text catalogue for the shared components (Hindi; the English file is kept in step by a test). */
export const ui = hi.ui;

/** Replaces `{name}` markers in a catalogue string. Unknown markers are left as they are. */
export function fill(template: string, params: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (marker, key: string) =>
    key in params ? String(params[key]) : marker,
  );
}

/** Days left from today's IST calendar date to the last date, whole days (both `YYYY-MM-DD`). */
export function daysBetween(today: string, lastDate: string): number {
  const ms = (d: string) => Date.parse(`${d}T00:00:00Z`);
  return Math.round((ms(lastDate) - ms(today)) / 86_400_000);
}

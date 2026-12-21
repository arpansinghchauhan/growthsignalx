import { isIP } from 'node:net';
import { isBlockedAddress } from '../http/address-guard';
import { parseIsoDate } from '../../../shared/utils/dates';

// Whole month names only: "Decision" or "Marching" must not read as December or March.
const MONTH_NAMES = [
  ['jan', 'january'],
  ['feb', 'february'],
  ['mar', 'march'],
  ['apr', 'april'],
  ['may', 'may'],
  ['jun', 'june'],
  ['jul', 'july'],
  ['aug', 'august'],
  ['sep', 'sept', 'september'],
  ['oct', 'october'],
  ['nov', 'november'],
  ['dec', 'december'],
];
const MONTHS = new Map<string, number>(
  MONTH_NAMES.flatMap((names, index) => names.map((name) => [name, index + 1] as const)),
);

/** Collapses whitespace (including non-breaking spaces) so listing text compares and stores cleanly. */
export function cleanText(value: string | undefined | null): string {
  return (value ?? '').replace(/[\s\u00a0]+/g, ' ').trim();
}

/** An address from a page, made absolute against the page's own address. Not-a-link values give null. */
export function absoluteUrl(href: string | undefined, base: string): string | null {
  const value = cleanText(href);
  if (!value || value.startsWith('#') || /^(javascript|mailto|tel):/i.test(value)) return null;
  try {
    const url = new URL(value, base);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : null;
  } catch {
    return null;
  }
}

function toIso(year: number, month: number, day: number): string | null {
  const iso = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  try {
    parseIsoDate(iso);
  } catch {
    return null;
  }
  // `parseIsoDate` may accept rolled-over days (31 Feb); compare through a real calendar date.
  const check = new Date(`${iso}T00:00:00Z`);
  return check.getUTCFullYear() === year &&
    check.getUTCMonth() + 1 === month &&
    check.getUTCDate() === day
    ? iso
    : null;
}

/**
 * The first date written in a text, as `YYYY-MM-DD`: `31/12/2026`, `31-12-2026`, `31.12.2026`,
 * `18/Nov/2026`, `18 Nov 2026` or `2026-12-31`. Day-first, as on Indian government sites.
 * Text with no valid date gives null; a two-digit year is not guessed at.
 */
export function findDate(text: string | undefined | null): string | null {
  const value = cleanText(text);
  const numeric = /(?<!\d)(\d{1,2})\s*[/.-]\s*(\d{1,2})\s*[/.-]\s*(\d{4})(?!\d)/.exec(value);
  if (numeric) {
    const iso = toIso(Number(numeric[3]), Number(numeric[2]), Number(numeric[1]));
    if (iso) return iso;
  }
  const named = /(?<!\d)(\d{1,2})[\s/.-]+([A-Za-z]{3,9})[\s/.,-]+(\d{4})(?!\d)/.exec(value);
  if (named) {
    const month = MONTHS.get(named[2]!.toLowerCase());
    if (month) {
      const iso = toIso(Number(named[3]), month, Number(named[1]));
      if (iso) return iso;
    }
  }
  const isoText = /(?<!\d)(\d{4})-(\d{2})-(\d{2})(?!\d)/.exec(value);
  return isoText ? toIso(Number(isoText[1]), Number(isoText[2]), Number(isoText[3])) : null;
}

/** Whether an address points at a document rather than another web page. */
export function isDocumentLink(url: string): boolean {
  return /\.(pdf|docx?|xlsx?|zip)(?:[?#]|$)/i.test(new URL(url).pathname + new URL(url).search);
}

/**
 * Whether a collected link may be stored and fetched. Always refused: anything but http(s), `localhost`
 * and literal private, loopback or link-local addresses. With `allowedHosts` the link must also be
 * `https` and on one of those hosts or their subdomains (an off-host or plain-http link is not a
 * notice of this source).
 */
export function isCollectableLink(url: string, allowedHosts?: readonly string[]): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (host === 'localhost' || host.endsWith('.localhost')) return false;
  if (isIP(host) !== 0 && isBlockedAddress(host)) return false;
  if (!allowedHosts) return true;
  if (parsed.protocol !== 'https:') return false;
  return allowedHosts.some((allowed) => {
    const name = allowed.toLowerCase();
    return host === name || host.endsWith(`.${name}`);
  });
}

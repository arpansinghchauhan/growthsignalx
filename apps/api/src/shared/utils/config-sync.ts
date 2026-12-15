import { isDeepStrictEqual } from 'node:util';

/** Whether a stored row already holds every value the config file asks for. */
export function matchesConfig(row: object, wanted: object): boolean {
  const stored = row as Record<string, unknown>;
  return Object.entries(wanted).every(([key, value]) => isDeepStrictEqual(stored[key], value));
}

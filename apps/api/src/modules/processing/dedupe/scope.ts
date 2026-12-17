export type RecordScopeName = 'city' | 'city_area' | 'up_state' | 'national';

/**
 * The scope of a new record (Feature004 §3 Cities). A source of one city makes a city record
 * unless the document itself is wider; a shared (state or national) source never makes a city
 * record, because it belongs to no city: `up_state` unless the document is national.
 * Triage "none" cannot reach here for a normal item; a rescued one is treated as city-level.
 */
export function resolveScope(
  sourceCityId: string | null | undefined,
  relevance: string | null | undefined,
): RecordScopeName {
  if (sourceCityId) {
    if (relevance === 'national') return 'national';
    if (relevance === 'up_state') return 'up_state';
    return relevance === 'city_area' ? 'city_area' : 'city';
  }
  return relevance === 'national' ? 'national' : 'up_state';
}

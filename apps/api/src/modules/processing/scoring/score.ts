import { daysBetween } from '../../../shared/utils/dates';
import type { ScoringConfig } from './scoring-config';

export type Lane = 'fast' | 'normal' | 'deep';
export type AvailabilityState = 'open' | 'closing_soon' | 'closed' | 'evergreen' | 'unknown';

/** The facts about a record that scoring and availability read (dates are `YYYY-MM-DD`). */
export interface ScoringInput {
  contentType: string;
  scope: string;
  hasBenefitAmount: boolean;
  visualPotential: boolean;
  lastDate: string | null;
  eventDate: string | null;
  opensOn: string | null;
}

/** The date the clock runs to: the last date to act, else the event date. */
function deadlineOf(input: ScoringInput): string | null {
  return input.lastDate ?? input.eventDate;
}

/** Whole days to the deadline; null when there is none or it has passed (nothing left to act on). */
export function daysLeft(input: ScoringInput, today: string): number | null {
  const date = deadlineOf(input);
  if (!date) return null;
  const days = daysBetween(today, date);
  return days < 0 ? null : days;
}

function urgencyTerm(days: number | null, config: ScoringConfig): number {
  if (days === null) return config.urgencyNone;
  const band = config.urgencyDays.find((entry) => days <= entry.max);
  return band ? band.value : config.urgencyNone;
}

/** `round(100 × (0.35·M + 0.25·U + 0.20·R + 0.10·K + 0.10·V))` (Feature004 §5), 0..100. */
export function attentionScore(input: ScoringInput, today: string, config: ScoringConfig): number {
  const moneyKey =
    input.contentType === 'benefit' && input.hasBenefitAmount
      ? 'benefit_with_amount'
      : input.contentType;
  const w = config.weights;
  const sum =
    w.money * (config.money[moneyKey] ?? 0) +
    w.urgency * urgencyTerm(daysLeft(input, today), config) +
    w.reach * (config.reach[input.contentType] ?? 0) +
    w.local * (config.local[input.scope] ?? 0) +
    w.visual * (input.visualPotential ? 1 : 0);
  return Math.min(100, Math.max(0, Math.round(100 * sum)));
}

/** fast: alert, price_change · normal: deadline, or opportunity with ≤7 days left · deep: the rest. */
export function urgencyLane(input: ScoringInput, today: string): Lane {
  if (input.contentType === 'alert' || input.contentType === 'price_change') return 'fast';
  if (input.contentType === 'deadline') return 'normal';
  if (input.contentType === 'opportunity') {
    const days = daysLeft(input, today);
    if (days !== null && days <= 7) return 'normal';
  }
  return 'deep';
}

/**
 * closed: `lastDate` before today (IST) · closing_soon: ≤7 days left · open: `lastDate` today or
 * later, or `opensOn` reached with no last date · evergreen: the type has no dates by nature ·
 * unknown: anything else. `datedType` is false for such types (see `isDatedType`).
 */
export function availabilityOf(
  input: ScoringInput,
  today: string,
  config: ScoringConfig,
  datedType: boolean,
): AvailabilityState {
  if (input.lastDate) {
    const days = daysBetween(today, input.lastDate);
    if (days < 0) return 'closed';
    return days <= config.closingSoonDays ? 'closing_soon' : 'open';
  }
  if (input.opensOn && daysBetween(input.opensOn, today) >= 0) return 'open';
  return datedType ? 'unknown' : 'evergreen';
}

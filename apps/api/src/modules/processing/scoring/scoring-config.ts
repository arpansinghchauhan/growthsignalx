import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { z } from 'zod';

const unit = z.number().min(0).max(1);
const byType = z.record(z.string(), unit);

const scoringSchema = z
  .object({
    weights: z
      .object({ money: unit, urgency: unit, reach: unit, local: unit, visual: unit })
      .strict(),
    money: byType,
    urgency_days: z.array(z.object({ max: z.number().min(0), value: unit }).strict()).min(1),
    urgency_none: unit,
    reach: byType,
    local: z.record(z.string(), unit),
    closing_soon_days: z.number().int().min(0),
  })
  .strict();

export interface ScoringConfig {
  weights: { money: number; urgency: number; reach: number; local: number; visual: number };
  money: Record<string, number>;
  /** Sorted by `max` ascending. */
  urgencyDays: { max: number; value: number }[];
  urgencyNone: number;
  reach: Record<string, number>;
  local: Record<string, number>;
  closingSoonDays: number;
}

/** Reads `config/shared/scoring.yaml`; an unknown key or a value outside 0..1 fails the load. */
export function loadScoringConfig(configDir: string): ScoringConfig {
  const path = join(configDir, 'shared', 'scoring.yaml');
  const parsed = scoringSchema.safeParse(parse(readFileSync(path, 'utf8')));
  if (!parsed.success) {
    throw new Error(
      `Invalid config file ${path}: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`,
    );
  }
  const data = parsed.data;
  return {
    weights: data.weights,
    money: data.money,
    urgencyDays: [...data.urgency_days].sort((a, b) => a.max - b.max),
    urgencyNone: data.urgency_none,
    reach: data.reach,
    local: data.local,
    closingSoonDays: data.closing_soon_days,
  };
}

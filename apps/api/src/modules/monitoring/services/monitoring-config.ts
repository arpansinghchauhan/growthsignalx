import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { z } from 'zod';

const hour = z.number().int().min(0).max(23);
const positive = z.number().positive();

const monitoringSchema = z
  .object({
    sourceFailures: z.number().int().min(1),
    expiringSources: z.array(z.string().min(1)),
    expiringDeadlineHourIst: hour,
    checklistDeadlineHourIst: hour,
    summaryHourIst: hour,
    queueBacklog: z.object({ maxPending: z.number().int().min(0), minutes: positive }).strict(),
    aiFailures: z
      .object({
        maxRatio: z.number().min(0).max(1),
        windowHours: positive,
        minSamples: z.number().int().min(1),
      })
      .strict(),
    reviewBacklog: z.object({ fastHours: positive, anyDays: positive }).strict(),
    deadlineWithinDays: z.number().int().min(0),
    notifyMinIntervalHours: positive,
  })
  .strict();

export type MonitoringConfig = z.infer<typeof monitoringSchema>;

export const MONITORING_CONFIG = Symbol('MONITORING_CONFIG');

export function loadMonitoringConfig(configDir: string): MonitoringConfig {
  const path = join(configDir, 'shared', 'monitoring.yaml');
  const parsed = monitoringSchema.safeParse(parse(readFileSync(path, 'utf8')));
  if (!parsed.success) {
    throw new Error(
      `Invalid config file ${path}: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`,
    );
  }
  return parsed.data;
}

import type { HealthAlert, Prisma } from '../../../core/database/generated/client';
import { AlertChanges, HealthAlertRepository } from '../repositories/health-alert.repository';

/** What the notifier remembers about an alert, kept in `HealthAlert.details`. */
export interface AlertDetails {
  notification?: { at: string; severity: HealthAlert['severity'] };
  /** IST date of the last daily summary that listed the alert. */
  summaryDate?: string;
  [key: string]: unknown;
}

export function detailsOf(alert: Pick<HealthAlert, 'details'>): AlertDetails {
  const { details } = alert;
  return typeof details === 'object' && details !== null && !Array.isArray(details)
    ? (details as AlertDetails)
    : {};
}

export const asJson = (details: AlertDetails) => details as Prisma.InputJsonValue;

/**
 * Changes an alert from its current state. The check job and the event listeners can touch one row
 * at once, so a lost race reads again. `change` returns null to leave the row alone. Returns the row
 * as it was read for the write that succeeded, or null.
 */
export async function modifyAlert(
  alerts: HealthAlertRepository,
  id: string,
  change: (current: HealthAlert) => AlertChanges | null,
): Promise<HealthAlert | null> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const current = await alerts.findById(id);
    if (!current) return null;
    const changes = change(current);
    if (!changes) return null;
    if (await alerts.updateIfUnchanged(current, changes)) return current;
  }
  return null;
}

import { Inject, Injectable, Logger } from '@nestjs/common';
import type { HealthAlertSeverity } from '../../../core/database/generated/client';
import { TranslationService } from '../../../core/i18n/translation.service';
import { istDate } from '../../../shared/utils/dates';
import { HealthAlertRepository } from '../repositories/health-alert.repository';
import { asJson, detailsOf, modifyAlert } from './alert-details';
import { NOTIFICATION_CHANNELS, NotificationChannel } from './channels';
import { MONITORING_CONFIG, MonitoringConfig } from './monitoring-config';

export interface ChannelResult {
  channel: NotificationChannel['name'];
  ok: boolean;
  error?: string;
}

const RANK: Record<HealthAlertSeverity, number> = { warning: 1, critical: 2 };
const HOUR_MS = 3_600_000;

/**
 * Sends alerts (Feature007 §5): one message when an alert opens or gets worse, at most one per
 * alert per `notifyMinIntervalHours`, and a daily summary of what is still open. Messages are built
 * from the alert text only, which holds source names, counts and ids.
 */
@Injectable()
export class NotificationService {
  private readonly logger = new Logger(NotificationService.name);

  constructor(
    private readonly alerts: HealthAlertRepository,
    private readonly texts: TranslationService,
    @Inject(NOTIFICATION_CHANNELS) private readonly channels: NotificationChannel[],
    @Inject(MONITORING_CONFIG) private readonly config: MonitoringConfig,
  ) {}

  /** Sends every unresolved alert that still owes a message. Returns how many were sent. */
  async dispatch(now: Date): Promise<number> {
    const pending = (await this.alerts.findUnresolved()).filter((alert) => {
      if (alert.deletedAt) return false;
      const sent = detailsOf(alert).notification;
      if (!sent) return true;
      const waited = now.getTime() - Date.parse(sent.at);
      return (
        RANK[alert.severity] > RANK[sent.severity] &&
        waited >= this.config.notifyMinIntervalHours * HOUR_MS
      );
    });
    if (pending.length === 0) return 0;
    if (this.channels.length === 0) {
      // Left unmarked, so they go out once a channel is configured.
      this.logger.warn({ message: 'no notification channel configured', pending: pending.length });
      return 0;
    }

    let sentCount = 0;
    for (const alert of pending) {
      // Claimed before sending, so a second check cannot send the same alert.
      const claimed = await this.alerts.updateIfUnchanged(alert, {
        details: asJson({
          ...detailsOf(alert),
          notification: { at: now.toISOString(), severity: alert.severity },
        }),
      });
      if (!claimed) continue;
      const subject = this.texts.t(
        alert.severity === 'critical' ? 'alerts.subjectCritical' : 'alerts.subjectWarning',
      );
      const results = await this.send(subject, alert.message);
      if (results.some((result) => result.ok)) {
        sentCount++;
        continue;
      }
      // Nothing got through: forget the claim, so the next check tries again.
      await modifyAlert(this.alerts, alert.id, (current) => ({
        details: asJson({
          ...detailsOf(current),
          notification: detailsOf(alert).notification,
        }),
      }));
    }
    return sentCount;
  }

  /** One message listing what is still open, once per IST day. Returns how many alerts it listed. */
  async dailySummary(now: Date): Promise<number> {
    const today = istDate(now);
    const open = (await this.alerts.findUnresolved()).filter(
      (alert) => !alert.deletedAt && detailsOf(alert).summaryDate !== today,
    );
    if (open.length === 0 || this.channels.length === 0) return 0;

    const lines = open.map((alert) => `• ${alert.message}`);
    const results = await this.send(
      this.texts.t('alerts.subjectSummary'),
      [this.texts.t('alerts.summary', { params: { count: open.length } }), ...lines].join('\n'),
    );
    if (!results.some((result) => result.ok)) {
      // Thrown so the job is retried.
      throw new Error('The daily summary reached no channel');
    }
    for (const { id } of open) {
      await modifyAlert(this.alerts, id, (current) => ({
        details: asJson({ ...detailsOf(current), summaryDate: today }),
      }));
    }
    return open.length;
  }

  test(): Promise<ChannelResult[]> {
    return this.send(this.texts.t('alerts.subjectTest'), this.texts.t('alerts.test'));
  }

  private send(subject: string, text: string): Promise<ChannelResult[]> {
    return Promise.all(
      this.channels.map(async (channel): Promise<ChannelResult> => {
        try {
          await channel.send(subject, text);
          return { channel: channel.name, ok: true };
        } catch (error) {
          const reason = (error as Error).message;
          this.logger.error({ message: 'notification failed', channel: channel.name, reason });
          return { channel: channel.name, ok: false, error: reason };
        }
      }),
    );
  }
}

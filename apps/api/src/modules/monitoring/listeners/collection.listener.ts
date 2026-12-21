import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import type {
  FetchRunFailedEvent,
  SourceUnavailableEvent,
} from '../../collection/events/collection-events';
import { MonitoringService } from '../services/monitoring.service';

/** Raises source alerts as soon as a fetch fails (Feature007 §7). */
@Injectable()
export class CollectionAlertListener {
  private readonly logger = new Logger(CollectionAlertListener.name);

  constructor(private readonly monitoring: MonitoringService) {}

  @OnEvent('collection.source.unavailable')
  onUnavailable(event: SourceUnavailableEvent): Promise<void> {
    return this.check(event.sourceId);
  }

  @OnEvent('collection.fetchRun.failed')
  onRunFailed(event: FetchRunFailedEvent): Promise<void> {
    return this.check(event.sourceId);
  }

  private async check(sourceId: string): Promise<void> {
    try {
      await this.monitoring.checkSource(sourceId);
    } catch (error) {
      // An event handler must not break the fetch run that emitted it.
      this.logger.error({
        message: 'could not check source',
        sourceId,
        error: (error as Error).message,
      });
    }
  }
}

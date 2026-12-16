import { Injectable } from '@nestjs/common';
import { AppException } from '../../../core/exceptions/app.exception';
import { QueueService } from '../../../core/queue/queue.service';
import { isContentType } from '../ai/content-types';
import { ExtractJob } from '../jobs/extract.job';
import { IntakeItemRepository } from '../repositories/intake-item.repository';

/** Brings a triaged-out item back with the editor's label (Feature004 §9 rescue). */
@Injectable()
export class RescueService {
  constructor(
    private readonly intake: IntakeItemRepository,
    private readonly queue: QueueService,
    private readonly extractJob: ExtractJob,
  ) {}

  /**
   * Sets the editor's label and queues extraction again. An item the model judged to be of no local
   * relevance is rescued as `city`: the editor's decision is that it matters here.
   */
  async rescue(intakeItemId: string, label: string): Promise<void> {
    const item = await this.intake.findById(intakeItemId);
    if (!item) throw new AppException('INTAKE_NOT_FOUND', 'Intake item not found', 404);
    if (item.status !== 'triaged_out') {
      throw new AppException('INTAKE_NOT_RESCUABLE', 'Only a triaged-out item can be rescued', 409);
    }
    if (!isContentType(label)) {
      throw new AppException(
        'INTAKE_NOT_RESCUABLE',
        'The label must be one of the record content types',
        422,
      );
    }
    await this.intake.update(item.id, {
      status: 'in_processing',
      triageLabel: label,
      triageReason: `Rescued by an editor as ${label}`,
      localRelevance:
        item.localRelevance && item.localRelevance !== 'none' ? item.localRelevance : 'city',
      error: null,
    });
    await this.queue.enqueue(this.extractJob, { intakeItemId: item.id });
  }
}

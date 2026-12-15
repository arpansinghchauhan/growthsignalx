import { Injectable } from '@nestjs/common';
import { BaseJob, RetryPolicy } from '../../../core/queue/base-job';
import { RenderService } from '../services/render.service';

export interface RenderJobData {
  intakeItemId: string;
}

/** `processing.render` (Feature004 §4): idempotent by (intake item, step). */
@Injectable()
export class RenderJob extends BaseJob<RenderJobData> {
  readonly name = 'processing.render';
  readonly retry: RetryPolicy = { retryLimit: 2, retryDelaySeconds: 60, retryBackoff: true };

  constructor(private readonly renders: RenderService) {
    super();
  }

  idempotencyKey({ intakeItemId }: RenderJobData): string {
    return `${intakeItemId}:render`;
  }

  async handle({ intakeItemId }: RenderJobData): Promise<void> {
    await this.renders.run(intakeItemId);
  }
}

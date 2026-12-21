import { Injectable } from '@nestjs/common';
import { BaseJob, RetryPolicy } from '../../../core/queue/base-job';

export interface RenderJobData {
  intakeItemId: string;
}

/** Name, retry policy and idempotency key of `processing.render`, shared by producers and the worker. */
export abstract class RenderJobDefinition extends BaseJob<RenderJobData> {
  readonly name = 'processing.render';
  readonly retry: RetryPolicy = { retryLimit: 2, retryDelaySeconds: 60, retryBackoff: true };

  idempotencyKey({ intakeItemId }: RenderJobData): string {
    return `${intakeItemId}:render`;
  }
}

/** The sending side only, for processes without the render stack (api, snapshot). */
@Injectable()
export class RenderJobProducer extends RenderJobDefinition {
  handle(): Promise<void> {
    return Promise.reject(new Error('processing.render runs in the processing module only'));
  }
}

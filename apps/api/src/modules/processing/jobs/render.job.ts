import { Injectable } from '@nestjs/common';
import { RenderService } from '../services/render.service';
import { RenderJobData, RenderJobDefinition } from './render.definition';

export type { RenderJobData };

/** `processing.render` (Feature004 §4): idempotent by (intake item, step). */
@Injectable()
export class RenderJob extends RenderJobDefinition {
  constructor(private readonly renders: RenderService) {
    super();
  }

  async handle({ intakeItemId }: RenderJobData): Promise<void> {
    await this.renders.run(intakeItemId);
  }
}

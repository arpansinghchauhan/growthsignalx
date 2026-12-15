import { Controller, Get, HttpStatus, Res } from '@nestjs/common';
import type { Response } from 'express';
import { HealthDto } from '../dto/health.dto';
import { HealthService } from '../services/health.service';

/**
 * Public: liveness plus database and queue status. Monitors and load balancers read only the status
 * code, so a failed dependency answers 503 with the same body.
 */
@Controller('health')
export class HealthController {
  constructor(private readonly health: HealthService) {}

  @Get()
  async check(@Res({ passthrough: true }) response: Response): Promise<HealthDto> {
    const health = await this.health.check();
    if (health.status !== 'ok') response.status(HttpStatus.SERVICE_UNAVAILABLE);
    return health;
  }
}

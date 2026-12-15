import { Controller, Get, HttpStatus, Res } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { Public } from '../../../core/auth/public.decorator';
import { ApiEnvelope } from '../../../core/docs/api-envelope.decorator';
import { HealthDto } from '../dto/health.dto';
import { HealthService } from '../services/health.service';

/**
 * Public: liveness plus database and queue status. Monitors and load balancers read only the status
 * code, so a failed dependency answers 503 with the same body.
 */
@Public()
@ApiTags('health')
@Controller('health')
export class HealthController {
  constructor(private readonly health: HealthService) {}

  @Get()
  @ApiOperation({ summary: 'Liveness plus database and queue status' })
  @ApiEnvelope(HealthDto, { description: 'All dependencies are ok' })
  @ApiEnvelope(HealthDto, { status: 503, description: 'A dependency is down; same body' })
  async check(@Res({ passthrough: true }) response: Response): Promise<HealthDto> {
    const health = await this.health.check();
    if (health.status !== 'ok') response.status(HttpStatus.SERVICE_UNAVAILABLE);
    return health;
  }
}

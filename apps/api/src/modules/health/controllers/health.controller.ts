import { Controller, Get } from '@nestjs/common';
import { HealthDto } from '../dto/health.dto';
import { HealthService } from '../services/health.service';

/** Public: liveness plus database and queue status. */
@Controller('health')
export class HealthController {
  constructor(private readonly health: HealthService) {}

  @Get()
  async check(): Promise<HealthDto> {
    return this.health.check();
  }
}

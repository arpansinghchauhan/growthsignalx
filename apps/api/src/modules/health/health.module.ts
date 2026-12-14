import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../core/database/database.module';
import { QueueModule } from '../../core/queue/queue.module';
import { HealthController } from './controllers/health.controller';
import { HealthRepository } from './repositories/health.repository';
import { HealthService } from './services/health.service';

@Module({
  imports: [DatabaseModule, QueueModule.register({ httpProcess: true })],
  controllers: [HealthController],
  providers: [HealthService, HealthRepository],
})
export class HealthModule {}

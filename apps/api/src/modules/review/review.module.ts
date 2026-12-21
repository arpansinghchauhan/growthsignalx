import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../core/database/database.module';
import { StorageModule } from '../../core/storage/storage.module';
import { AuditModule } from '../audit/audit.module';
import { ReviewController } from './controllers/review.controller';
import { ReviewRepository } from './repositories/review.repository';
import { ReviewService } from './services/review.service';

/** The review queue and screen (Feature005 §5). `CITY_ACCESS` comes from the global identity module. */
@Module({
  imports: [DatabaseModule, StorageModule, AuditModule],
  controllers: [ReviewController],
  providers: [ReviewService, ReviewRepository],
})
export class ReviewModule {}

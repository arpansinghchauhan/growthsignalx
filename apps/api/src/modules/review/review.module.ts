import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../core/database/database.module';
import { StorageModule } from '../../core/storage/storage.module';
import { AuditModule } from '../audit/audit.module';
import { ReviewController } from './controllers/review.controller';
import { EditionReviewRepository } from './repositories/edition-review.repository';
import { ReviewRepository } from './repositories/review.repository';
import { EditionCopyService } from './services/edition-copy.service';
import { PublishGateService } from './services/publish-gate.service';
import { RecordAccess } from './services/record-access';
import { ReviewService } from './services/review.service';

/** The review queue and screen (Feature005 §5). `CITY_ACCESS` comes from the global identity module. */
@Module({
  imports: [DatabaseModule, StorageModule, AuditModule],
  controllers: [ReviewController],
  providers: [
    ReviewService,
    ReviewRepository,
    EditionReviewRepository,
    RecordAccess,
    PublishGateService,
    EditionCopyService,
  ],
  /** GSX-32's approve and publish call the same gate. */
  exports: [PublishGateService],
})
export class ReviewModule {}

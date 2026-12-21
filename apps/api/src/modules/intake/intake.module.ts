import { Module } from '@nestjs/common';
import { RequestContextService } from '../../core/context/request-context.service';
import { DatabaseModule } from '../../core/database/database.module';
import { StorageModule } from '../../core/storage/storage.module';
import { AuditModule } from '../audit/audit.module';
import { CitiesModule } from '../cities/cities.module';
import { CollectionModule } from '../collection/collection.module';
import { DocumentRepository } from '../collection/repositories/document.repository';
import { RenderJobProducer } from '../processing/jobs/render.definition';
import { IntakeItemRepository } from '../processing/repositories/intake-item.repository';
import { ChecklistController } from './controllers/checklist.controller';
import { IntakeController } from './controllers/intake.controller';
import { SnapshotJobProducer } from './jobs/snapshot.job';
import { ChecklistRepository } from './repositories/checklist.repository';
import { ChecklistService } from './services/checklist.service';
import { DocumentStoreService } from './services/document-store.service';
import { IntakeSubmissionService } from './services/intake-submission.service';

/** Manual intake and the morning checklist (Feature005 §§3–4). Only the api process loads it. */
@Module({
  imports: [DatabaseModule, StorageModule, AuditModule, CitiesModule, CollectionModule],
  controllers: [IntakeController, ChecklistController],
  providers: [
    IntakeSubmissionService,
    ChecklistService,
    ChecklistRepository,
    DocumentStoreService,
    DocumentRepository,
    IntakeItemRepository,
    RenderJobProducer,
    SnapshotJobProducer,
    RequestContextService,
  ],
})
export class IntakeModule {}

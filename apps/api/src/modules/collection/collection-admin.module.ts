import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../core/database/database.module';
import { StorageModule } from '../../core/storage/storage.module';
import { AuditModule } from '../audit/audit.module';
import { CollectionModule } from './collection.module';
import { DocumentsController } from './controllers/documents.controller';
import { SourcesController } from './controllers/sources.controller';
import { FetchJobProducer } from './jobs/fetch.job';
import { DocumentRepository } from './repositories/document.repository';
import { FetchRunRepository } from './repositories/fetch-run.repository';
import { DocumentsAdminService } from './services/documents-admin.service';
import { SourcesAdminService } from './services/sources-admin.service';

/** The admin endpoints of collection (Feature003 §8). Only the api process loads it. */
@Module({
  imports: [DatabaseModule, StorageModule, AuditModule, CollectionModule],
  controllers: [SourcesController, DocumentsController],
  providers: [
    SourcesAdminService,
    DocumentsAdminService,
    FetchJobProducer,
    FetchRunRepository,
    DocumentRepository,
  ],
})
export class CollectionAdminModule {}

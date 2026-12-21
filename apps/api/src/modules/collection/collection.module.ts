import { Module } from '@nestjs/common';
import { RequestContextService } from '../../core/context/request-context.service';
import { DatabaseModule } from '../../core/database/database.module';
import { CitiesModule } from '../cities/cities.module';
import { SourceRepository } from './repositories/source.repository';
import { SourcesService } from './services/sources.service';

@Module({
  imports: [DatabaseModule, CitiesModule],
  providers: [SourcesService, SourceRepository, RequestContextService],
  exports: [SourcesService, SourceRepository],
})
export class CollectionModule {}

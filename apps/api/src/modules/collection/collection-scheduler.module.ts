import { Module } from '@nestjs/common';
import { CollectionModule } from './collection.module';
import { FetchJobProducer } from './jobs/fetch.job';
import { CollectionSchedulerService } from './services/collection-scheduler.service';

/** The scheduler process only: turns the source schedules into `collection.fetch` jobs. */
@Module({
  imports: [CollectionModule],
  providers: [FetchJobProducer, CollectionSchedulerService],
})
export class CollectionSchedulerModule {}

import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { DatabaseModule } from '../../core/database/database.module';
import { EditionsController } from './controllers/editions.controller';
import { EditionGuard } from './guards/edition.guard';
import { EditionRepository } from './repositories/edition.repository';
import { EditionsService } from './services/editions.service';

/** Also guards every `/public/*` route in the application with the X-Edition check. */
@Module({
  imports: [DatabaseModule],
  controllers: [EditionsController],
  providers: [EditionsService, EditionRepository, { provide: APP_GUARD, useClass: EditionGuard }],
  exports: [EditionsService],
})
export class EditionsModule {}

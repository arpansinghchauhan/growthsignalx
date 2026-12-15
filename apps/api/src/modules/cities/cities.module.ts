import { Module } from '@nestjs/common';
import { RequestContextService } from '../../core/context/request-context.service';
import { DatabaseModule } from '../../core/database/database.module';
import { CitiesController } from './controllers/cities.controller';
import { CityRepository } from './repositories/city.repository';
import { CitiesService } from './services/cities.service';

@Module({
  imports: [DatabaseModule],
  controllers: [CitiesController],
  providers: [CitiesService, CityRepository, RequestContextService],
  exports: [CitiesService],
})
export class CitiesModule {}

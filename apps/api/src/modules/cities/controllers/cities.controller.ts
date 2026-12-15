import { Controller, Get } from '@nestjs/common';
import { ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Public } from '../../../core/auth/public.decorator';
import { ApiEnvelope } from '../../../core/docs/api-envelope.decorator';
import { CityDto } from '../dto/city.dto';
import { CitiesService } from '../services/cities.service';

@Public()
@ApiTags('cities')
@Controller('public/cities')
export class CitiesController {
  constructor(private readonly cities: CitiesService) {}

  @Get()
  @ApiOperation({ summary: 'Cities served, live and coming soon, with their centre points' })
  @ApiHeader({ name: 'X-Edition', required: true, description: 'Edition slug' })
  @ApiEnvelope(CityDto, { isArray: true })
  list(): Promise<CityDto[]> {
    return this.cities.list();
  }
}

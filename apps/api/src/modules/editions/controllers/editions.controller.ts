import { Controller, Get, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Public } from '../../../core/auth/public.decorator';
import { ApiEnvelope } from '../../../core/docs/api-envelope.decorator';
import { SkipEdition } from '../decorators/skip-edition.decorator';
import { EditionDto, ResolveEditionQueryDto } from '../dto/edition.dto';
import { EditionsService } from '../services/editions.service';

@Public()
@ApiTags('editions')
@Controller('public/editions')
export class EditionsController {
  constructor(private readonly editions: EditionsService) {}

  /** Needs no X-Edition: this is how the web app learns it. */
  @SkipEdition()
  @Get('resolve')
  @ApiOperation({ summary: 'The edition of a host; unknown hosts get the default edition' })
  @ApiEnvelope(EditionDto)
  resolve(@Query() query: ResolveEditionQueryDto): EditionDto {
    return this.editions.resolve(query.host);
  }
}

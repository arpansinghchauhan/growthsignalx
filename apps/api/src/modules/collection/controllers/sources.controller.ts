import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthUser } from '../../../core/auth/auth-user';
import { CityScoped } from '../../../core/auth/city-scope';
import { CurrentUser } from '../../../core/auth/current-user.decorator';
import { Roles } from '../../../core/auth/roles.decorator';
import { ApiEnvelope } from '../../../core/docs/api-envelope.decorator';
import { Audited } from '../../audit/decorators/audit.decorator';
import {
  FetchRunPageDto,
  ListSourcesQueryDto,
  PageQueryDto,
  RunSourceResultDto,
  SourceDto,
  SourcePageDto,
  UpdateSourceDto,
} from '../dto/source-admin.dto';
import { SourcesAdminService } from '../services/sources-admin.service';

@ApiTags('admin sources')
@Controller('admin/sources')
export class SourcesController {
  constructor(private readonly sources: SourcesAdminService) {}

  @Get()
  @CityScoped('query', 'city')
  @ApiOperation({ summary: 'List sources with status, last success, last new item and failures' })
  @ApiEnvelope(SourcePageDto)
  list(@CurrentUser() user: AuthUser, @Query() query: ListSourcesQueryDto): Promise<SourcePageDto> {
    return this.sources.list(user, query);
  }

  @Get(':key')
  @ApiOperation({ summary: 'One source' })
  @ApiEnvelope(SourceDto)
  get(@CurrentUser() user: AuthUser, @Param('key') key: string): Promise<SourceDto> {
    return this.sources.get(user, key);
  }

  @Patch(':key')
  @Roles('admin')
  @Audited('collection.source.update', 'Source')
  @ApiOperation({ summary: 'Pause or resume a source, edit its notes' })
  @ApiEnvelope(SourceDto)
  update(
    @CurrentUser() user: AuthUser,
    @Param('key') key: string,
    @Body() dto: UpdateSourceDto,
  ): Promise<SourceDto> {
    return this.sources.update(user, key, dto);
  }

  @Post(':key/run')
  @Roles('editor')
  @HttpCode(202)
  @Audited('collection.source.run', 'Source')
  @ApiOperation({ summary: 'Queue a fetch of this source now' })
  @ApiEnvelope(RunSourceResultDto, { status: 202 })
  run(@CurrentUser() user: AuthUser, @Param('key') key: string): Promise<RunSourceResultDto> {
    return this.sources.run(user, key);
  }

  @Get(':key/runs')
  @ApiOperation({ summary: 'Fetch runs of a source, newest first' })
  @ApiEnvelope(FetchRunPageDto)
  runs(
    @CurrentUser() user: AuthUser,
    @Param('key') key: string,
    @Query() query: PageQueryDto,
  ): Promise<FetchRunPageDto> {
    return this.sources.listRuns(user, key, query);
  }
}

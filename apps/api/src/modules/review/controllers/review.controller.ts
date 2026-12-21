import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthUser } from '../../../core/auth/auth-user';
import { CityScoped } from '../../../core/auth/city-scope';
import { CurrentUser } from '../../../core/auth/current-user.decorator';
import { Roles } from '../../../core/auth/roles.decorator';
import { ApiEnvelope } from '../../../core/docs/api-envelope.decorator';
import { Audited } from '../../audit/decorators/audit.decorator';
import {
  EditFieldDto,
  QueuePageDto,
  QueueQueryDto,
  ReviewRecordDto,
  VerifyFieldDto,
} from '../dto/review.dto';
import { ReviewService } from '../services/review.service';

@ApiTags('admin review')
@Controller('admin/review')
export class ReviewController {
  constructor(private readonly review: ReviewService) {}

  @Get('queue')
  @Roles('editor')
  @CityScoped('query', 'cityId')
  @ApiOperation({ summary: 'Records waiting for review, most urgent first' })
  @ApiEnvelope(QueuePageDto)
  queue(@CurrentUser() user: AuthUser, @Query() query: QueueQueryDto): Promise<QueuePageDto> {
    return this.review.queue(user, query);
  }

  @Post('records/:id/open')
  @Roles('editor')
  @HttpCode(200)
  @Audited('review.record.open', 'Record')
  @ApiOperation({ summary: 'Set in_review and take the 30 minute lock' })
  @ApiEnvelope(ReviewRecordDto)
  open(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<ReviewRecordDto> {
    return this.review.open(user, id);
  }

  @Patch('records/:id/fields/:field')
  @Roles('editor')
  @Audited('review.field.edit', 'Record')
  @ApiOperation({ summary: 'Change a value, with the evidence for it' })
  @ApiEnvelope(ReviewRecordDto)
  edit(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('field') field: string,
    @Body() dto: EditFieldDto,
  ): Promise<ReviewRecordDto> {
    return this.review.editField(user, id, field, dto);
  }

  @Post('records/:id/fields/:field/verify')
  @Roles('editor')
  @HttpCode(200)
  @Audited('review.field.verify', 'Record')
  @ApiOperation({ summary: 'Mark a field verified or unverified' })
  @ApiEnvelope(ReviewRecordDto)
  verify(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('field') field: string,
    @Body() dto: VerifyFieldDto,
  ): Promise<ReviewRecordDto> {
    return this.review.verifyField(user, id, field, dto.verified);
  }
}

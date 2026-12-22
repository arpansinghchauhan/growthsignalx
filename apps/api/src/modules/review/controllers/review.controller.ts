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
  ClearPiiDto,
  EditCopyDto,
  EditFieldDto,
  EditionCopiesDto,
  GateQueryDto,
  QueuePageDto,
  QueueQueryDto,
  RecordGateDto,
  ReviewRecordDto,
  RevisionDto,
  VerifyFieldDto,
} from '../dto/review.dto';
import { EditionCopyService } from '../services/edition-copy.service';
import { ReviewService } from '../services/review.service';

@ApiTags('admin review')
@Controller('admin/review')
export class ReviewController {
  constructor(
    private readonly review: ReviewService,
    private readonly copies: EditionCopyService,
  ) {}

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
    return this.review.verifyField(user, id, field, dto);
  }

  @Get('records/:id/gate')
  @Roles('editor')
  @ApiOperation({ summary: 'The publish gate result for each edition, every failing rule listed' })
  @ApiEnvelope(RecordGateDto)
  gate(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: GateQueryDto,
  ): Promise<RecordGateDto> {
    return this.review.gate(user, id, query);
  }

  @Post('records/:id/clear-pii')
  @Roles('editor')
  @HttpCode(200)
  @Audited('review.record.clear_pii', 'Record')
  @ApiOperation({ summary: 'Clear a finished personal-data finding, with a note' })
  @ApiEnvelope(ReviewRecordDto)
  clearPii(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ClearPiiDto,
  ): Promise<ReviewRecordDto> {
    return this.review.clearPii(user, id, dto);
  }

  @Get('records/:id/edition-copies')
  @Roles('editor')
  @ApiOperation({ summary: 'One column per edition: the copy and its gate' })
  @ApiEnvelope(EditionCopiesDto)
  copyList(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<EditionCopiesDto> {
    return this.copies.list(user, id);
  }

  @Patch('records/:id/edition-copies/:editionId')
  @Roles('editor')
  @Audited('review.copy.edit', 'Record')
  @ApiOperation({ summary: 'Change whether it fits an edition, or the copy text; back to draft' })
  @ApiEnvelope(EditionCopiesDto)
  copyEdit(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('editionId', ParseUUIDPipe) editionId: string,
    @Body() dto: EditCopyDto,
  ): Promise<EditionCopiesDto> {
    return this.copies.edit(user, id, editionId, dto);
  }

  @Post('records/:id/edition-copies/:editionId/approve')
  @Roles('editor')
  @HttpCode(200)
  @Audited('review.copy.approve', 'Record')
  @ApiOperation({ summary: 'Approve one edition copy; the publish gate is enforced' })
  @ApiEnvelope(EditionCopiesDto)
  copyApprove(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('editionId', ParseUUIDPipe) editionId: string,
    @Body() dto: RevisionDto,
  ): Promise<EditionCopiesDto> {
    return this.copies.approve(user, id, editionId, dto);
  }

  @Post('records/:id/edition-copies/:editionId/unapprove')
  @Roles('editor')
  @HttpCode(200)
  @Audited('review.copy.unapprove', 'Record')
  @ApiOperation({ summary: 'Take an approved copy back to draft' })
  @ApiEnvelope(EditionCopiesDto)
  copyUnapprove(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('editionId', ParseUUIDPipe) editionId: string,
    @Body() dto: RevisionDto,
  ): Promise<EditionCopiesDto> {
    return this.copies.unapprove(user, id, editionId, dto);
  }
}

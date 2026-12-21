import {
  Body,
  Controller,
  Post,
  UploadedFile,
  UploadedFiles,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor, FilesInterceptor } from '@nestjs/platform-express';
import { ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthUser } from '../../../core/auth/auth-user';
import { CurrentUser } from '../../../core/auth/current-user.decorator';
import { Roles } from '../../../core/auth/roles.decorator';
import { ApiEnvelope } from '../../../core/docs/api-envelope.decorator';
import { Audited } from '../../audit/decorators/audit.decorator';
import {
  IntakeResultDto,
  LinkIntakeDto,
  MAX_UPLOAD_BYTES,
  MAX_UPLOAD_FILES,
  UploadIntakeDto,
  UploadResultDto,
} from '../dto/intake.dto';
import { IntakeSubmissionService, UploadedBytes } from '../services/intake-submission.service';

/** Manual intake (Feature005 §§4, 8). The city of an item is the city of its source. */
@ApiTags('admin intake')
@Controller('admin/intake')
export class IntakeController {
  constructor(private readonly intake: IntakeSubmissionService) {}

  @Post('link')
  @Roles('editor')
  @Audited('intake.link.create', 'IntakeItem')
  @UseInterceptors(
    FileInterceptor('screenshot', { limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 } }),
  )
  @ApiConsumes('multipart/form-data', 'application/json')
  @ApiOperation({ summary: 'Submit a link; a social-media link needs a screenshot' })
  @ApiEnvelope(IntakeResultDto, { status: 201 })
  link(
    @CurrentUser() user: AuthUser,
    @Body() dto: LinkIntakeDto,
    @UploadedFile() screenshot?: UploadedBytes,
  ): Promise<IntakeResultDto> {
    return this.intake.link(user, dto, screenshot);
  }

  @Post('upload')
  @Roles('editor')
  @Audited('intake.upload.create', 'IntakeItem')
  @UseInterceptors(
    FilesInterceptor('files', MAX_UPLOAD_FILES, { limits: { fileSize: MAX_UPLOAD_BYTES } }),
  )
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'Upload notice photos or a press note (images or PDF)' })
  @ApiEnvelope(UploadResultDto, { status: 201 })
  upload(
    @CurrentUser() user: AuthUser,
    @Body() dto: UploadIntakeDto,
    @UploadedFiles() files?: UploadedBytes[],
  ): Promise<UploadResultDto> {
    return this.intake.upload(user, dto, files ?? []);
  }
}

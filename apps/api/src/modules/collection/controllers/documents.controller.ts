import { Controller, Get, Param, ParseUUIDPipe } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthUser } from '../../../core/auth/auth-user';
import { CurrentUser } from '../../../core/auth/current-user.decorator';
import { Roles } from '../../../core/auth/roles.decorator';
import { ApiEnvelope } from '../../../core/docs/api-envelope.decorator';
import { DocumentDto } from '../dto/source-admin.dto';
import { DocumentsAdminService } from '../services/documents-admin.service';

@ApiTags('admin documents')
@Roles('editor')
@Controller('admin/documents')
export class DocumentsController {
  constructor(private readonly documents: DocumentsAdminService) {}

  @Get(':id')
  @ApiOperation({ summary: 'Metadata of an archived original and a short-lived link to it' })
  @ApiEnvelope(DocumentDto)
  get(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string): Promise<DocumentDto> {
    return this.documents.get(user, id);
  }
}

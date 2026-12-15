import { Controller, Get, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Roles } from '../../../core/auth/roles.decorator';
import { ApiEnvelope } from '../../../core/docs/api-envelope.decorator';
import { AuditPageDto, AuditQueryDto } from '../dto/audit.dto';
import { AuditService } from '../services/audit.service';

@Roles('admin')
@ApiTags('admin audit')
@Controller('admin/audit')
export class AuditController {
  constructor(private readonly audit: AuditService) {}

  @Get()
  @ApiOperation({ summary: 'Search the audit log, newest first' })
  @ApiEnvelope(AuditPageDto)
  search(@Query() query: AuditQueryDto): Promise<AuditPageDto> {
    return this.audit.search(query);
  }
}

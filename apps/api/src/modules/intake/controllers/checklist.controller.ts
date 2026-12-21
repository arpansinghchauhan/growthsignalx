import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthUser } from '../../../core/auth/auth-user';
import { CurrentUser } from '../../../core/auth/current-user.decorator';
import { Roles } from '../../../core/auth/roles.decorator';
import { ApiEnvelope } from '../../../core/docs/api-envelope.decorator';
import { Audited } from '../../audit/decorators/audit.decorator';
import { ChecklistItemDto, ChecklistTodayDto, TickDto } from '../dto/checklist.dto';
import { ChecklistService } from '../services/checklist.service';

@ApiTags('admin checklist')
@Controller('admin/checklist')
export class ChecklistController {
  constructor(private readonly checklist: ChecklistService) {}

  @Get('today')
  @Roles('editor')
  @ApiOperation({ summary: "Today's checklist (IST) with tick state and overdue weekly lines" })
  @ApiEnvelope(ChecklistTodayDto)
  today(@CurrentUser() user: AuthUser): Promise<ChecklistTodayDto> {
    return this.checklist.today(user);
  }

  @Post(':itemId/tick')
  @Roles('editor')
  @HttpCode(200)
  @Audited('intake.checklist.tick', 'ChecklistItem')
  @ApiOperation({ summary: 'Tick a line for today (IST)' })
  @ApiEnvelope(ChecklistItemDto)
  tick(
    @CurrentUser() user: AuthUser,
    @Param('itemId', ParseUUIDPipe) itemId: string,
    @Body() dto: TickDto,
  ): Promise<ChecklistItemDto> {
    return this.checklist.tick(user, itemId, dto.note);
  }
}

import { Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthUser } from '../../../core/auth/auth-user';
import { CityScoped } from '../../../core/auth/city-scope';
import { CurrentUser } from '../../../core/auth/current-user.decorator';
import { Roles } from '../../../core/auth/roles.decorator';
import { ApiEnvelope } from '../../../core/docs/api-envelope.decorator';
import { Audited } from '../../audit/decorators/audit.decorator';
import {
  HealthAlertDto,
  HealthAlertPageDto,
  HealthSummaryDto,
  HealthSummaryQueryDto,
  ListAlertsQueryDto,
  TestNotificationDto,
} from '../dto/health.dto';
import { HealthAdminService } from '../services/health-admin.service';

@ApiTags('admin health')
@Controller('admin/health')
export class HealthAdminController {
  constructor(private readonly health: HealthAdminService) {}

  @Get('summary')
  @CityScoped('query', 'city')
  @ApiOperation({ summary: 'Alert counts, source health, queue depth and review backlog' })
  @ApiEnvelope(HealthSummaryDto)
  summary(
    @CurrentUser() user: AuthUser,
    @Query() query: HealthSummaryQueryDto,
  ): Promise<HealthSummaryDto> {
    return this.health.summary(user, query);
  }

  @Get('alerts')
  @CityScoped('query', 'city')
  @ApiOperation({ summary: 'Alerts, filtered by status, kind, source and city' })
  @ApiEnvelope(HealthAlertPageDto)
  alerts(
    @CurrentUser() user: AuthUser,
    @Query() query: ListAlertsQueryDto,
  ): Promise<HealthAlertPageDto> {
    return this.health.list(user, query);
  }

  @Post('alerts/:id/ack')
  @Roles('editor')
  @HttpCode(200)
  @Audited('monitoring.alert.ack', 'HealthAlert')
  @ApiOperation({ summary: 'Acknowledge an alert' })
  @ApiEnvelope(HealthAlertDto)
  acknowledge(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<HealthAlertDto> {
    return this.health.acknowledge(user, id);
  }

  @Post('test-notification')
  @Roles('admin')
  @HttpCode(200)
  @Audited('monitoring.notification.test', 'HealthAlert')
  @ApiOperation({ summary: 'Send a test message to the configured channels' })
  @ApiEnvelope(TestNotificationDto)
  test(): Promise<TestNotificationDto> {
    return this.health.testNotification();
  }
}

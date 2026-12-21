import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min } from 'class-validator';

export const ALERT_STATUSES = ['open', 'acknowledged', 'resolved'] as const;
export const ALERT_KINDS = [
  'source_failing',
  'source_tls',
  'source_blocked',
  'source_stale',
  'expiring_source_missed',
  'queue_backlog',
  'ai_failures',
  'review_backlog',
  'checklist_missed',
  'deadline_soon_unpublished',
] as const;

export class HealthSummaryQueryDto {
  @ApiPropertyOptional({ description: 'City id; a user sees only their own cities' })
  @IsOptional()
  @IsUUID()
  city?: string;
}

export class ListAlertsQueryDto extends HealthSummaryQueryDto {
  @ApiPropertyOptional({ enum: ALERT_STATUSES })
  @IsOptional()
  @IsIn(ALERT_STATUSES)
  status?: (typeof ALERT_STATUSES)[number];

  @ApiPropertyOptional({ enum: ALERT_KINDS })
  @IsOptional()
  @IsIn(ALERT_KINDS)
  kind?: (typeof ALERT_KINDS)[number];

  @ApiPropertyOptional({ description: 'Source key' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  source?: string;

  @ApiPropertyOptional({ minimum: 1, default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({ minimum: 1, maximum: 100, default: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}

export class HealthAlertDto {
  @ApiProperty() id!: string;
  @ApiProperty({ enum: ALERT_KINDS }) kind!: string;
  @ApiProperty({ enum: ['warning', 'critical'] }) severity!: string;
  @ApiProperty({ enum: ALERT_STATUSES }) status!: string;
  @ApiProperty({ type: String, nullable: true }) sourceKey!: string | null;
  @ApiProperty() message!: string;
  @ApiProperty() firstSeenAt!: string;
  @ApiProperty() lastSeenAt!: string;
  @ApiProperty() occurrences!: number;
  @ApiProperty({ type: String, nullable: true }) acknowledgedAt!: string | null;
  @ApiProperty({ type: String, nullable: true }) resolvedAt!: string | null;
}

export class HealthAlertPageDto {
  @ApiProperty({ type: [HealthAlertDto] }) items!: HealthAlertDto[];
  @ApiProperty() total!: number;
  @ApiProperty() page!: number;
  @ApiProperty() limit!: number;
}

export class AlertCountsDto {
  @ApiProperty() open!: number;
  @ApiProperty() acknowledged!: number;
  @ApiProperty() resolved!: number;
  @ApiProperty({ description: 'Unresolved critical alerts' }) critical!: number;
  @ApiProperty({ description: 'Unresolved warnings' }) warning!: number;
}

export class SourceHealthDto {
  @ApiProperty() key!: string;
  @ApiProperty() name!: string;
  @ApiProperty({ enum: ['active', 'paused', 'unavailable'] }) status!: string;
  @ApiProperty({ type: String, nullable: true }) lastSuccessAt!: string | null;
  @ApiProperty({ type: String, nullable: true }) lastNewItemAt!: string | null;
  @ApiProperty() failures!: number;
}

export class ReviewBacklogDto {
  @ApiProperty({ description: 'Fast-lane records waiting too long' }) fastOverdue!: number;
  @ApiProperty({ description: 'Other records waiting too long' }) oldOverdue!: number;
  @ApiProperty({ type: Number, nullable: true, description: 'Longest fast-lane wait' })
  fastWaitMinutes!: number | null;
}

export class HealthCityDto {
  @ApiProperty() id!: string;
  @ApiProperty() nameHi!: string;
  @ApiProperty() nameEn!: string;
}

export class HealthSummaryDto {
  @ApiProperty({ type: AlertCountsDto }) alerts!: AlertCountsDto;
  @ApiProperty({ type: [SourceHealthDto] }) sources!: SourceHealthDto[];
  @ApiProperty() queueDepth!: number;
  @ApiProperty({ type: ReviewBacklogDto }) review!: ReviewBacklogDto;
  @ApiProperty({ type: [HealthCityDto], description: "The user's cities, for the filter" })
  cities!: HealthCityDto[];
}

export class ChannelResultDto {
  @ApiProperty({ enum: ['email', 'telegram'] }) channel!: string;
  @ApiProperty() ok!: boolean;
  @ApiPropertyOptional() error?: string;
}

export class TestNotificationDto {
  @ApiProperty({ type: [ChannelResultDto] }) channels!: ChannelResultDto[];
}

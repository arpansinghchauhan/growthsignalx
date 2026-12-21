import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
import type { FetchRun, Source } from '../../../core/database/generated/client';
import { SOURCE_METHODS, SOURCE_PRIORITIES, SOURCE_TIERS } from './source-config.dto';

export const SOURCE_STATUSES = ['active', 'paused', 'unavailable'] as const;
export const FETCH_ERROR_KINDS = [
  'network',
  'tls',
  'http_4xx',
  'http_5xx',
  'parse',
  'blocked',
  'timeout',
] as const;

export class SourceDto {
  @ApiProperty() key!: string;
  @ApiProperty() name!: string;
  @ApiProperty({ nullable: true }) cityId!: string | null;
  @ApiProperty({ nullable: true }) stateCode!: string | null;
  @ApiProperty() category!: string;
  @ApiProperty({ enum: SOURCE_TIERS }) tier!: string;
  @ApiProperty({ enum: SOURCE_PRIORITIES }) priority!: string;
  @ApiProperty({ enum: SOURCE_METHODS }) method!: string;
  @ApiProperty({ nullable: true }) url!: string | null;
  @ApiProperty({ type: [String] }) extraUrls!: string[];
  @ApiProperty({ nullable: true, description: 'Cron in IST' }) schedule!: string | null;
  @ApiProperty({ nullable: true }) expectedMaxGapHours!: number | null;
  @ApiProperty() needsJs!: boolean;
  @ApiProperty({ enum: SOURCE_STATUSES }) status!: string;
  @ApiProperty() consecutiveFailures!: number;
  @ApiProperty({ nullable: true }) lastSuccessAt!: string | null;
  @ApiProperty({ nullable: true }) lastNewItemAt!: string | null;
  @ApiProperty({ nullable: true }) notes!: string | null;
}

export function toSourceDto(source: Source): SourceDto {
  return {
    key: source.key,
    name: source.name,
    cityId: source.cityId,
    stateCode: source.stateCode,
    category: source.category,
    tier: source.tier,
    priority: source.priority,
    method: source.method,
    url: source.url,
    extraUrls: source.extraUrls,
    schedule: source.schedule,
    expectedMaxGapHours: source.expectedMaxGapHours,
    needsJs: source.needsJs,
    status: source.status,
    consecutiveFailures: source.consecutiveFailures,
    lastSuccessAt: source.lastSuccessAt?.toISOString() ?? null,
    lastNewItemAt: source.lastNewItemAt?.toISOString() ?? null,
    notes: source.notes,
  };
}

export class SourcePageDto {
  @ApiProperty({ type: [SourceDto] }) items!: SourceDto[];
  @ApiProperty() total!: number;
  @ApiProperty() page!: number;
  @ApiProperty() limit!: number;
}

export class PageQueryDto {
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

export class ListSourcesQueryDto extends PageQueryDto {
  @ApiPropertyOptional({ description: 'City id; a user sees only their own cities' })
  @IsOptional()
  @IsUUID()
  city?: string;

  @ApiPropertyOptional({ enum: SOURCE_STATUSES })
  @IsOptional()
  @IsIn(SOURCE_STATUSES)
  status?: (typeof SOURCE_STATUSES)[number];
}

export class UpdateSourceDto {
  @ApiPropertyOptional({ enum: ['active', 'paused'], description: 'Pause or resume' })
  @IsOptional()
  @IsIn(['active', 'paused'])
  status?: 'active' | 'paused';

  @ApiPropertyOptional({ nullable: true, maxLength: 2000 })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsString()
  @IsNotEmpty()
  @MaxLength(2000)
  notes?: string | null;
}

export class RunSourceResultDto {
  @ApiProperty() key!: string;
  @ApiProperty({ description: 'False when a run for this hour is already waiting or running' })
  queued!: boolean;
}

export class FetchRunDto {
  @ApiProperty() id!: string;
  @ApiProperty() startedAt!: string;
  @ApiProperty() finishedAt!: string;
  @ApiProperty({ nullable: true }) httpStatus!: number | null;
  @ApiProperty() itemsSeen!: number;
  @ApiProperty() itemsNew!: number;
  @ApiProperty({ enum: FETCH_ERROR_KINDS, nullable: true }) errorKind!: string | null;
  @ApiProperty({ nullable: true }) error!: string | null;
}

export function toFetchRunDto(run: FetchRun): FetchRunDto {
  return {
    id: run.id,
    startedAt: run.startedAt.toISOString(),
    finishedAt: run.finishedAt.toISOString(),
    httpStatus: run.httpStatus,
    itemsSeen: run.itemsSeen,
    itemsNew: run.itemsNew,
    errorKind: run.errorKind,
    error: run.error,
  };
}

export class FetchRunPageDto {
  @ApiProperty({ type: [FetchRunDto] }) items!: FetchRunDto[];
  @ApiProperty() total!: number;
  @ApiProperty() page!: number;
  @ApiProperty() limit!: number;
}

export class DocumentDto {
  @ApiProperty() id!: string;
  @ApiProperty() sourceKey!: string;
  @ApiProperty() originUrl!: string;
  @ApiProperty() fetchedAt!: string;
  @ApiProperty() sha256!: string;
  @ApiProperty() mimeType!: string;
  @ApiProperty() sizeBytes!: number;
  @ApiProperty({ nullable: true }) titleRaw!: string | null;
  @ApiProperty({ nullable: true, description: 'YYYY-MM-DD' }) listedDate!: string | null;
  @ApiProperty({ nullable: true }) pageCount!: number | null;
  @ApiProperty() containsPersonalData!: boolean;
  @ApiProperty({ description: 'Link to the original; expires after `urlExpiresInSeconds`' })
  url!: string;
  @ApiProperty() urlExpiresInSeconds!: number;
}

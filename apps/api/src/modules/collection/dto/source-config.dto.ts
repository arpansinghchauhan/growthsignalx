import { Type } from 'class-transformer';
import {
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUrl,
  Matches,
  Min,
  ValidateNested,
} from 'class-validator';

export const SOURCE_TIERS = ['A', 'B', 'C', 'D'] as const;
export const SOURCE_PRIORITIES = [
  'daily_core',
  'daily',
  'weekly',
  'event_driven',
  'later',
  'internal_only',
] as const;
export const SOURCE_METHODS = ['html_list', 'html_js', 'rss', 'api', 'manual', 'offline'] as const;
export const MANUAL_FREQUENCIES = ['daily', 'weekly', 'monthly', 'on_change'] as const;

export type SourceTierName = (typeof SOURCE_TIERS)[number];
export type SourcePriorityName = (typeof SOURCE_PRIORITIES)[number];
export type SourceMethodName = (typeof SOURCE_METHODS)[number];
export type ManualFrequency = (typeof MANUAL_FREQUENCIES)[number];

const KEY = /^[a-z][a-z0-9_]*$/;
const URL_OPTIONS = { protocols: ['http', 'https'], require_protocol: true };

/** One entry under `adapters:` in a sources.yaml file: a source a program collects from. */
export class AdapterSourceConfigDto {
  @Matches(KEY)
  key!: string;

  @IsString()
  @IsNotEmpty()
  name!: string;

  @IsString()
  @IsNotEmpty()
  category!: string;

  @IsIn(SOURCE_TIERS)
  tier!: SourceTierName;

  @IsIn(SOURCE_PRIORITIES)
  priority!: SourcePriorityName;

  @IsIn(SOURCE_METHODS)
  method!: SourceMethodName;

  @IsUrl(URL_OPTIONS)
  url!: string;

  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @IsUrl(URL_OPTIONS, { each: true })
  extraUrls?: string[];

  @IsString()
  @IsNotEmpty()
  schedule!: string;

  @IsInt()
  @Min(1)
  expectedMaxGapHours!: number;

  @IsOptional()
  @IsBoolean()
  needsJs?: boolean;

  @IsOptional()
  @Matches(/^[A-Z]{2}$/)
  stateCode?: string;

  @IsOptional()
  @IsString()
  notes?: string;
}

/** One entry under `manual:`: a source a person checks. It has no adapter and no schedule. */
export class ManualSourceConfigDto {
  @Matches(KEY)
  key!: string;

  @IsString()
  @IsNotEmpty()
  name!: string;

  @IsString()
  @IsNotEmpty()
  category!: string;

  @IsIn(SOURCE_TIERS)
  tier!: SourceTierName;

  @IsOptional()
  @IsUrl(URL_OPTIONS)
  url?: string;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  reason?: string;

  @IsIn(MANUAL_FREQUENCIES)
  frequency!: ManualFrequency;

  @IsOptional()
  @Matches(/^[A-Z]{2}$/)
  stateCode?: string;
}

/** The shape of config/shared/sources.yaml and config/cities/<slug>/sources.yaml. */
export class SourcesFileDto {
  /** Only in a city file; it must be the folder name. Absent in the shared file. */
  @IsOptional()
  @Matches(/^[a-z0-9]+(-[a-z0-9]+)*$/)
  city?: string;

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => AdapterSourceConfigDto)
  adapters!: AdapterSourceConfigDto[];

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ManualSourceConfigDto)
  manual!: ManualSourceConfigDto[];
}

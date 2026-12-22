import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  Allow,
  IsBoolean,
  IsISO8601,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { CONTENT_TYPES } from '../../processing/ai/content-types';

/** `true`/`false` from a query string; anything else stays as it is and fails validation. */
const toBoolean = ({ value }: { value: unknown }) =>
  value === 'true' ? true : value === 'false' ? false : value;

export class QueueQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID() cityId?: string;
  @ApiPropertyOptional({ enum: CONTENT_TYPES })
  @IsOptional()
  @IsIn(CONTENT_TYPES)
  contentType?: (typeof CONTENT_TYPES)[number];
  @ApiPropertyOptional() @IsOptional() @IsUUID() sourceId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(100) area?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @Transform(toBoolean)
  @IsBoolean()
  hasPersonalDataRisk?: boolean;
  @ApiPropertyOptional({ description: 'Only records this user holds the lock on' })
  @IsOptional()
  @Transform(toBoolean)
  @IsBoolean()
  mine?: boolean;
  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(10000)
  page?: number;
  @ApiPropertyOptional({ default: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}

/** The `revision` of the screen the change was made on; a record that moved since is refused. */
export class RevisionDto {
  @ApiProperty() @IsISO8601() revision!: string;
}

/** The evidence fields are optional here so that a missing one answers `EVIDENCE_REQUIRED`. */
export class EditFieldDto extends RevisionDto {
  @ApiProperty({ description: 'Shape depends on the field' }) @Allow() value?: unknown;
  @ApiPropertyOptional() @IsOptional() @IsUUID() documentId?: string;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) pageNumber?: number;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(2000) quote?: string;
}

export class VerifyFieldDto extends RevisionDto {
  @ApiProperty() @IsBoolean() verified!: boolean;
}

export class LockDto {
  @ApiProperty() name!: string;
  @ApiProperty() until!: string;
  @ApiProperty() mine!: boolean;
}

export class QueueItemDto {
  @ApiProperty() id!: string;
  @ApiProperty() contentType!: string;
  @ApiProperty() titleHi!: string;
  @ApiProperty() scope!: string;
  @ApiProperty() lifecycle!: string;
  @ApiProperty() urgencyLane!: string;
  @ApiProperty() attentionScore!: number;
  @ApiProperty() hasPersonalDataRisk!: boolean;
  @ApiProperty({ nullable: true, type: String }) sourceName!: string | null;
  @ApiProperty() createdAt!: string;
  @ApiProperty({ nullable: true, type: LockDto }) lock!: LockDto | null;
}

export class QueuePageDto {
  @ApiProperty({ type: [QueueItemDto] }) items!: QueueItemDto[];
  @ApiProperty() total!: number;
  @ApiProperty() page!: number;
  @ApiProperty() limit!: number;
}

export class EvidenceDto {
  @ApiProperty() documentId!: string;
  @ApiProperty() pageNumber!: number;
  @ApiProperty() quote!: string;
  @ApiProperty({ nullable: true, type: Object }) bbox!: unknown;
  @ApiProperty({ enum: ['model', 'editor'] }) extractedBy!: string;
  @ApiProperty() verified!: boolean;
}

export class ReviewFieldDto {
  @ApiProperty() name!: string;
  @ApiProperty() kind!: string;
  @ApiProperty({ nullable: true, type: Object }) value!: unknown;
  @ApiProperty({ nullable: true, type: EvidenceDto }) evidence!: EvidenceDto | null;
}

export class PageImageDto {
  @ApiProperty() pageNumber!: number;
  @ApiProperty({ description: 'Signed, short-lived' }) url!: string;
}

export class ReviewDocumentDto {
  @ApiProperty() id!: string;
  @ApiProperty({ nullable: true, type: String }) title!: string | null;
  @ApiProperty() sourceName!: string;
  @ApiProperty({ type: [PageImageDto] }) pages!: PageImageDto[];
}

export class ReviewRecordDto {
  @ApiProperty() id!: string;
  @ApiProperty() contentType!: string;
  @ApiProperty() scope!: string;
  @ApiProperty() lifecycle!: string;
  @ApiProperty() version!: number;
  @ApiProperty({ description: 'Send back with every change' }) revision!: string;
  @ApiProperty() hasPersonalDataRisk!: boolean;
  @ApiProperty({ description: 'A personal-data check is complete for this version' })
  piiChecked!: boolean;
  @ApiProperty({ nullable: true, type: LockDto }) lock!: LockDto | null;
  @ApiProperty({ type: [ReviewFieldDto] }) fields!: ReviewFieldDto[];
  @ApiProperty({ type: [ReviewDocumentDto] }) documents!: ReviewDocumentDto[];
}

export class GateRuleDto {
  @ApiProperty({ description: 'The rule number in Feature005 §6 (1 to 8)' }) rule!: number;
  @ApiProperty() key!: string;
  @ApiProperty() passed!: boolean;
  @ApiProperty({ description: 'Field names, counts and reason codes: never a value' })
  details!: Record<string, unknown>;
}

export class GateResultDto {
  @ApiProperty() passed!: boolean;
  @ApiProperty({ type: [GateRuleDto] }) rules!: GateRuleDto[];
}

export class EditionGateDto extends GateResultDto {
  @ApiProperty() editionId!: string;
  @ApiProperty() editionSlug!: string;
}

export class GateQueryDto {
  @ApiPropertyOptional({ description: 'One edition; every edition when omitted' })
  @IsOptional()
  @IsUUID()
  editionId?: string;
}

export class RecordGateDto {
  @ApiProperty() recordId!: string;
  @ApiProperty() version!: number;
  @ApiProperty({ type: [EditionGateDto] }) editions!: EditionGateDto[];
}

export class EditionCopyDto {
  @ApiProperty() fits!: boolean;
  @ApiProperty({ nullable: true }) fitReason!: string | null;
  @ApiProperty({ nullable: true }) title!: string | null;
  @ApiProperty({ nullable: true }) summary!: string | null;
  @ApiProperty({ nullable: true }) whyItMatters!: string | null;
  @ApiProperty({ nullable: true }) whatToDo!: string | null;
  @ApiProperty() language!: string;
  @ApiProperty({ enum: ['draft', 'approved', 'published', 'withdrawn'] }) status!: string;
  @ApiProperty() version!: number;
}

export class EditionColumnDto {
  @ApiProperty() editionId!: string;
  @ApiProperty() slug!: string;
  @ApiProperty() name!: string;
  @ApiProperty({ enum: ['live', 'planned'] }) editionStatus!: string;
  @ApiProperty({ description: "The edition's default language, used for a new copy" })
  language!: string;
  @ApiProperty({ type: [String] }) bannedWords!: string[];
  @ApiProperty({ type: EditionCopyDto, nullable: true }) copy!: EditionCopyDto | null;
  @ApiProperty({ type: GateResultDto }) gate!: GateResultDto;
}

export class EditionCopiesDto {
  @ApiProperty() recordId!: string;
  @ApiProperty() version!: number;
  @ApiProperty({ description: 'Send back with the next change; a record that moved is refused' })
  revision!: string;
  @ApiProperty({ type: [EditionColumnDto] }) editions!: EditionColumnDto[];
}

export class EditCopyDto extends RevisionDto {
  @ApiPropertyOptional() @IsOptional() @IsBoolean() fits?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) fitReason?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(300) title?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(1500) summary?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(1500) whyItMatters?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(1500) whatToDo?: string;
}

export class ClearPiiDto extends RevisionDto {
  @ApiProperty({ description: 'Why the finding is not personal data; audited' })
  @IsString()
  @MaxLength(1000)
  note!: string;
}

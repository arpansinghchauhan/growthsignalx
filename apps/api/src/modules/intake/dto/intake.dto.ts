import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, Matches, MaxLength } from 'class-validator';

export const UPLOAD_KINDS = ['photo_upload', 'press_note'] as const;
export const MAX_UPLOAD_FILES = 10;
export const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;

export class LinkIntakeDto {
  @ApiProperty() @IsString() @MaxLength(2000) url!: string;

  @ApiProperty({ description: 'Key of the source this link is from' })
  @IsString()
  @MaxLength(100)
  sourceKey!: string;

  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(1000) note?: string;
}

export class UploadIntakeDto {
  @ApiProperty({ enum: UPLOAD_KINDS })
  @IsIn(UPLOAD_KINDS)
  kind!: (typeof UPLOAD_KINDS)[number];

  @ApiProperty() @IsString() @MaxLength(100) sourceKey!: string;

  @ApiProperty({ description: 'The day the notice was seen, YYYY-MM-DD (IST)' })
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  dateSeen!: string;

  @ApiPropertyOptional({ description: 'Where a notice board is' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  location?: string;
}

export class IntakeResultDto {
  @ApiProperty() intakeItemId!: string;
  @ApiProperty({ nullable: true, type: String }) documentId!: string | null;
  @ApiProperty({ description: 'This content was already submitted; nothing new was queued' })
  duplicate!: boolean;
}

export class UploadResultDto {
  @ApiProperty({ type: [IntakeResultDto] }) items!: IntakeResultDto[];
}

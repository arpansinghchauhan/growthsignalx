import { IsIn, IsOptional, IsString, Matches, MaxLength } from 'class-validator';

export const FREQUENCIES = ['daily', 'weekly'] as const;

/** One line of config/cities/<slug>/checklist.yaml. */
export class ChecklistConfigDto {
  @Matches(/^[a-z0-9_]+$/) key!: string;
  @IsString() @MaxLength(200) labelHi!: string;
  @IsString() @MaxLength(200) labelEn!: string;
  @IsIn(FREQUENCIES) frequency!: (typeof FREQUENCIES)[number];
  @IsOptional() @IsString() url?: string;
  @IsOptional() @IsString() sourceKey?: string;
}

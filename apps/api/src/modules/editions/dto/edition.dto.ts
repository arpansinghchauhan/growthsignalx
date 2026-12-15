import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';
import { EDITION_STATUSES, EditionStatusName, Language, LANGUAGES } from './edition-config.dto';

export class ResolveEditionQueryDto {
  @ApiProperty({ example: 'jaankarbano.com', description: 'Host header of the request' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(260)
  host!: string;
}

/** What a site needs to present itself. Writing voice, weights and banned words stay internal. */
export class EditionDto {
  @ApiProperty({ example: 'jaankar-bano' })
  slug!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty()
  nameLatin!: string;

  @ApiProperty({ type: [String] })
  domains!: string[];

  @ApiProperty({ enum: LANGUAGES })
  defaultLanguage!: Language;

  @ApiProperty({ enum: LANGUAGES, isArray: true })
  languages!: Language[];

  @ApiProperty()
  theme!: string;

  @ApiProperty()
  tagline!: string;

  @ApiProperty()
  footerLine!: string;

  @ApiProperty()
  parentLine!: string;

  @ApiProperty({ enum: EDITION_STATUSES })
  status!: EditionStatusName;
}

import {
  ArrayNotEmpty,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsIn,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  Matches,
  ValidateBy,
} from 'class-validator';

export const LANGUAGES = ['hi', 'en'] as const;
export type Language = (typeof LANGUAGES)[number];
export const EDITION_STATUSES = ['live', 'planned'] as const;
export type EditionStatusName = (typeof EDITION_STATUSES)[number];

const IsWeightMap = () =>
  ValidateBy({
    name: 'isWeightMap',
    validator: {
      validate: (value: unknown) =>
        typeof value === 'object' &&
        value !== null &&
        !Array.isArray(value) &&
        Object.values(value).every((weight) => typeof weight === 'number' && weight >= 0),
      defaultMessage: () => '$property must map content types to numbers of 0 or more',
    },
  });

/** The shape of config/editions/<slug>.yaml. */
export class EditionConfigDto {
  @Matches(/^[a-z0-9]+(-[a-z0-9]+)*$/)
  slug!: string;

  @IsString()
  @IsNotEmpty()
  name!: string;

  @IsString()
  @IsNotEmpty()
  nameLatin!: string;

  /** Host names only: no scheme, port or path. */
  @IsArray()
  @ArrayNotEmpty()
  @ArrayUnique()
  @Matches(/^[a-z0-9-]+(\.[a-z0-9-]+)+$/, { each: true })
  domains!: string[];

  @IsIn(LANGUAGES)
  defaultLanguage!: Language;

  @IsArray()
  @ArrayNotEmpty()
  @ArrayUnique()
  @IsIn(LANGUAGES, { each: true })
  languages!: Language[];

  @IsString()
  @IsNotEmpty()
  theme!: string;

  @IsString()
  @IsNotEmpty()
  tagline!: string;

  @IsString()
  @IsNotEmpty()
  footerLine!: string;

  @IsString()
  @IsNotEmpty()
  parentLine!: string;

  @IsString()
  @IsNotEmpty()
  voice!: string;

  @IsObject()
  @IsWeightMap()
  contentTypeWeights!: Record<string, number>;

  @IsArray()
  @IsString({ each: true })
  bannedWords!: string[];

  @IsIn(EDITION_STATUSES)
  status!: EditionStatusName;

  /** Served to hosts no edition claims. Exactly one file sets it. */
  @IsOptional()
  @IsBoolean()
  isDefault?: boolean;
}

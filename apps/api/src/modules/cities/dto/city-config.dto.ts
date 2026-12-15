import { Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsLatitude,
  IsLongitude,
  IsNotEmpty,
  IsNumber,
  IsObject,
  IsString,
  Matches,
  ValidateNested,
} from 'class-validator';

export const CITY_STATUSES = ['live', 'coming_soon'] as const;
export type CityStatusName = (typeof CITY_STATUSES)[number];

class CentreConfig {
  @IsNumber()
  @IsLatitude()
  lat!: number;

  @IsNumber()
  @IsLongitude()
  lng!: number;
}

/** The shape of config/cities/<slug>/city.yaml. */
export class CityConfigDto {
  @Matches(/^[a-z0-9]+(-[a-z0-9]+)*$/)
  slug!: string;

  @IsString()
  @IsNotEmpty()
  nameHi!: string;

  @IsString()
  @IsNotEmpty()
  nameEn!: string;

  @Matches(/^[A-Z]{2}$/)
  stateCode!: string;

  @IsObject()
  @ValidateNested()
  @Type(() => CentreConfig)
  centre!: CentreConfig;

  @IsIn(CITY_STATUSES)
  status!: CityStatusName;

  @IsString()
  @IsNotEmpty()
  promiseLineHi!: string;

  @IsInt()
  sortOrder!: number;
}

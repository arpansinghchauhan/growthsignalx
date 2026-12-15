import { ApiProperty } from '@nestjs/swagger';
import { CITY_STATUSES, CityStatusName } from './city-config.dto';

export class CentrePointDto {
  @ApiProperty()
  lat!: number;

  @ApiProperty()
  lng!: number;
}

export class CityDto {
  @ApiProperty({ example: 'kanpur' })
  slug!: string;

  @ApiProperty({ example: 'कानपुर' })
  nameHi!: string;

  @ApiProperty({ example: 'Kanpur' })
  nameEn!: string;

  @ApiProperty({ example: 'UP' })
  stateCode!: string;

  @ApiProperty({ type: CentrePointDto })
  centre!: CentrePointDto;

  @ApiProperty({ enum: CITY_STATUSES })
  status!: CityStatusName;

  @ApiProperty()
  promiseLineHi!: string;
}

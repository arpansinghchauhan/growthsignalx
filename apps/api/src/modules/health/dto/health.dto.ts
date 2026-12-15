import { ApiProperty } from '@nestjs/swagger';

export type CheckStatus = 'ok' | 'error';

export class HealthDto {
  @ApiProperty({ enum: ['ok', 'degraded'] })
  status!: 'ok' | 'degraded';

  @ApiProperty({ enum: ['ok', 'error'] })
  db!: CheckStatus;

  @ApiProperty({ enum: ['ok', 'error'] })
  queue!: CheckStatus;
}

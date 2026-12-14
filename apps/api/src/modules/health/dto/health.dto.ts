export type CheckStatus = 'ok' | 'error';

export class HealthDto {
  status!: 'ok' | 'degraded';
  db!: CheckStatus;
  queue!: CheckStatus;
}

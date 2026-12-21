import type { Provider } from '@nestjs/common';
import { AppConfig } from '../../core/config/app-config';
import { APP_CONFIG } from '../../core/config/config.module';
import { buildChannels, NOTIFICATION_CHANNELS } from './services/channels';
import { loadMonitoringConfig, MONITORING_CONFIG } from './services/monitoring-config';

export const monitoringConfigProvider: Provider = {
  provide: MONITORING_CONFIG,
  inject: [APP_CONFIG],
  useFactory: (config: AppConfig) => loadMonitoringConfig(config.configDir),
};

export const channelsProvider: Provider = {
  provide: NOTIFICATION_CHANNELS,
  inject: [APP_CONFIG],
  useFactory: (config: AppConfig) => buildChannels(config.alerts),
};

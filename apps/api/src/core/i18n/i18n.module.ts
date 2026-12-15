import { Global, Module } from '@nestjs/common';
import { AppConfig } from '../config/app-config';
import { APP_CONFIG } from '../config/config.module';
import { TranslationService } from './translation.service';

@Global()
@Module({
  providers: [
    {
      provide: TranslationService,
      inject: [APP_CONFIG],
      useFactory: (config: AppConfig) =>
        new TranslationService({ warnOnMissing: config.nodeEnv !== 'production' }),
    },
  ],
  exports: [TranslationService],
})
export class I18nModule {}

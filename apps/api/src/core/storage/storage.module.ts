import { S3Client } from '@aws-sdk/client-s3';
import { Module } from '@nestjs/common';
import { AppConfig, StorageConfig } from '../config/app-config';
import { APP_CONFIG } from '../config/config.module';
import { LocalFilesController } from './local-files.controller';
import { LocalStorageDriver } from './local-storage.driver';
import { S3StorageDriver } from './s3-storage.driver';
import { StorageService } from './storage.service';

export function createStorageService(config: StorageConfig): StorageService {
  if (config.driver === 'local') {
    return new StorageService(new LocalStorageDriver(config.localDir, config.publicUrl));
  }
  const client = new S3Client({
    region: config.region,
    endpoint: config.endpoint,
    // S3-compatible servers usually expect the bucket in the path.
    forcePathStyle: Boolean(config.endpoint),
    credentials: { accessKeyId: config.accessKey, secretAccessKey: config.secretKey },
  });
  return new StorageService(new S3StorageDriver(client, config.bucket));
}

@Module({
  controllers: [LocalFilesController],
  providers: [
    {
      provide: StorageService,
      inject: [APP_CONFIG],
      useFactory: (config: AppConfig) => createStorageService(config.storage),
    },
  ],
  exports: [StorageService],
})
export class StorageModule {}

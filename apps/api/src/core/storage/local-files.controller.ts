import { extname } from 'node:path';
import {
  Controller,
  ForbiddenException,
  Get,
  Inject,
  NotFoundException,
  Param,
  Query,
  Res,
  StreamableFile,
} from '@nestjs/common';
import {
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import type { Response } from 'express';
import { Public } from '../auth/public.decorator';
import { AppConfig } from '../config/app-config';
import { APP_CONFIG } from '../config/config.module';
import { LocalUrlSigner } from './local-url-signer';
import { StorageObjectNotFoundError } from './storage.errors';
import { StorageService } from './storage.service';

const CONTENT_TYPES: Record<string, string> = {
  '.pdf': 'application/pdf',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.html': 'text/html; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
};

/** Types a browser displays without running anything. All others are sandboxed. */
const PASSIVE = new Set(['.pdf', '.png', '.jpg', '.jpeg', '.webp']);

/**
 * Dev only: serves files of the local storage driver. It needs no session because the URL is
 * signed and expires. It answers 404 with the s3 driver and in production.
 */
@Public()
@ApiTags('dev')
@Controller('dev/files')
export class LocalFilesController {
  private readonly signer: LocalUrlSigner | undefined;

  constructor(
    @Inject(APP_CONFIG) config: AppConfig,
    private readonly storage: StorageService,
  ) {
    const { storage: settings } = config;
    if (settings.driver === 'local' && settings.serveFiles) {
      this.signer = new LocalUrlSigner(settings.localDir);
    }
  }

  @Get('*key')
  @ApiOperation({ summary: 'Dev only: a file of the local storage driver, by signed link' })
  @ApiOkResponse({ description: 'The file itself, without the envelope' })
  @ApiForbiddenResponse({ description: 'Bad or expired link' })
  @ApiNotFoundResponse({ description: 'Not stored, s3 driver or production' })
  async read(
    @Param('key') segments: string[],
    @Query('expires') expires: string,
    @Query('sig') signature: string,
    @Res({ passthrough: true }) response: Response,
  ): Promise<StreamableFile> {
    if (!this.signer) throw new NotFoundException();
    const key = segments.join('/');
    const valid = await this.signer.verify(key, Number(expires), String(signature ?? ''));
    if (!valid) throw new ForbiddenException('Invalid or expired link');
    const body = await this.load(key);
    const extension = extname(key).toLowerCase();
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Cache-Control', 'no-store');
    if (!PASSIVE.has(extension)) response.setHeader('Content-Security-Policy', 'sandbox');
    return new StreamableFile(body, {
      type: CONTENT_TYPES[extension] ?? 'application/octet-stream',
    });
  }

  private async load(key: string): Promise<Buffer> {
    try {
      return await this.storage.get(key);
    } catch (error) {
      if (error instanceof StorageObjectNotFoundError) throw new NotFoundException();
      throw error;
    }
  }
}

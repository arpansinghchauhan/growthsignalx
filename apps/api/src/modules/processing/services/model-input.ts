import type { Document } from '../../../core/database/generated/client';
import type { StorageService } from '../../../core/storage/storage.service';
import type { AiImage } from '../ai/ai-client';

export async function loadPageImages(
  storage: StorageService,
  document: Document,
  limit: number,
): Promise<AiImage[]> {
  const mediaType = (['image/png', 'image/jpeg', 'image/webp', 'image/gif'] as const).find(
    (type) => type === document.mimeType,
  );
  const images: AiImage[] = [];
  for (const key of document.pageImageKeys.slice(0, limit)) {
    const bytes = await storage.get(key);
    images.push({ mediaType: mediaType ?? 'image/png', data: bytes.toString('base64') });
  }
  return images;
}

/** The facts about the document that are not in its pages. No personal data is in them. */
export function describeDocument(
  document: Document,
  sourceName: string | null,
  extra: string[] = [],
): string {
  const listed = document.listedDate ? document.listedDate.toISOString().slice(0, 10) : 'unknown';
  return [
    `Title as listed: ${document.titleRaw ?? 'unknown'}`,
    `Listed date: ${listed}`,
    `Source: ${sourceName ?? 'unknown'}`,
    `Pages available: ${document.pageImageKeys.length}`,
    ...extra,
  ].join('\n');
}

export function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}\n[text cut]` : text;
}

/** Adds a prompt version or model name to the comma-joined list stored on an intake item. */
export function joinUnique(previous: string | null, next: string): string {
  const parts = previous ? previous.split(',') : [];
  return (parts.includes(next) ? parts : [...parts, next]).join(',');
}

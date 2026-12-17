export interface RenderedPdf {
  /** Pages in the file, also those beyond `maxPages` that were not rendered. */
  pageCount: number;
  /** PNG bytes, page 1 first, at most `maxPages`. */
  pages: Buffer[];
}

export interface PdfRenderOptions {
  dpi: number;
  maxPages: number;
  /** Largest page image in pixels; a bigger MediaBox is scaled down to fit. Default 25 million. */
  maxPixels?: number;
  /** Stop between pages after this long. Default 120 000 ms. */
  maxMillis?: number;
}

export const DEFAULT_MAX_PIXELS = 25_000_000;
export const DEFAULT_MAX_MILLIS = 120_000;

/** Why a file cannot be rendered (corrupt, encrypted). Not retried: the bytes will not change. */
export class RenderError extends Error {}

export const PDF_RENDERER = Symbol('PDF_RENDERER');

/**
 * Turns a PDF into page images. This is the only way a PDF is read (ADR-0005): the interface has
 * no text method on purpose, because embedded Hindi text is often a legacy font and wrong.
 */
export interface PdfRenderer {
  render(pdf: Buffer, options: PdfRenderOptions): Promise<RenderedPdf>;
}

const POINTS_PER_INCH = 72;

/** The scale for a page of `widthPt` x `heightPt` points: `scale`, reduced so it stays within `maxPixels`. */
export function fitScale(
  widthPt: number,
  heightPt: number,
  scale: number,
  maxPixels: number,
): number {
  const pixels = widthPt * scale * (heightPt * scale);
  if (!Number.isFinite(pixels) || pixels <= maxPixels) return scale;
  return scale * Math.sqrt(maxPixels / pixels);
}

/** mupdf (WASM) is ES-module only, so it is loaded on first use (ADR-0012). */
export class MupdfPdfRenderer implements PdfRenderer {
  async render(
    pdf: Buffer,
    {
      dpi,
      maxPages,
      maxPixels = DEFAULT_MAX_PIXELS,
      maxMillis = DEFAULT_MAX_MILLIS,
    }: PdfRenderOptions,
  ): Promise<RenderedPdf> {
    const mupdf = await import('mupdf');
    let document: ReturnType<typeof mupdf.Document.openDocument>;
    try {
      document = mupdf.Document.openDocument(pdf, 'application/pdf');
    } catch (error) {
      throw new RenderError(`PDF cannot be opened: ${(error as Error).message}`);
    }
    try {
      if (document.needsPassword()) throw new RenderError('PDF is password protected');
      const pageCount = document.countPages();
      const scale = dpi / POINTS_PER_INCH;
      const pages: Buffer[] = [];
      const startedAt = Date.now();
      for (let index = 0; index < Math.min(pageCount, maxPages); index++) {
        if (Date.now() - startedAt > maxMillis) {
          throw new RenderError(`PDF rendering exceeded ${maxMillis} ms`);
        }
        const page = document.loadPage(index);
        try {
          const [x0, y0, x1, y1] = page.getBounds();
          const pageScale = fitScale(x1 - x0, y1 - y0, scale, maxPixels);
          const pixmap = page.toPixmap(
            mupdf.Matrix.scale(pageScale, pageScale),
            mupdf.ColorSpace.DeviceRGB,
            false,
          );
          try {
            pages.push(Buffer.from(pixmap.asPNG()));
          } finally {
            pixmap.destroy();
          }
        } finally {
          page.destroy();
        }
      }
      return { pageCount, pages };
    } catch (error) {
      if (error instanceof RenderError) throw error;
      throw new RenderError(`PDF cannot be rendered: ${(error as Error).message}`);
    } finally {
      document.destroy();
    }
  }
}

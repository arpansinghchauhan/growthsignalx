export interface RenderedPdf {
  /** Pages in the file, also those beyond `maxPages` that were not rendered. */
  pageCount: number;
  /** PNG bytes, page 1 first, at most `maxPages`. */
  pages: Buffer[];
}

export interface PdfRenderOptions {
  dpi: number;
  maxPages: number;
}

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

/** mupdf (WASM) is ES-module only, so it is loaded on first use (ADR-0012). */
export class MupdfPdfRenderer implements PdfRenderer {
  async render(pdf: Buffer, { dpi, maxPages }: PdfRenderOptions): Promise<RenderedPdf> {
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
      for (let index = 0; index < Math.min(pageCount, maxPages); index++) {
        const page = document.loadPage(index);
        try {
          const pixmap = page.toPixmap(
            mupdf.Matrix.scale(scale, scale),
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

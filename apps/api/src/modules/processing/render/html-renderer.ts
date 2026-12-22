import * as cheerio from 'cheerio';
import { RenderError } from './pdf-renderer';

export interface RenderedHtml {
  /** PNG of the whole page. */
  screenshot: Buffer;
  /** The readable text of the page: no scripts, menus or footers. */
  text: string;
}

export const HTML_RENDERER = Symbol('HTML_RENDERER');

export interface HtmlRenderer {
  render(html: Buffer, originUrl: string): Promise<RenderedHtml>;
}

const NOISE = 'script, style, noscript, template, nav, aside, iframe, svg';
const FORM_CONTROLS = 'input, select, textarea, button, option';
const MAIN = 'main, article, [role=main]';

/** Main text of an archived page, one line per block, whitespace collapsed. */
export function extractMainText(html: string): string {
  const $ = cheerio.load(html);
  $(NOISE).remove();
  // ASP.NET pages wrap the whole body in one <form>: unwrap forms and drop only their controls.
  $('form').each((_, form) => {
    $(form).replaceWith($(form).contents());
  });
  $(FORM_CONTROLS).remove();
  const root = $(MAIN).first();
  // header/footer are page chrome only outside main/article; inside they hold the title and dates.
  if (root.length === 0) $('header, footer').remove();
  const scope = root.length > 0 ? root : $('body');
  const lines: string[] = [];
  scope.find('h1, h2, h3, h4, h5, h6, p, li, td, th, pre, blockquote, div').each((_, element) => {
    // Only leaf-ish blocks: a div that holds other blocks is covered by its children.
    if ($(element).children('h1, h2, h3, h4, h5, h6, p, li, td, th, pre, blockquote, div').length) {
      return;
    }
    const line = $(element).text().replace(/\s+/g, ' ').trim();
    if (line) lines.push(line);
  });
  if (lines.length === 0) {
    const flat = scope.text().replace(/\s+/g, ' ').trim();
    return flat;
  }
  return lines.join('\n');
}

const VIEWPORT = { width: 1280, height: 1600 };

/**
 * Archived HTML without `<link>` elements and with `<base href>` as the first child of `<head>`. A prefix before the doctype
 * would throw the page into quirks mode, so the page is parsed and the base inserted properly.
 */
export function withBase(html: string, originUrl: string): string {
  const $ = cheerio.load(html);
  // Every <link> (stylesheets, icons, preload, prefetch, preconnect) is dropped: all requests are
  // refused anyway, and Chromium's prefetch gets past `context.route`, so only removal is safe.
  $('link').remove();
  $('head').prepend(`<base href="${originUrl.replace(/"/g, '&quot;')}">`);
  return $.html();
}

/**
 * Renders the archived bytes, never the live address: scripts are off and every network request
 * is refused, so rendering cannot fetch anything or skip the polite client (ADR-0004).
 */
export class PlaywrightHtmlRenderer implements HtmlRenderer {
  async render(html: Buffer, originUrl: string): Promise<RenderedHtml> {
    const text = extractMainText(html.toString('utf8'));
    const { chromium } = await import('playwright');
    const browser = await chromium.launch();
    try {
      const context = await browser.newContext({ javaScriptEnabled: false, viewport: VIEWPORT });
      await context.route('**/*', (route) => route.abort());
      const page = await context.newPage();
      // The origin is only the base for relative links; nothing is loaded from it.
      await page.setContent(withBase(html.toString('utf8'), originUrl), {
        waitUntil: 'domcontentloaded',
      });
      const screenshot = await page.screenshot({ fullPage: true, type: 'png' });
      return { screenshot: Buffer.from(screenshot), text };
    } catch (error) {
      throw new RenderError(`Page cannot be rendered: ${(error as Error).message}`);
    } finally {
      await browser.close();
    }
  }
}

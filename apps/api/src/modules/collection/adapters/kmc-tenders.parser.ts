import type { ListedItem } from './adapter';
import { parseDatedDocumentLinks } from './dated-links.parser';

/**
 * Tender and notice PDFs on the Nagar Nigam tenders page (Feature003 §6). Only this static page is
 * read: the noticeboard page redirects to an error page and is not used.
 */
export function parseKmcTenders(html: string, pageUrl: string): ListedItem[] {
  return parseDatedDocumentLinks(html, pageUrl, { skipAddress: /noticeboard/i });
}

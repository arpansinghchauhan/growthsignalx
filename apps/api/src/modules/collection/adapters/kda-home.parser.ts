import type { ListedItem } from './adapter';
import { parseDatedDocumentLinks } from './dated-links.parser';

/**
 * The PDF links on the KDA homepage, about 95, with the date in the title (Feature003 §6).
 * Lists of named people (allotment results) are collected like any other PDF: they are recorded
 * only, and Feature004 flags them as personal data before anything is published.
 */
export function parseKdaHome(html: string, pageUrl: string): ListedItem[] {
  return parseDatedDocumentLinks(html, pageUrl);
}

import type { Adapter } from './adapter';
import { HtmlListAdapter } from './html-list.adapter';
import { parseDatedDocumentLinks } from './dated-links.parser';
import { parseMsmeSchemes } from './msme-schemes.parser';
import { parseNoticeBoard } from './notice-board.parser';
import { pibAdapter, rssAdapter } from './rss.adapter';

/**
 * The state (UP) and national adapters (Feature003 §6). The two information-department pages and
 * the labour-board homepage are lists of dated document links, like the Kanpur KMC page.
 */
export function upNationalAdapters(): Adapter[] {
  return [
    new HtmlListAdapter('up_info_cabinet', parseDatedDocumentLinks),
    new HtmlListAdapter('up_info_cm_press', parseDatedDocumentLinks),
    new HtmlListAdapter('upsssc_notices', parseNoticeBoard),
    new HtmlListAdapter('uppsc_notices', parseNoticeBoard),
    new HtmlListAdapter('upbocw_home', parseDatedDocumentLinks),
    new HtmlListAdapter('up_msme_schemes', parseMsmeSchemes),
    rssAdapter('rbi_press'),
    pibAdapter('pib_rss'),
  ];
}

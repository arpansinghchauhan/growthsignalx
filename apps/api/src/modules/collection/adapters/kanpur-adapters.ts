import type { Adapter } from './adapter';
import { parseDistrictNotices } from './district-notices.parser';
import { HtmlListAdapter } from './html-list.adapter';
import { parseKdaHome } from './kda-home.parser';
import { parseKmcTenders } from './kmc-tenders.parser';

/** How many pages of past notices one run reads at most (10 rows a page). */
const PAST_NOTICE_PAGES = 30;

/** The Kanpur adapters (Feature003 §6). The four district lists share one parser. */
export function kanpurAdapters(): Adapter[] {
  return [
    new HtmlListAdapter('district_office_notices', parseDistrictNotices),
    new HtmlListAdapter('district_tenders', parseDistrictNotices),
    new HtmlListAdapter('district_recruitment', parseDistrictNotices),
    new HtmlListAdapter('district_past_notices', parseDistrictNotices, {
      paged: { maxPages: PAST_NOTICE_PAGES },
    }),
    new HtmlListAdapter('kmc_tenders', parseKmcTenders),
    new HtmlListAdapter('kda_home', parseKdaHome),
  ];
}

import type { Adapter } from './adapter';
import { parseDistrictNotices } from './district-notices.parser';
import { HtmlListAdapter } from './html-list.adapter';
import { parseKdaHome } from './kda-home.parser';
import { parseKmcTenders } from './kmc-tenders.parser';

/** How many pages of past notices one run reads at most (10 rows a page). */
const PAST_NOTICE_PAGES = 30;

/** Where each Kanpur source's documents live: the site itself and, for the district, its file CDN. */
const DISTRICT_HOSTS = ['kanpurnagar.nic.in', 'cdn.s3waas.gov.in'];
const KMC_HOSTS = ['kmc.up.nic.in'];
const KDA_HOSTS = ['kdaindia.co.in'];

/** The Kanpur adapters (Feature003 §6). The four district lists share one parser. */
export function kanpurAdapters(): Adapter[] {
  return [
    new HtmlListAdapter('district_office_notices', parseDistrictNotices, {
      allowedHosts: DISTRICT_HOSTS,
    }),
    new HtmlListAdapter('district_tenders', parseDistrictNotices, { allowedHosts: DISTRICT_HOSTS }),
    new HtmlListAdapter('district_recruitment', parseDistrictNotices, {
      allowedHosts: DISTRICT_HOSTS,
    }),
    new HtmlListAdapter('district_past_notices', parseDistrictNotices, {
      paged: { maxPages: PAST_NOTICE_PAGES },
      allowedHosts: DISTRICT_HOSTS,
    }),
    new HtmlListAdapter('kmc_tenders', parseKmcTenders, { allowedHosts: KMC_HOSTS }),
    new HtmlListAdapter('kda_home', parseKdaHome, { allowedHosts: KDA_HOSTS }),
  ];
}

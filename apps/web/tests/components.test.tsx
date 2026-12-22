import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import en from '../i18n/en.json';
import hi from '../i18n/hi.json';
import { daysBetween, fill, ui } from '../lib/ui-text';
import {
  AlertBanner,
  ApplyButton,
  AreaPicker,
  areaMatches,
  CorrectionNotice,
  DeadlineChip,
  DisclosureFooter,
  DocumentsList,
  EligibilityList,
  EmptyState,
  ErrorState,
  EvidenceViewer,
  FilterChips,
  HowToApply,
  RecordCard,
  RecordCardSkeleton,
  SearchBox,
  ShareBar,
  SourceBox,
  StateFrame,
  StatusBadge,
  THEME,
  whatsappUrl,
  type RecordCardData,
} from '../themes/jaankar';

afterEach(cleanup);

const record: RecordCardData = {
  id: 'r1',
  href: '/yojana/r1',
  type: 'scheme',
  title: 'छात्रवृत्ति योजना',
  benefit: 'सालाना सहायता',
  amountLabel: '₹1,20,000',
  daysLeft: 6,
  area: 'काकादेव',
  department: 'KDA',
  verified: true,
};

describe('catalogues and tokens', () => {
  const keys = (o: object, p = ''): string[] =>
    Object.entries(o).flatMap(([k, v]) =>
      typeof v === 'object' && v !== null ? keys(v, `${p}${k}.`) : [`${p}${k}`],
    );
  it('keeps the Hindi and English ui catalogues in step', () => {
    expect(keys(en.ui)).toEqual(keys(hi.ui));
  });
  it('has no Devanagari or Latin sentence literals in component sources', () => {
    const dirs = ['components/ui', 'components/public'].map((d) => path.join(__dirname, '..', d));
    for (const file of dirs.flatMap((d) => readdirSync(d).map((f) => path.join(d, f)))) {
      expect(readFileSync(file, 'utf8'), file).not.toMatch(/[\u0900-\u097F]/);
    }
  });
  it('names the theme', () => expect(THEME).toBe('jaankar'));
  it('fills markers and measures days', () => {
    expect(fill('{n} दिन', { n: 6 })).toBe('6 दिन');
    expect(fill('{x}', {})).toBe('{x}');
    expect(daysBetween('2027-01-01', '2027-01-07')).toBe(6);
  });
});

describe('badges and chips', () => {
  it.each([
    [6, ui.deadline.left.replace('{n}', '6')],
    [3, ui.deadline.left.replace('{n}', '3')],
    [1, ui.deadline.leftOne],
    [0, ui.deadline.today],
    [-1, ui.deadline.closed],
  ])('DeadlineChip %i days', (days, text) => {
    render(<DeadlineChip daysLeft={days} />);
    expect(screen.getByText(text)).toBeTruthy();
  });
  it('uses closing colours at 3 days or fewer, never for 4+', () => {
    const { container, rerender } = render(<DeadlineChip daysLeft={3} />);
    expect(container.innerHTML).toContain('bg-closing-bg');
    rerender(<DeadlineChip daysLeft={4} />);
    expect(container.innerHTML).not.toContain('bg-closing-bg');
  });
  it('shows status as word plus icon', () => {
    const { container } = render(<StatusBadge status="closing" />);
    expect(container.textContent).toContain(ui.status.closing);
    expect(container.querySelector('[aria-hidden="true"]')).toBeTruthy();
  });
});

describe('RecordCard', () => {
  it('shows type, title link, amount badge, deadline, source and verified mark', () => {
    render(<RecordCard record={record} />);
    expect(screen.getByRole('link', { name: record.title }).getAttribute('href')).toBe(record.href);
    expect(screen.getByText('₹1,20,000')).toBeTruthy();
    expect(screen.getByText(ui.type.scheme)).toBeTruthy();
    expect(screen.getByText(ui.card.source.replace('{dept}', 'KDA'))).toBeTruthy();
    expect(screen.getByText(ui.card.verifiedMark)).toBeTruthy();
  });
  it('omits the amount badge, deadline and verified mark when absent', () => {
    render(
      <RecordCard
        record={{ ...record, amountLabel: undefined, daysLeft: undefined, verified: false }}
      />,
    );
    expect(screen.queryByText(ui.card.verifiedMark)).toBeNull();
    expect(screen.queryByText(/₹/)).toBeNull();
  });
  it('has skeleton, empty and error states', () => {
    const { container } = render(<RecordCardSkeleton />);
    expect(container.querySelectorAll('[aria-hidden="true"]').length).toBeGreaterThan(0);
    cleanup();
    render(<EmptyState />);
    expect(screen.getByRole('link', { name: ui.empty.all })).toBeTruthy();
    cleanup();
    const retry = vi.fn();
    render(<ErrorState onRetry={retry} />);
    fireEvent.click(screen.getByRole('button', { name: ui.common.retry }));
    expect(retry).toHaveBeenCalled();
    expect(screen.getByRole('alert')).toBeTruthy();
  });
  it('StateFrame picks the right state', () => {
    const view = (state: 'loading' | 'empty' | 'error' | 'ready') => (
      <StateFrame state={state} skeleton={<i>sk</i>}>
        <b>ready</b>
      </StateFrame>
    );
    const { rerender } = render(view('loading'));
    expect(screen.getByRole('status').getAttribute('aria-busy')).toBe('true');
    rerender(view('empty'));
    expect(screen.getByText(ui.empty.title)).toBeTruthy();
    rerender(view('error'));
    expect(screen.getByRole('alert')).toBeTruthy();
    rerender(view('ready'));
    expect(screen.getByText('ready')).toBeTruthy();
  });
});

describe('AlertBanner', () => {
  it('shows area, window and source and is dismissible', () => {
    render(
      <AlertBanner
        alert={{ id: 'a', title: 'बिजली बंद', area: 'आर्य नगर', window: '10-2', department: 'KESCO' }}
      />,
    );
    expect(screen.getByRole('alert').textContent).toContain('आर्य नगर');
    fireEvent.click(screen.getByRole('button', { name: ui.alert.dismiss }));
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('SourceBox and EvidenceViewer', () => {
  const source = {
    department: 'KDA',
    documentTitle: 'अधिसूचना',
    documentDate: '1 जनवरी 2027',
    verifiedOn: '2 जनवरी 2027',
    officialUrl: 'https://kda.example/n.pdf',
    savedPages: [{ src: '/p/1.png' }, { src: '/p/2.png' }],
  };
  it('shows all proof fields and a safe official link', () => {
    render(<SourceBox source={source} />);
    for (const v of ['KDA', 'अधिसूचना', '1 जनवरी 2027', '2 जनवरी 2027'])
      expect(screen.getByText(v)).toBeTruthy();
    const link = screen.getByRole('link', { name: ui.source.officialLink });
    expect(link.getAttribute('rel')).toContain('noopener');
    expect(link.getAttribute('target')).toBe('_blank');
  });
  it('opens the saved copy in the viewer and pages through it', () => {
    render(<SourceBox source={source} />);
    fireEvent.click(screen.getByRole('button', { name: ui.source.savedCopy }));
    expect(screen.getByRole('status').getAttribute('aria-label')).toBe(ui.viewer.loading);
    const img = screen.getByAltText(ui.viewer.pageAlt.replace('{n}', '1'));
    fireEvent.load(img);
    expect(
      screen.getByText(ui.viewer.page.replace('{n}', '1').replace('{total}', '2')),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: ui.viewer.next }));
    expect(screen.getByAltText(ui.viewer.pageAlt.replace('{n}', '2'))).toBeTruthy();
    expect(screen.getByRole('button', { name: ui.viewer.next }).hasAttribute('disabled')).toBe(
      true,
    );
  });
  it('hides the saved copy for a PII-flagged document', () => {
    render(<SourceBox source={{ ...source, piiFlagged: true }} />);
    expect(screen.queryByRole('button', { name: ui.source.savedCopy })).toBeNull();
    expect(screen.queryByText(ui.source.noCopy)).toBeNull();
  });
  it('says so when there is no saved copy', () => {
    render(<SourceBox source={{ ...source, savedPages: undefined }} />);
    expect(screen.getByText(ui.source.noCopy)).toBeTruthy();
  });
  it('viewer shows empty and error states', () => {
    const { rerender } = render(<EvidenceViewer pages={[]} />);
    expect(screen.getByText(ui.viewer.empty)).toBeTruthy();
    rerender(<EvidenceViewer pages={[{ src: '/x.png' }]} />);
    fireEvent.error(screen.getByAltText(ui.viewer.pageAlt.replace('{n}', '1')));
    expect(screen.getByRole('alert').textContent).toBe(ui.viewer.error);
  });
});

describe('lists and how to apply', () => {
  it('EligibilityList starts with the standard sentence and handles empty', () => {
    const { rerender } = render(<EligibilityList items={['आयु 18+']} />);
    expect(screen.getByText(ui.eligibility.intro)).toBeTruthy();
    rerender(<EligibilityList items={[]} />);
    expect(screen.getByText(ui.eligibility.empty)).toBeTruthy();
  });
  it('DocumentsList prints and handles empty', () => {
    const print = vi.spyOn(window, 'print').mockImplementation(() => {});
    const { rerender } = render(<DocumentsList items={['आधार']} />);
    fireEvent.click(screen.getByRole('button', { name: ui.documents.print }));
    expect(print).toHaveBeenCalled();
    rerender(<DocumentsList items={[]} />);
    expect(screen.getByText(ui.documents.empty)).toBeTruthy();
  });
  it('HowToApply switches between online and office tabs with the address', () => {
    render(
      <HowToApply
        how={{ online: ['वेबसाइट खोलें'], offline: { steps: ['कार्यालय जाएं'], address: 'माल रोड' } }}
      />,
    );
    expect(screen.getByText('वेबसाइट खोलें')).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: ui.how.offline }));
    expect(screen.getByText('कार्यालय जाएं')).toBeTruthy();
    expect(screen.getByRole('tabpanel').textContent).toContain('माल रोड');
  });
  it('HowToApply shows an empty message', () => {
    render(<HowToApply how={{ online: [], offline: { steps: [] } }} />);
    expect(screen.getByText(ui.how.empty)).toBeTruthy();
  });
});

describe('ShareBar', () => {
  const share = { title: 'T', benefit: 'B', lastDate: '15 जनवरी 2027', url: 'https://x.example/r' };
  it('builds a wa.me link with the title, benefit, last date and URL', () => {
    const url = whatsappUrl(share);
    expect(url.startsWith('https://wa.me/?text=')).toBe(true);
    const text = decodeURIComponent(url.split('text=')[1]!);
    for (const part of ['T', 'B', share.lastDate, share.url]) expect(text).toContain(part);
  });
  it('copies the link and shows a toast, or the failure', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });
    render(<ShareBar share={share} />);
    fireEvent.click(screen.getByRole('button', { name: ui.share.copy }));
    expect(await screen.findByText(ui.share.copied)).toBeTruthy();
    expect(writeText).toHaveBeenCalledWith(share.url);
    writeText.mockRejectedValueOnce(new Error('no'));
    fireEvent.click(screen.getByRole('button', { name: ui.share.copy }));
    expect(await screen.findByText(ui.share.copyFailed)).toBeTruthy();
  });
});

describe('filters, search and area picker', () => {
  it('FilterChips multi-select and clear', () => {
    const onChange = vi.fn();
    render(<FilterChips selected={['jobs']} onChange={onChange} />);
    fireEvent.click(screen.getByRole('button', { name: ui.filters.audience.students }));
    expect(onChange).toHaveBeenLastCalledWith(['jobs', 'students']);
    fireEvent.click(screen.getByRole('button', { name: ui.filters.audience.jobs }));
    expect(onChange).toHaveBeenLastCalledWith([]);
    fireEvent.click(screen.getByRole('button', { name: ui.filters.all }));
    expect(onChange).toHaveBeenLastCalledWith([]);
  });
  it('SearchBox is labelled and submits', () => {
    const onSubmit = vi.fn();
    const onChange = vi.fn();
    render(<SearchBox value="" onChange={onChange} onSubmit={onSubmit} />);
    fireEvent.change(screen.getByRole('searchbox', { name: ui.search.label }), {
      target: { value: 'kda' },
    });
    expect(onChange).toHaveBeenCalledWith('kda');
    fireEvent.submit(screen.getByRole('search'));
    expect(onSubmit).toHaveBeenCalled();
  });
  const areas = [
    { id: '1', name: 'काकादेव', nameLatin: 'Kakadeo', aliases: ['kakadev'] },
    { id: '2', name: 'आर्य नगर', nameLatin: 'Arya Nagar' },
  ];
  it('matches Hindi, English and alias names', () => {
    expect(areaMatches(areas[0]!, 'काका')).toBe(true);
    expect(areaMatches(areas[0]!, 'KAKADEV')).toBe(true);
    expect(areaMatches(areas[1]!, 'kakadeo')).toBe(false);
    expect(areaMatches(areas[1]!, '')).toBe(true);
  });
  it('AreaPicker filters, selects, and shows empty, loading and error', () => {
    const onSelect = vi.fn();
    const { rerender } = render(<AreaPicker areas={areas} onSelect={onSelect} />);
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'arya' } });
    const list = screen.getByRole('list');
    expect(within(list).getAllByRole('button')).toHaveLength(1);
    fireEvent.click(within(list).getByRole('button'));
    expect(onSelect).toHaveBeenCalledWith(areas[1]);
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'zzz' } });
    expect(screen.getByText(ui.area.empty)).toBeTruthy();
    rerender(<AreaPicker areas={[]} state="loading" onSelect={onSelect} />);
    expect(screen.getByRole('status').getAttribute('aria-label')).toBe(ui.area.loading);
    rerender(<AreaPicker areas={[]} state="error" onSelect={onSelect} />);
    expect(screen.getByText(ui.area.error)).toBeTruthy();
  });
});

describe('notices and apply sheet', () => {
  it('CorrectionNotice and DisclosureFooter', () => {
    render(
      <>
        <CorrectionNotice date="3 जनवरी 2027" historyHref="/h" />
        <DisclosureFooter extra="extra" />
      </>,
    );
    expect(screen.getByRole('link', { name: ui.correction.history }).getAttribute('href')).toBe(
      '/h',
    );
    expect(screen.getByRole('contentinfo').textContent).toContain(ui.footer.text);
  });
  it('ApplyButton shows the government-site sheet with the domain and fee warning first', () => {
    render(<ApplyButton url="https://up.gov.in/apply" />);
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: ui.apply.go }));
    const dialog = screen.getByRole('dialog');
    expect(dialog.textContent).toContain('up.gov.in');
    expect(dialog.textContent).toContain(ui.apply.noFee);
    expect(
      within(dialog).getByRole('link', { name: ui.apply.continue }).getAttribute('target'),
    ).toBe('_blank');
    fireEvent.click(within(dialog).getByRole('button', { name: ui.apply.cancel }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

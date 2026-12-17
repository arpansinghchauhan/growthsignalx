import { MupdfPdfRenderer, RenderError } from '../render/pdf-renderer';
import { document, item, PNG, renderHarness } from './fakes';

describe('RenderService', () => {
  it('renders a PDF to page images only and stores their keys on the document', async () => {
    const h = renderHarness({});
    h.pdf.render.mockResolvedValue({ pageCount: 2, pages: [PNG, PNG] });

    await h.service.run('item-1');

    expect(h.pdf.render).toHaveBeenCalledWith(Buffer.from('original'), { dpi: 170, maxPages: 30 });
    expect(h.storage.put).toHaveBeenCalledWith('pages/doc-1/001.png', PNG, 'image/png');
    expect(h.storage.put).toHaveBeenCalledWith('pages/doc-1/002.png', PNG, 'image/png');
    expect(h.documents.setPages).toHaveBeenCalledWith('doc-1', 2, [
      'pages/doc-1/001.png',
      'pages/doc-1/002.png',
    ]);
    expect(h.html.render).not.toHaveBeenCalled();
    expect(h.events.emit).toHaveBeenCalledWith(
      'processing.document.rendered',
      expect.objectContaining({ intakeItemId: 'item-1', documentId: 'doc-1' }),
    );
  });

  it('never fills text from a PDF (ADR-0005): rawText is not written', async () => {
    const h = renderHarness({});
    h.pdf.render.mockResolvedValue({ pageCount: 1, pages: [PNG] });
    await h.service.run('item-1');
    for (const [, data] of h.intakeRepo.update.mock.calls as unknown as [string, object][]) {
      expect(data).not.toHaveProperty('rawText');
    }
  });

  it('has no text-extraction path for PDFs: the renderer shape is pages and a count only', async () => {
    expect(Object.getOwnPropertyNames(MupdfPdfRenderer.prototype).sort()).toEqual([
      'constructor',
      'render',
    ]);
    const h = renderHarness({});
    h.pdf.render.mockResolvedValue({ pageCount: 1, pages: [PNG] });
    await h.service.run('item-1');
    const rendered = await h.pdf.render.mock.results[0]!.value;
    expect(Object.keys(rendered).sort()).toEqual(['pageCount', 'pages']);
  });

  it('renders an octet-stream file that starts with %PDF- as a PDF', async () => {
    const h = renderHarness({ document: document({ mimeType: 'application/octet-stream' }) });
    h.stored.set('documents/x/2026/12/abc.pdf', Buffer.from('%PDF-1.7 ...'));
    h.pdf.render.mockResolvedValue({ pageCount: 1, pages: [PNG] });
    await h.service.run('item-1');
    expect(h.pdf.render).toHaveBeenCalled();
    expect(h.documents.setPages).toHaveBeenCalledWith('doc-1', 1, expect.any(Array));
  });

  it('fails an octet-stream file that is not a PDF as unsupported', async () => {
    const h = renderHarness({
      document: document({
        mimeType: 'application/octet-stream',
        originUrl: 'https://example.test/download?id=7',
      }),
    });
    h.stored.set('documents/x/2026/12/abc.pdf', Buffer.from('MZ binary'));
    await h.service.run('item-1');
    expect(h.pdf.render).not.toHaveBeenCalled();
    expect(h.intakeRepo.update).toHaveBeenCalledWith(
      'item-1',
      expect.objectContaining({ status: 'failed' }),
    );
  });

  it('renders an HTML page again when its stored text is empty', async () => {
    const h = renderHarness({
      document: document({ mimeType: 'text/html', pageImageKeys: ['pages/doc-1/001.png'] }),
      item: item({ rawText: '' }),
    });
    h.stored.set('pages/doc-1/001.png', PNG);
    h.html.render.mockResolvedValue({ screenshot: PNG, text: 'निविदा' });
    await h.service.run('item-1');
    expect(h.html.render).toHaveBeenCalled();
  });

  it('keeps the page count of a long PDF and renders only the configured pages', async () => {
    const h = renderHarness({});
    h.pdf.render.mockResolvedValue({ pageCount: 80, pages: [PNG, PNG, PNG] });
    await h.service.run('item-1');
    expect(h.documents.setPages).toHaveBeenCalledWith('doc-1', 80, expect.any(Array));
  });

  it('passes an image through: its stored original is the page', async () => {
    const h = renderHarness({
      document: document({ mimeType: 'image/jpeg', storageKey: 'uploads/a.jpg' }),
    });
    await h.service.run('item-1');
    expect(h.documents.setPages).toHaveBeenCalledWith('doc-1', 1, ['uploads/a.jpg']);
    expect(h.pdf.render).not.toHaveBeenCalled();
    expect(h.html.render).not.toHaveBeenCalled();
  });

  it('screenshots an HTML page and keeps its main text on the intake item', async () => {
    const h = renderHarness({
      document: document({ mimeType: 'text/html', originUrl: 'https://example.test/n' }),
    });
    h.html.render.mockResolvedValue({ screenshot: PNG, text: 'अंतिम तिथि 5 जनवरी' });
    await h.service.run('item-1');
    expect(h.html.render).toHaveBeenCalledWith(Buffer.from('original'), 'https://example.test/n');
    expect(h.documents.setPages).toHaveBeenCalledWith('doc-1', 1, ['pages/doc-1/001.png']);
    expect(h.intakeRepo.update).toHaveBeenCalledWith('item-1', {
      rawText: 'अंतिम तिथि 5 जनवरी',
      screenshotKey: 'pages/doc-1/001.png',
    });
  });

  it('does not render an HTML page twice when it was already rendered', async () => {
    const h = renderHarness({
      item: item({ status: 'in_processing', rawText: 'text' }),
      document: document({ mimeType: 'text/html', pageImageKeys: ['pages/doc-1/001.png'] }),
    });
    h.stored.set('pages/doc-1/001.png', PNG);
    await h.service.run('item-1');
    expect(h.html.render).not.toHaveBeenCalled();
    expect(h.documents.setPages).not.toHaveBeenCalled();
    expect(h.events.emit).toHaveBeenCalled();
  });

  it('marks the item in_processing when it starts', async () => {
    const h = renderHarness({});
    h.pdf.render.mockResolvedValue({ pageCount: 1, pages: [PNG] });
    await h.service.run('item-1');
    expect(h.intakeRepo.update).toHaveBeenCalledWith('item-1', { status: 'in_processing' });
  });

  it('fails the item, without a retry, when the file cannot be rendered', async () => {
    const h = renderHarness({});
    h.pdf.render.mockRejectedValue(new RenderError('PDF is password protected'));
    await expect(h.service.run('item-1')).resolves.toBeUndefined();
    expect(h.intakeRepo.update).toHaveBeenLastCalledWith('item-1', {
      status: 'failed',
      error: 'PDF is password protected',
    });
    expect(h.events.emit).not.toHaveBeenCalled();
  });

  it('fails the item for a file type that cannot be read', async () => {
    const h = renderHarness({ document: document({ mimeType: 'application/vnd.ms-excel' }) });
    await h.service.run('item-1');
    expect(h.intakeRepo.update).toHaveBeenLastCalledWith('item-1', {
      status: 'failed',
      error: 'Unsupported file type: application/vnd.ms-excel',
    });
  });

  it('fails the item when its PDF has no pages', async () => {
    const h = renderHarness({});
    h.pdf.render.mockResolvedValue({ pageCount: 0, pages: [] });
    await h.service.run('item-1');
    expect(h.intakeRepo.update).toHaveBeenLastCalledWith('item-1', {
      status: 'failed',
      error: 'PDF has no pages',
    });
  });

  it('throws a storage error so the job is retried', async () => {
    const h = renderHarness({});
    h.storage.get.mockRejectedValue(new Error('disk offline'));
    await expect(h.service.run('item-1')).rejects.toThrow('disk offline');
    expect(h.intakeRepo.update).not.toHaveBeenCalledWith(
      'item-1',
      expect.objectContaining({ status: 'failed' }),
    );
  });

  it('fails the item when its document row is gone', async () => {
    const h = renderHarness({ document: null });
    await h.service.run('item-1');
    expect(h.intakeRepo.update).toHaveBeenCalledWith('item-1', {
      status: 'failed',
      error: 'document_missing',
    });
  });

  it.each(['triaged_out', 'linked', 'failed'] as const)(
    'leaves a %s item alone',
    async (status) => {
      const h = renderHarness({ item: item({ status }) });
      await h.service.run('item-1');
      expect(h.storage.get).not.toHaveBeenCalled();
      expect(h.events.emit).not.toHaveBeenCalled();
    },
  );

  it('ignores an item that does not exist or has no document', async () => {
    await renderHarness({ item: null }).service.run('x');
    const h = renderHarness({ item: item({ documentId: null }) });
    await h.service.run('item-1');
    expect(h.storage.get).not.toHaveBeenCalled();
  });
});

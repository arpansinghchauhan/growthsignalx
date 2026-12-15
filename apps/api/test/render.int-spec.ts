import { spawnSync } from 'node:child_process';
import { apiDir } from './test-env';

// mupdf and playwright are loaded with import(), which Jest cannot do: run them in a child process.
const script = `
const { existsSync } = require('node:fs');
const { MupdfPdfRenderer, RenderError } = require('./dist/modules/processing/render/pdf-renderer');
const { PlaywrightHtmlRenderer } = require('./dist/modules/processing/render/html-renderer');

function minimalPdf(pages) {
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>'];
  const kids = Array.from({ length: pages }, (_, i) => 3 + i + ' 0 R').join(' ');
  objects.push('<< /Type /Pages /Kids [' + kids + '] /Count ' + pages + ' >>');
  for (let i = 0; i < pages; i++) objects.push('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 144 72] >>');
  let body = '%PDF-1.4\\n';
  const offsets = [];
  objects.forEach((object, i) => {
    offsets.push(body.length);
    body += (i + 1) + ' 0 obj\\n' + object + '\\nendobj\\n';
  });
  const xref = body.length;
  body += 'xref\\n0 ' + (objects.length + 1) + '\\n0000000000 65535 f \\n';
  for (const offset of offsets) body += String(offset).padStart(10, '0') + ' 00000 n \\n';
  body += 'trailer\\n<< /Size ' + (objects.length + 1) + ' /Root 1 0 R >>\\nstartxref\\n' + xref + '\\n%%EOF';
  return Buffer.from(body, 'latin1');
}

const isPng = (buffer) => buffer.subarray(0, 8).toString('hex') === '89504e470d0a1a0a';

(async () => {
  const pdf = new MupdfPdfRenderer();
  const three = await pdf.render(minimalPdf(3), { dpi: 144, maxPages: 2 });
  let corrupt = 'none';
  try { await pdf.render(Buffer.from('not a pdf'), { dpi: 170, maxPages: 30 }); }
  catch (error) { corrupt = error instanceof RenderError ? 'RenderError' : 'other'; }

  let html = 'skipped';
  const { chromium } = await import('playwright');
  if (existsSync(chromium.executablePath())) {
    const rendered = await new PlaywrightHtmlRenderer().render(
      Buffer.from('<html><body><main><h1>सूचना</h1><p>अंतिम तिथि</p></main><script>document.title="x"</script></body></html>'),
      'https://example.test/n',
    );
    html = isPng(rendered.screenshot) && rendered.text === 'सूचना\\nअंतिम तिथि' ? 'ok' : 'bad:' + rendered.text;
  }
  process.stdout.write('RESULT ' + JSON.stringify({
    pageCount: three.pageCount,
    rendered: three.pages.length,
    png: three.pages.every(isPng),
    // 144 pt wide at 144 DPI is 288 px.
    width: three.pages[0].readUInt32BE(16),
    corrupt,
    html,
  }) + '\\n');
})().catch((error) => { process.stderr.write(String(error.stack)); process.exit(1); });
`;

describe('Render step with the real mupdf and Playwright', () => {
  it('renders PDF pages to PNG at the asked resolution and page cap, and refuses a corrupt file', () => {
    const result = spawnSync(process.execPath, ['-e', script], {
      cwd: apiDir,
      encoding: 'utf8',
      timeout: 90_000,
    });
    expect({ status: result.status, stderr: result.stderr }).toMatchObject({ status: 0 });
    const line = result.stdout.split('\n').find((text) => text.startsWith('RESULT '));
    const outcome = JSON.parse(line!.slice('RESULT '.length));
    expect(outcome).toMatchObject({
      pageCount: 3,
      rendered: 2,
      png: true,
      width: 288,
      corrupt: 'RenderError',
    });
    // Playwright's browser is not installed on CI: the HTML screenshot is checked where it is.
    expect(['ok', 'skipped']).toContain(outcome.html);
  }, 120_000);
});

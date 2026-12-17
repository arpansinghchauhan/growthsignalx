import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { PlaywrightHtmlRenderer } from '../render/html-renderer';

// Needs an installed Chromium (`npx playwright install chromium`): set RUN_CHROMIUM_TESTS=1.
// eslint-disable-next-line no-restricted-properties -- test-only switch, not application config
const run = process.env.RUN_CHROMIUM_TESTS === '1' ? describe : describe.skip;

run('PlaywrightHtmlRenderer (Chromium)', () => {
  let server: Server;
  let origin: string;
  const requested: string[] = [];

  beforeAll(async () => {
    server = createServer((request, response) => {
      requested.push(request.url ?? '');
      response.writeHead(200, { 'content-type': 'image/png' }).end();
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await new Promise((resolve) => server.close(resolve));
  });

  it('makes no request for images, stylesheets or meta refresh in the archived page', async () => {
    const html = Buffer.from(
      `<!DOCTYPE html><html><head><meta http-equiv="refresh" content="0;url=/refresh">` +
        `<link rel="stylesheet" href="/style.css"></head>` +
        `<body><img src="/image.png"><p>निविदा</p></body></html>`,
    );
    const rendered = await new PlaywrightHtmlRenderer().render(html, `${origin}/page`);
    expect(rendered.screenshot.subarray(1, 4).toString()).toBe('PNG');
    expect(rendered.text).toBe('निविदा');
    expect(requested).toEqual([]);
  }, 60_000);
});

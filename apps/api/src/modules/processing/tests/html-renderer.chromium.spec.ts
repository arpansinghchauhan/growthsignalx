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
  let connections = 0;

  beforeAll(async () => {
    server = createServer((request, response) => {
      requested.push(request.url ?? '');
      response.writeHead(200, { 'content-type': 'image/png' }).end();
    });
    server.on('connection', () => (connections += 1));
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

  it('makes no request for any other link, media, embed or style resource either (GSX-87)', async () => {
    const before = requested.length;
    const connectionsBefore = connections;
    const html = Buffer.from(
      `<!DOCTYPE html><html><head>` +
        `<link rel="icon" href="/favicon.ico"><link rel="preload" href="/preload.woff2" as="font">` +
        `<link rel="modulepreload" href="/module.js">` +
        `<link rel="dns-prefetch" href="${origin}"><link rel="preconnect" href="${origin}">` +
        `<style>@import url("/imported.css"); body { background: url("/bg.png") }</style>` +
        `<script src="/script.js"></script></head>` +
        `<body background="/body-bg.png">` +
        `<img src="/a.png" srcset="/a-2x.png 2x"><picture><source srcset="/b.webp"><img src="/b.png"></picture>` +
        `<video poster="/poster.png" src="/video.mp4"></video><audio src="/audio.mp3"></audio>` +
        `<object data="/object.pdf"></object><embed src="/embed.swf"><iframe src="/frame.html"></iframe>` +
        `<input type="image" src="/button.png"><div style="background-image:url('/inline.png')">x</div>` +
        `<p>सूचना</p></body></html>`,
    );
    const rendered = await new PlaywrightHtmlRenderer().render(html, `${origin}/page2`);
    expect(rendered.screenshot.subarray(1, 4).toString()).toBe('PNG');
    expect(rendered.text).toContain('सूचना');
    expect(requested.slice(before)).toEqual([]);
    // preconnect and dns-prefetch open a socket without an HTTP request
    expect(connections - connectionsBefore).toBe(0);
  }, 60_000);

  // GSX-87 finding: Chromium's prefetch bypasses `context.route`, so this request reaches the origin
  // although the render must never fetch (ADR-0004). `it.failing` passes while it is broken and
  // fails once the renderer is fixed: then change it to `it`.
  it.failing(
    'makes no request for <link rel="prefetch"> (known defect, GSX-87)',
    async () => {
      const before = requested.length;
      const html = Buffer.from(
        `<!DOCTYPE html><html><head><link rel="prefetch" href="/prefetch.html"></head>` +
          `<body><p>सूचना</p></body></html>`,
      );
      await new PlaywrightHtmlRenderer().render(html, `${origin}/page3`);
      expect(requested.slice(before)).toEqual([]);
    },
    60_000,
  );
});

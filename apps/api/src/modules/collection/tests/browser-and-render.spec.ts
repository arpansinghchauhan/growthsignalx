import { FetchError } from '../http/fetch-error';
import { PoliteHttpClient } from '../http/polite-http-client';
import type { HttpTransport } from '../http/transport';
import { FakeClock, FakeTransport } from '../http/tests/fakes';

const page = (body: string) => ({ status: 200, contentType: 'text/html', body: Buffer.from(body) });

function setup(renderTransport?: HttpTransport) {
  const clock = new FakeClock();
  const plain = new FakeTransport(clock); // robots.txt is a 404 here: everything allowed
  const rendered: { url: string; at: number }[] = [];
  const browser: HttpTransport =
    renderTransport ??
    (async (request) => {
      rendered.push({ url: request.url, at: clock.now() });
      return page('<html><body><ul><li>rendered</li></ul></body></html>');
    });
  const client = new PoliteHttpClient({
    botName: 'Brand',
    botContactUrl: 'https://brand.example/bot',
    transport: plain.transport,
    renderTransport: browser,
    clock,
  });
  return { client, plain, rendered, clock };
}

describe('needsJs pages go through the browser transport, under the same rules', () => {
  it('loads the page with the render transport and robots.txt with the plain one', async () => {
    const { client, plain, rendered } = setup();
    const response = await client.get('https://site.gov.in/list', { render: true });
    expect(response.body.toString()).toContain('rendered');
    expect(rendered.map((r) => r.url)).toEqual(['https://site.gov.in/list']);
    expect(plain.urls()).toEqual(['https://site.gov.in/robots.txt']);
  });

  it('keeps the 3 s gap between a rendered page and the next request to that host', async () => {
    const { client, rendered } = setup();
    await client.get('https://site.gov.in/a', { render: true });
    await client.get('https://site.gov.in/b', { render: true });
    expect(rendered[1]!.at - rendered[0]!.at).toBeGreaterThanOrEqual(3_000);
  });

  it('a plain get never uses the browser', async () => {
    const { client, plain, rendered } = setup();
    plain.on('https://site.gov.in/file', page('plain'));
    await client.get('https://site.gov.in/file');
    expect(rendered).toEqual([]);
  });

  it('refuses a rendered get when no browser is configured', async () => {
    const clock = new FakeClock();
    const client = new PoliteHttpClient({
      botName: 'Brand',
      botContactUrl: 'https://brand.example/bot',
      transport: new FakeTransport(clock).transport,
      clock,
    });
    await expect(client.get('https://site.gov.in/x', { render: true })).rejects.toMatchObject({
      kind: 'parse',
    });
  });

  it('still detects a login wall in a rendered page', async () => {
    const { client } = setup(async () => page('<form><input type="password" name="p"></form>'));
    const failure = await client.get('https://site.gov.in/x', { render: true }).catch((e) => e);
    expect(failure).toBeInstanceOf(FetchError);
    expect((failure as FetchError).kind).toBe('blocked');
  });
});

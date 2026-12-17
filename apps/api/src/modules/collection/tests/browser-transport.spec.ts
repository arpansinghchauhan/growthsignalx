import { FetchError } from '../http/fetch-error';

const goto = jest.fn();
const content = jest.fn();
const closeContext = jest.fn();
const newContext = jest.fn();
const closeBrowser = jest.fn();
const launch = jest.fn();

jest.mock('playwright', () => ({ chromium: { launch: (...a: unknown[]) => launch(...a) } }));

import { BrowserTransport } from '../http/browser-transport';

const request = {
  url: 'https://site.gov.in/list',
  userAgent: 'Brand-bot/1.0 (+https://brand.example/bot)',
  connectTimeoutMs: 10_000,
  totalTimeoutMs: 60_000,
  maxBytes: 1_000,
};

beforeEach(() => {
  jest.resetAllMocks();
  goto.mockResolvedValue({ status: () => 200 });
  content.mockResolvedValue('<html><body>js page</body></html>');
  newContext.mockResolvedValue({
    newPage: async () => ({ goto, content }),
    close: closeContext,
  });
  launch.mockResolvedValue({ newContext, close: closeBrowser });
});

describe('BrowserTransport', () => {
  it('uses the bot User-Agent, returns the rendered HTML and closes the context', async () => {
    const transport = new BrowserTransport();
    const response = await transport.transport(request);
    expect(response).toMatchObject({
      status: 200,
      contentType: expect.stringContaining('text/html'),
    });
    expect(response.body.toString()).toContain('js page');
    expect(newContext).toHaveBeenCalledWith({ userAgent: request.userAgent });
    expect(closeContext).toHaveBeenCalledTimes(1);
  });

  it('never switches certificate checking off', async () => {
    await new BrowserTransport().transport(request);
    expect(JSON.stringify([newContext.mock.calls, launch.mock.calls])).not.toMatch(/ignoreHTTPS/i);
  });

  it('shares one browser between requests and closes it once', async () => {
    const transport = new BrowserTransport();
    await transport.transport(request);
    await transport.transport(request);
    expect(launch).toHaveBeenCalledTimes(1);
    await transport.close();
    expect(closeBrowser).toHaveBeenCalledTimes(1);
  });

  it('reports a certificate error as tls', async () => {
    goto.mockRejectedValue(
      new Error('page.goto: net::ERR_CERT_DATE_INVALID at https://site.gov.in'),
    );
    const failure = await new BrowserTransport().transport(request).catch((e) => e);
    expect(failure).toBeInstanceOf(FetchError);
    expect(failure.kind).toBe('tls');
    expect(closeContext).toHaveBeenCalled();
  });

  it('reports a timeout as timeout and anything else as network', async () => {
    goto.mockRejectedValueOnce(
      Object.assign(new Error('Timeout 60000ms exceeded'), { name: 'TimeoutError' }),
    );
    expect(await new BrowserTransport().transport(request).catch((e) => e.kind)).toBe('timeout');
    goto.mockRejectedValueOnce(new Error('net::ERR_CONNECTION_REFUSED\nmore'));
    expect(await new BrowserTransport().transport(request).catch((e) => e.kind)).toBe('network');
  });

  it('refuses a page larger than the limit', async () => {
    content.mockResolvedValue('x'.repeat(2_000));
    expect(await new BrowserTransport().transport(request).catch((e) => e.kind)).toBe('network');
  });

  it('reports a missing browser as network and tries again next time', async () => {
    launch.mockRejectedValueOnce(new Error('Executable does not exist'));
    const transport = new BrowserTransport();
    expect(await transport.transport(request).catch((e) => e.kind)).toBe('network');
    await expect(transport.transport(request)).resolves.toMatchObject({ status: 200 });
  });
});

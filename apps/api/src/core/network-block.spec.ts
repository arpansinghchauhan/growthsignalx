import { createServer } from 'node:http';

describe('unit tests have no network', () => {
  it('refuses a connection to a host that is not this machine', async () => {
    const error = await fetch('https://example.com/').then(
      () => undefined,
      (e: unknown) => e as Error & { cause?: Error },
    );
    expect(error?.cause?.message).toMatch(/Network is blocked/);
  });

  it('still lets a test talk to this machine', async () => {
    const server = createServer((_request, response) => response.end('ok'));
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    const { port } = server.address() as { port: number };
    try {
      expect(await (await fetch(`http://127.0.0.1:${port}/`)).text()).toBe('ok');
    } finally {
      server.close();
    }
  });
});

import http from 'node:http';
import net from 'node:net';
import type { AddressInfo } from 'node:net';
import zlib from 'node:zlib';
import { FetchError } from '../fetch-error';
import { classify } from '../polite-http-client';
import { createFetchTransport, fetchTransport, type TransportRequest } from '../transport';

/** The real transport against servers on this machine (the SSRF guard is off for these only). */
const local = createFetchTransport({ allowPrivateAddresses: true });
const request = (port: number, over: Partial<TransportRequest> = {}): TransportRequest => ({
  url: `http://127.0.0.1:${port}/`,
  userAgent: 'test-bot/1.0',
  connectTimeoutMs: 1_000,
  totalTimeoutMs: 5_000,
  maxBytes: 1_000,
  ...over,
});

describe('fetchTransport', () => {
  const servers: Array<http.Server | net.Server> = [];
  const sockets = new Set<net.Socket>();
  afterEach(async () => {
    sockets.forEach((socket) => socket.destroy());
    sockets.clear();
    await Promise.all(
      servers.splice(0).map((s) => new Promise<void>((done) => s.close(() => done()))),
    );
  });

  const listen = async <T extends http.Server | net.Server>(server: T): Promise<number> => {
    servers.push(server);
    server.on('connection', (socket: net.Socket) => sockets.add(socket));
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    return (server.address() as AddressInfo).port;
  };

  it('returns status, type, location and body, and sends the bot identity', async () => {
    let agent = '';
    const port = await listen(
      http.createServer((req, res) => {
        agent = String(req.headers['user-agent']);
        res.writeHead(301, { 'content-type': 'text/html', location: '/next' });
        res.end('moved');
      }),
    );
    const response = await local(request(port));
    expect(response).toMatchObject({ status: 301, contentType: 'text/html', location: '/next' });
    expect(response.body.toString()).toBe('moved');
    expect(agent).toBe('test-bot/1.0');
  });

  describe('byte cap', () => {
    it('refuses a declared length over the cap without reading the body', async () => {
      const port = await listen(
        http.createServer((_req, res) => {
          res.writeHead(200, { 'content-length': '5000' });
          res.write('x');
        }),
      );
      await expect(local(request(port))).rejects.toMatchObject({ kind: 'network' });
    });

    it('stops a streamed body at the cap even when no length is declared', async () => {
      let sent = 0;
      let closed: () => void = () => undefined;
      const aborted = new Promise<void>((resolve) => (closed = resolve));
      const port = await listen(
        http.createServer((req, res) => {
          res.writeHead(200, { 'content-type': 'text/plain' });
          const timer = setInterval(() => {
            sent += 500;
            res.write('x'.repeat(500));
          }, 5);
          res.on('close', () => {
            clearInterval(timer);
            closed();
          });
          req.on('error', () => undefined);
        }),
      );
      await expect(local(request(port))).rejects.toThrow(/larger than 1000 bytes/);
      await aborted; // the server saw the connection dropped: nothing kept streaming
      expect(sent).toBeLessThan(10_000);
    });

    it('counts a compressed body after decompression (a zip bomb stays under the cap)', async () => {
      const bomb = zlib.gzipSync(Buffer.alloc(100_000, 'a'));
      expect(bomb.length).toBeLessThan(1_000);
      const port = await listen(
        http.createServer((_req, res) => {
          res.writeHead(200, { 'content-encoding': 'gzip', 'content-length': bomb.length });
          res.end(bomb);
        }),
      );
      await expect(local(request(port))).rejects.toThrow(/larger than 1000 bytes/);
    });

    it('decompresses a normal compressed body', async () => {
      const port = await listen(
        http.createServer((_req, res) => {
          res.writeHead(200, { 'content-encoding': 'gzip' });
          res.end(zlib.gzipSync('hello'));
        }),
      );
      expect((await local(request(port))).body.toString()).toBe('hello');
    });
  });

  describe('timeouts', () => {
    it('gives up when the server never answers, and classifies it as a timeout', async () => {
      const port = await listen(net.createServer(() => undefined)); // accepts, says nothing
      const error = await local(request(port, { connectTimeoutMs: 50 })).catch((e: unknown) => e);
      expect(classify(error)).toMatchObject({ kind: 'timeout' });
    });

    it('applies the total timeout to a body that never ends', async () => {
      const port = await listen(
        http.createServer((_req, res) => {
          res.writeHead(200);
          res.write('x');
        }),
      );
      const error = await local(request(port, { totalTimeoutMs: 100 })).catch((e: unknown) => e);
      expect(classify(error)).toMatchObject({ kind: 'timeout' });
    });
  });

  describe('TLS errors from the real stack', () => {
    it('maps a server that is not speaking TLS to a network error that is retried, not tls', async () => {
      const port = await listen(
        net.createServer((socket) => {
          socket.on('error', () => undefined);
          socket.end('HTTP/1.1 200 OK\r\n\r\n');
        }),
      );
      const error = await local(request(port, { url: `https://127.0.0.1:${port}/` })).catch(
        (e: unknown) => e,
      );
      expect(typeof error).toBe('object');
      const codes = [
        (error as { code?: string }).code,
        (error as { cause?: { code?: string } }).cause?.code,
      ];
      expect(codes.some((c) => c === 'EPROTO' || c?.startsWith('ERR_SSL'))).toBe(true);
      expect(classify(error).kind).toBe('network');
    });
  });

  describe('private addresses (SSRF)', () => {
    it('refuses an IP literal that is loopback, private or link-local', async () => {
      for (const url of [
        'http://127.0.0.1:1/',
        'http://10.0.0.5/',
        'http://169.254.169.254/latest/meta-data/',
        'http://[::1]/',
      ]) {
        await expect(fetchTransport({ ...request(1), url })).rejects.toMatchObject({
          kind: 'network',
          message: expect.stringMatching(/not a public address/),
        });
      }
    });

    it('refuses a name that resolves to a private address, and never connects', async () => {
      let connections = 0;
      const port = await listen(
        net.createServer((socket) => {
          connections++;
          socket.destroy();
        }),
      );
      // "localhost" resolves to loopback: the lookup guard must refuse it before any connection.
      const error = await fetchTransport({
        ...request(port),
        url: `http://localhost:${port}/`,
      }).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(FetchError);
      expect((error as FetchError).message).toMatch(/not a public address/);
      expect(connections).toBe(0);
    });
  });
});

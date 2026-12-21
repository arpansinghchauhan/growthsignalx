import http from 'node:http';
import https from 'node:https';
import dns from 'node:dns';
import { isIP } from 'node:net';
import { Readable, pipeline } from 'node:stream';
import zlib from 'node:zlib';
import { isBlockedAddress } from './address-guard';
import { FetchError } from './fetch-error';

export interface TransportRequest {
  url: string;
  userAgent: string;
  /** Time allowed until the server starts to answer. */
  connectTimeoutMs: number;
  /** Time allowed for the whole request, body included. */
  totalTimeoutMs: number;
  maxBytes: number;
}

export interface TransportResponse {
  status: number;
  contentType: string;
  /** The Location header of a redirect. */
  location?: string;
  body: Buffer;
}

/** One HTTP request, no redirects followed, no retries. Tests replace it with a fake. */
export type HttpTransport = (request: TransportRequest) => Promise<TransportResponse>;

export interface FetchTransportOptions {
  /** Tests only: lets the transport reach a server on this machine. Production never sets it. */
  allowPrivateAddresses?: boolean;
}

const tooLarge = (maxBytes: number): FetchError =>
  new FetchError('network', `response larger than ${maxBytes} bytes`);

const refused = (host: string): FetchError =>
  new FetchError('network', `refused: ${host} is not a public address`);

type LookupCallback = (
  error: NodeJS.ErrnoException | null,
  address: string | dns.LookupAddress[],
  family?: number,
) => void;

/**
 * Resolves the host and refuses private, loopback and link-local answers. Doing it in the socket's
 * own lookup means the address that is checked is the address that is connected to (no DNS
 * rebinding gap), on every redirect hop, because each hop is a new request.
 */
function guardedLookup(allowPrivate: boolean) {
  return (hostname: string, options: dns.LookupOptions, callback: LookupCallback): void => {
    dns.lookup(hostname, { ...options, all: true }, (error, addresses) => {
      if (error) return callback(error, '', 0);
      const allowed = allowPrivate
        ? addresses
        : addresses.filter((entry) => !isBlockedAddress(entry.address));
      // One private answer among public ones is a rebinding trick as much as a mistake: refuse.
      if (allowed.length === 0 || allowed.length !== addresses.length) {
        return callback(refused(hostname) as unknown as NodeJS.ErrnoException, '', 0);
      }
      if (options.all) return callback(null, allowed);
      callback(null, allowed[0]!.address, allowed[0]!.family);
    });
  };
}

function decoderFor(encoding: string | undefined): zlib.Gunzip | zlib.BrotliDecompress | null {
  switch ((encoding ?? '').trim().toLowerCase()) {
    case 'gzip':
    case 'x-gzip':
      return zlib.createGunzip();
    case 'deflate':
      return zlib.createInflate();
    case 'br':
      return zlib.createBrotliDecompress();
    default:
      return null;
  }
}

/** Reads the body and gives up the moment it passes `maxBytes`, without buffering the rest. */
async function readCapped(stream: Readable, maxBytes: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of stream) {
    const part = chunk as Buffer;
    size += part.length;
    if (size > maxBytes) {
      stream.destroy();
      throw tooLarge(maxBytes);
    }
    chunks.push(part);
  }
  return Buffer.concat(chunks);
}

/**
 * The real transport, on Node's `http`/`https`. Certificate checking is Node's default and stays
 * on: nothing here turns it off, and a test scans the collection code for any switch that would.
 * The body is streamed and the request is aborted at `maxBytes`, also for compressed bodies
 * (counted after decompression). Addresses are checked in the socket lookup (see above).
 */
export function createFetchTransport(options: FetchTransportOptions = {}): HttpTransport {
  const allowPrivate = options.allowPrivateAddresses === true;
  return (request) =>
    new Promise<TransportResponse>((resolve, reject) => {
      let url: URL;
      try {
        url = new URL(request.url);
      } catch {
        return reject(new FetchError('parse', 'not a URL'));
      }
      // An IP written into the URL never reaches the lookup, so it is judged here.
      const literal = url.hostname.replace(/^\[|\]$/g, '');
      if (!allowPrivate && isIP(literal) !== 0 && isBlockedAddress(literal)) {
        return reject(refused(url.host));
      }

      let settled = false;
      const fail = (error: unknown): void => {
        if (settled) return;
        settled = true;
        clearTimeout(connectTimer);
        clearTimeout(totalTimer);
        req.destroy();
        reject(error);
      };
      const timeout = (message: string): Error => {
        const error = new Error(message);
        error.name = 'TimeoutError';
        return error;
      };

      const client = url.protocol === 'https:' ? https : http;
      const req = client.request(
        url,
        {
          method: 'GET',
          headers: {
            'user-agent': request.userAgent,
            accept: '*/*',
            'accept-encoding': 'gzip, deflate, br',
          },
          lookup: guardedLookup(allowPrivate) as never,
        },
        (res) => {
          clearTimeout(connectTimer);
          const declared = Number(res.headers['content-length'] ?? 0);
          if (declared > request.maxBytes) return fail(tooLarge(request.maxBytes));
          const decoder = decoderFor(res.headers['content-encoding']);
          const stream: Readable = decoder
            ? pipeline(res, decoder, (error) => {
                if (error) decoder.destroy(error);
              })
            : res;
          readCapped(stream, request.maxBytes).then((body) => {
            if (settled) return;
            settled = true;
            clearTimeout(totalTimer);
            const location = res.headers.location;
            resolve({
              status: res.statusCode ?? 0,
              contentType: res.headers['content-type'] ?? 'application/octet-stream',
              ...(location ? { location } : {}),
              body,
            });
          }, fail);
        },
      );
      const connectTimer = setTimeout(
        () => fail(timeout('no answer within the connect timeout')),
        request.connectTimeoutMs,
      );
      const totalTimer = setTimeout(
        () => fail(timeout('request exceeded the total timeout')),
        request.totalTimeoutMs,
      );
      req.on('error', fail);
      req.end();
    });
}

export const fetchTransport: HttpTransport = createFetchTransport();

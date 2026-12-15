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

/**
 * The real transport, on Node's `fetch`. Certificate checking is Node's default and stays on:
 * nothing here turns it off, and a test scans the collection code for any switch that would.
 */
export const fetchTransport: HttpTransport = async (request) => {
  const total = AbortSignal.timeout(request.totalTimeoutMs);
  const connect = new AbortController();
  const connectTimer = setTimeout(() => connect.abort(), request.connectTimeoutMs);
  try {
    const response = await fetch(request.url, {
      redirect: 'manual',
      headers: { 'user-agent': request.userAgent, accept: '*/*' },
      signal: AbortSignal.any([total, connect.signal]),
    });
    clearTimeout(connectTimer);
    const declared = Number(response.headers.get('content-length') ?? 0);
    if (declared > request.maxBytes) {
      await response.body?.cancel();
      throw new FetchError('network', `response larger than ${request.maxBytes} bytes`);
    }
    const body = Buffer.from(await response.arrayBuffer());
    if (body.length > request.maxBytes) {
      throw new FetchError('network', `response larger than ${request.maxBytes} bytes`);
    }
    return {
      status: response.status,
      contentType: response.headers.get('content-type') ?? 'application/octet-stream',
      location: response.headers.get('location') ?? undefined,
      body,
    };
  } finally {
    clearTimeout(connectTimer);
  }
};

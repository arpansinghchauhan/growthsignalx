import type { Clock } from '../clock';
import type { HttpTransport, TransportRequest, TransportResponse } from '../transport';

/** Time that only moves when the code sleeps, so a 3 s gap costs nothing to test. */
export class FakeClock implements Clock {
  time = 1_000_000;
  sleeps: number[] = [];
  now(): number {
    return this.time;
  }
  async sleep(ms: number): Promise<void> {
    this.sleeps.push(ms);
    this.time += ms;
  }
}

export type Reply = Partial<TransportResponse> | Error;

export interface Call extends TransportRequest {
  at: number;
}

/** A transport that answers from a script and never touches the network. */
export class FakeTransport {
  calls: Call[] = [];
  private readonly replies = new Map<string, Reply[]>();

  constructor(private readonly clock: FakeClock) {}

  /** Replies for a URL, used in order; the last one repeats. */
  on(url: string, ...replies: Reply[]): this {
    this.replies.set(url, replies);
    return this;
  }

  readonly transport: HttpTransport = async (request) => {
    this.calls.push({ ...request, at: this.clock.now() });
    const queue = this.replies.get(request.url) ?? [{ status: 404 }];
    const reply = queue.length > 1 ? queue.shift()! : queue[0]!;
    if (reply instanceof Error) throw reply;
    return {
      status: 200,
      contentType: 'text/html; charset=utf-8',
      body: Buffer.from('<html><body>ok</body></html>'),
      ...reply,
    };
  };

  urls(): string[] {
    return this.calls.map((call) => call.url);
  }
}

/** An error shaped like the ones Node raises for a certificate problem. */
export function tlsError(code = 'CERT_HAS_EXPIRED'): Error {
  const error = new TypeError('fetch failed');
  (error as { cause?: unknown }).cause = Object.assign(new Error('certificate'), { code });
  return error;
}

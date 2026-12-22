import { NextResponse, type NextRequest } from 'next/server';
import { readWebConfig } from './lib/config';
import { EditionResolver } from './lib/edition-resolver';
import {
  EDITION_HEADER,
  allowedByLock,
  classifyRequest,
  isValidHostname,
  normaliseHost,
} from './lib/edition-routing';

const webConfig = readWebConfig();
const resolver = new EditionResolver(webConfig.apiBaseUrl);

const notFound = () => new NextResponse('Not found', { status: 404 });

/**
 * Resolves the edition once per request from the Host header and forwards it as `X-Edition`
 * (ADR-0010, ARCHITECTURE §5.1). Next 16 calls this file convention `proxy` (it was `middleware`).
 * Only `Host` is trusted: `X-Forwarded-Host` is client-controlled and could unlock /admin.
 */
export async function proxy(request: NextRequest): Promise<NextResponse> {
  const host = request.headers.get('host') ?? '';
  const kind = classifyRequest(host, request.nextUrl.pathname, webConfig.adminHost);
  if (kind === 'refused') return notFound();
  const headers = new Headers(request.headers);
  headers.delete(EDITION_HEADER); // never trust a browser-supplied edition
  if (kind === 'admin') return NextResponse.next({ request: { headers } });
  const override = webConfig.editionOverride;
  // The Host header is client-controlled: a name that cannot be a domain never reaches the API.
  if (!override && !isValidHostname(normaliseHost(host))) return notFound();
  try {
    const edition = override ? { slug: override, domains: [] } : await resolver.resolve(host);
    if (!allowedByLock(webConfig.editionLock, edition, host, Boolean(override))) return notFound();
    headers.set(EDITION_HEADER, edition.slug);
    return NextResponse.next({ request: { headers } });
  } catch {
    return new NextResponse('Service unavailable', { status: 503 });
  }
}

// Static assets need no edition; skip them so fonts and scripts are never blocked. Admin intake is
// skipped too: a proxied body is buffered and capped at 10 MB, and uploads are far larger. Raising the
// cap would let any host make this process buffer that much. The /api rewrite serves ADMIN_HOST only.
export const config = {
  matcher: ['/((?!_next/static|_next/image|fonts/|favicon.ico|api/v1/admin/intake/).*)'],
};

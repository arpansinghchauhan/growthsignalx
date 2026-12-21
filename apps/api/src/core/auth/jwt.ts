import { createHmac, timingSafeEqual } from 'node:crypto';

const HEADER = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');

export interface JwtPayload {
  sub: string;
  role: string;
  sid: string;
  /** Present and true while the user must change the password. */
  mcp?: boolean;
  iat: number;
  exp: number;
}

function signature(data: string, secret: string): Buffer {
  return createHmac('sha256', secret).update(data).digest();
}

export function signJwt(payload: JwtPayload, secret: string): string {
  const data = `${HEADER}.${Buffer.from(JSON.stringify(payload)).toString('base64url')}`;
  return `${data}.${signature(data, secret).toString('base64url')}`;
}

/** The payload of a well-formed, correctly signed, unexpired HS256 token; otherwise null. */
export function verifyJwt(token: string, secret: string, nowSeconds: number): JwtPayload | null {
  const parts = token.split('.');
  if (parts.length !== 3 || parts[0] !== HEADER) return null; // fixes alg: no "none", no RS/HS swap
  const [header, body, given] = parts;
  const expected = signature(`${header}.${body}`, secret);
  const actual = Buffer.from(given, 'base64url');
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return null;
  let payload: unknown;
  try {
    payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  const claims = payload as Partial<JwtPayload> | null;
  if (
    !claims ||
    typeof claims.sub !== 'string' ||
    typeof claims.role !== 'string' ||
    typeof claims.sid !== 'string' ||
    typeof claims.exp !== 'number' ||
    typeof claims.iat !== 'number' ||
    claims.exp <= nowSeconds
  ) {
    return null;
  }
  return claims as JwtPayload;
}

import type { Request, Response } from 'express';

export const REFRESH_COOKIE = 'gsx_refresh';
/** Sent only to the auth routes, never with other API calls. */
const COOKIE_PATH = '/api/v1/auth';

export function readRefreshCookie(request: Request): string | undefined {
  for (const part of (request.headers.cookie ?? '').split(';')) {
    const [name, ...value] = part.trim().split('=');
    if (name === REFRESH_COOKIE) return value.join('=') || undefined;
  }
  return undefined;
}

export function setRefreshCookie(
  response: Response,
  token: string,
  expires: Date,
  secure: boolean,
): void {
  response.cookie(REFRESH_COOKIE, token, {
    httpOnly: true,
    secure,
    sameSite: 'strict',
    path: COOKIE_PATH,
    expires,
  });
}

export function clearRefreshCookie(response: Response, secure: boolean): void {
  response.clearCookie(REFRESH_COOKIE, {
    httpOnly: true,
    secure,
    sameSite: 'strict',
    path: COOKIE_PATH,
  });
}

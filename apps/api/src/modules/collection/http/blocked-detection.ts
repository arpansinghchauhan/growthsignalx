const LOGIN_PATH = /(^|\/)(log-?in|sign-?in|user\/login|account\/login|admin\/login)(\/|\.|$)/i;
const PASSWORD_FIELD = /<input\b[^>]*\btype\s*=\s*["']?password/i;
const CAPTCHA_MARKUP =
  /<(?:img|input|iframe|div|canvas|form)\b[^>]*(?:captcha|turnstile)|g-recaptcha|h-captcha|cf-turnstile/i;

/**
 * Why a response looks like a captcha or login page, or null when it does not (ADR-0004). The
 * collector never solves or bypasses either: the caller stops the run.
 */
export function detectBlocked(page: {
  url: string;
  contentType: string;
  html: string;
}): string | null {
  if (!/html/i.test(page.contentType)) return null;
  let path = '';
  try {
    path = new URL(page.url).pathname;
  } catch {
    // A URL that does not parse has no path to check.
  }
  if (LOGIN_PATH.test(path)) return 'redirected to a login page';
  if (PASSWORD_FIELD.test(page.html)) return 'page asks for a password';
  if (CAPTCHA_MARKUP.test(page.html)) return 'page shows a captcha';
  return null;
}

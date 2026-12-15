import { detectBlocked } from '../blocked-detection';

const page = (html: string, url = 'https://site.gov.in/list', contentType = 'text/html') =>
  detectBlocked({ url, contentType, html });

describe('detectBlocked', () => {
  it('accepts an ordinary listing page', () => {
    expect(page('<html><a href="/login-help.pdf">notice</a><table></table></html>')).toBeNull();
  });

  it('spots a password field', () => {
    expect(page('<form><input type="password" name="p"></form>')).toMatch(/password/);
    expect(page("<input class='x' TYPE=password>")).toMatch(/password/);
  });

  it('spots captcha images, inputs and widgets', () => {
    expect(page('<img src="/captcha.php">')).toMatch(/captcha/);
    expect(page('<input id="txtCaptcha">')).toMatch(/captcha/);
    expect(page('<div class="g-recaptcha" data-sitekey="k"></div>')).toMatch(/captcha/);
  });

  it('spots a login address', () => {
    expect(page('<p>hi</p>', 'https://site.gov.in/Account/Login?next=/x')).toMatch(/login/);
    expect(page('<p>hi</p>', 'https://site.gov.in/user/login')).toMatch(/login/);
  });

  it('does not mistake a path that only contains the word, or a non-HTML file, for a login', () => {
    expect(page('<p>hi</p>', 'https://site.gov.in/blogin/notice')).toBeNull();
    expect(
      page('<input type="password">', 'https://site.gov.in/a.pdf', 'application/pdf'),
    ).toBeNull();
  });
});

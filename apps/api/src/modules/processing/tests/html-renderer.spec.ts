import { extractMainText, withBase } from '../render/html-renderer';

describe('extractMainText', () => {
  it('keeps the notice text and drops scripts, menus and footers', () => {
    const text = extractMainText(`<html><body>
      <nav><a>होम</a></nav><script>var x=1</script>
      <main><h1>निविदा सूचना</h1><p>अंतिम  तिथि
      05 जनवरी 2027</p><ul><li>फॉर्म</li></ul></main>
      <footer>कॉपीराइट</footer></body></html>`);
    expect(text).toBe('निविदा सूचना\nअंतिम तिथि 05 जनवरी 2027\nफॉर्म');
  });

  it('reads the body when the page has no main element, without repeating nested blocks', () => {
    const text = extractMainText('<body><div><div><p>एक</p></div><p>दो</p></div></body>');
    expect(text).toBe('एक\nदो');
  });

  it('falls back to the plain body text when there are no block elements', () => {
    expect(extractMainText('<body>  सिर्फ़   पाठ </body>')).toBe('सिर्फ़ पाठ');
  });

  it('returns an empty string for an empty page', () => {
    expect(extractMainText('<html><body></body></html>')).toBe('');
  });
});

describe('extractMainText on ASP.NET and chrome', () => {
  it('keeps the text of a page wrapped in one body-wide form', () => {
    const text = extractMainText(
      '<body><form id="aspnetForm"><div><p>निविदा</p><input type="hidden" value="x"></div>' +
        '<table><tr><td>दिनांक</td></tr></table><button>खोजें</button></form></body>',
    );
    expect(text).toBe('निविदा\nदिनांक');
  });

  it('keeps header and footer text inside main or article, drops them outside', () => {
    const text = extractMainText(
      '<body><header>साइट</header><main><article><header><h1>शीर्षक</h1></header><p>पाठ</p>' +
        '<footer><p>स्रोत: नगर निगम</p></footer></article></main><footer>कॉपीराइट</footer></body>',
    );
    expect(text).toBe('शीर्षक\nपाठ\nस्रोत: नगर निगम');
  });

  it('drops header and footer when the page has no main element', () => {
    expect(
      extractMainText('<body><header>साइट</header><p>पाठ</p><footer>पाद</footer></body>'),
    ).toBe('पाठ');
  });
});

describe('withBase', () => {
  it('puts the base first inside head, so a doctype stays first and no quirks mode starts', () => {
    const out = withBase(
      '<!DOCTYPE html><html><head><title>t</title></head><body>x</body></html>',
      'https://a.gov.in/p?q="1"',
    );
    expect(out.startsWith('<!DOCTYPE html>')).toBe(true);
    expect(out).toMatch(/<head><base href="https:\/\/a\.gov\.in\/p\?q=&quot;1&quot;"><title>/);
  });

  it('drops every <link>, so a resource hint can never start a request (GSX-89)', () => {
    const out = withBase(
      '<html><head><link rel="prefetch" href="/a"><link rel="stylesheet" href="/s.css">' +
        '<link rel="preconnect" href="https://x.gov.in"><title>t</title></head><body>x</body></html>',
      'https://a.gov.in/',
    );
    expect(out).not.toMatch(/<link/i);
    expect(out).toContain('<title>t</title>');
    expect(out).toContain('<body>x</body>');
  });

  it('creates a head when the page has none', () => {
    expect(withBase('<p>x</p>', 'https://a.gov.in/')).toMatch(
      /<head><base href="https:\/\/a\.gov\.in\/"><\/head>/,
    );
  });
});

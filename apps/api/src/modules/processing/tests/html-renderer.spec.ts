import { extractMainText } from '../render/html-renderer';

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

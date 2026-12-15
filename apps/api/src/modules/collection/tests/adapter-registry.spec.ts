import { type Adapter, fetchItemAsFile } from '../adapters/adapter';
import { AdapterRegistry } from '../adapters/adapter-registry';

const adapter = (key: string): Adapter => ({
  key,
  listItems: async () => [],
  fetchItem: async () => ({ body: Buffer.alloc(0), mimeType: 'text/html' }),
});

describe('AdapterRegistry', () => {
  it('finds an adapter by source key and returns nothing for an unknown key', () => {
    const registry = new AdapterRegistry([adapter('rbi_press'), adapter('pib_rss')]);
    expect(registry.get('rbi_press')?.key).toBe('rbi_press');
    expect(registry.get('nope')).toBeUndefined();
  });

  it('refuses two adapters for one key at boot', () => {
    expect(() => new AdapterRegistry([adapter('a'), adapter('a')])).toThrow(
      /Two adapters for source a/,
    );
  });
});

describe('fetchItemAsFile', () => {
  it('returns the file as it came, with the media type but not its parameters', async () => {
    const http = {
      get: async () => ({
        url: 'https://x.gov.in/a.pdf',
        status: 200,
        contentType: 'application/pdf; charset=binary',
        body: Buffer.from('%PDF'),
      }),
    };
    const result = await fetchItemAsFile(
      {
        source: { key: 'k', url: null, extraUrls: [], cityId: null },
        http,
        isKnown: async () => false,
      },
      { title: 't', url: 'https://x.gov.in/a.pdf' },
    );
    expect(result).toEqual({ body: Buffer.from('%PDF'), mimeType: 'application/pdf' });
  });
});

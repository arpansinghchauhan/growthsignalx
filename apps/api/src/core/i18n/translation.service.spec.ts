import { Logger } from '@nestjs/common';
import en from './en.json';
import hi from './hi.json';
import { Catalogue, TranslationService } from './translation.service';

const catalogues: Record<'hi' | 'en', Catalogue> = {
  hi: { greeting: { hello: 'नमस्ते {name}', onlyHindi: 'केवल हिंदी' }, list: ['a'] },
  en: { greeting: { hello: 'Hello {name}' } },
};

function keys(catalogue: object, prefix = ''): string[] {
  return Object.entries(catalogue).flatMap(([key, value]) =>
    typeof value === 'string' || Array.isArray(value)
      ? [`${prefix}${key}`]
      : keys(value as object, `${prefix}${key}.`),
  );
}

describe('TranslationService', () => {
  let warn: jest.SpyInstance;
  const dev = new TranslationService({ warnOnMissing: true }, catalogues);

  beforeEach(() => (warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => {})));
  afterEach(() => warn.mockRestore());

  it('translates into Hindi by default', () => {
    expect(dev.t('greeting.hello', { params: { name: 'आप' } })).toBe('नमस्ते आप');
  });

  it('translates into English when asked', () => {
    expect(dev.t('greeting.hello', { lang: 'en', params: { name: 'you' } })).toBe('Hello you');
  });

  it('leaves a placeholder without a value as it is', () => {
    expect(dev.t('greeting.hello')).toBe('नमस्ते {name}');
  });

  it('falls back to Hindi and warns when English lacks a key', () => {
    expect(dev.t('greeting.onlyHindi', { lang: 'en' })).toBe('केवल हिंदी');
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('en: greeting.onlyHindi'));
  });

  it.each(['greeting.nothing', 'greeting', 'list', 'greeting.hello.deeper', 'toString'])(
    'returns the key itself and warns for %s, which is not a text',
    (key) => {
      expect(dev.t(key)).toBe(key);
      expect(warn).toHaveBeenCalledWith(expect.stringContaining(`hi: ${key}`));
    },
  );

  it('does not warn outside dev', () => {
    const production = new TranslationService({ warnOnMissing: false }, catalogues);
    expect(production.t('greeting.onlyHindi', { lang: 'en' })).toBe('केवल हिंदी');
    expect(warn).not.toHaveBeenCalled();
  });

  it('ships catalogues where every English key also exists in Hindi', () => {
    expect(keys(hi)).toEqual(expect.arrayContaining(keys(en)));
    const shipped = new TranslationService({ warnOnMissing: true });
    expect(shipped.t('countdown.daysLeft', { params: { days: 6 } })).toBe('6 दिन बाकी');
    expect(shipped.t('countdown.daysLeft', { lang: 'en', params: { days: 6 } })).toBe(
      '6 days left',
    );
    expect(shipped.t('countdown.oneDayLeft', { lang: 'en' })).toBe('1 day left');
    expect(shipped.t('countdown.oneDayLeft')).toBe('1 दिन बाकी');
  });
});

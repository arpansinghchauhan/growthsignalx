import { Logger } from '@nestjs/common';
import en from './en.json';
import hi from './hi.json';

export type Language = 'hi' | 'en';
export type Catalogue = Record<string, unknown>;

export interface TranslateOptions {
  lang?: Language;
  /** Values for `{name}` placeholders. */
  params?: Record<string, string | number>;
}

/** Texts by dotted key from the `hi` and `en` catalogues. Hindi is the default and the fallback. */
export class TranslationService {
  private readonly logger = new Logger(TranslationService.name);

  constructor(
    private readonly options: { warnOnMissing: boolean },
    private readonly catalogues: Record<Language, Catalogue> = { hi, en },
  ) {}

  /** Returns the key itself when no catalogue has it. */
  t(key: string, { lang = 'hi', params = {} }: TranslateOptions = {}): string {
    const text = this.find(lang, key) ?? (lang === 'hi' ? undefined : this.find('hi', key));
    if (text === undefined) return key;
    return text.replace(/\{(\w+)\}/g, (placeholder, name: string) =>
      Object.hasOwn(params, name) ? String(params[name]) : placeholder,
    );
  }

  private find(lang: Language, key: string): string | undefined {
    let node: unknown = this.catalogues[lang];
    for (const part of key.split('.')) {
      node =
        typeof node === 'object' && node !== null && Object.hasOwn(node, part)
          ? (node as Catalogue)[part]
          : undefined;
    }
    if (typeof node === 'string') return node;
    if (this.options.warnOnMissing) this.logger.warn(`Missing translation ${lang}: ${key}`);
    return undefined;
  }
}

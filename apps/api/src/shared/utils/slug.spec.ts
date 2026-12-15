import { toNfc } from './hindi';
import { slugify } from './slug';

describe('toNfc', () => {
  it('composes decomposed text', () => {
    expect(toNfc('é')).toBe('é');
  });
});

describe('slugify', () => {
  it.each([
    ['प्रधानमंत्री आवास योजना', 'pradhanmantri-avas-yojana'],
    ['कानपुर नगर निगम भर्ती 2027', 'kanpur-nagar-nigam-bharti-2027'],
    ['उत्तर प्रदेश छात्रवृत्ति: आवेदन की अंतिम तिथि', 'uttar-pradesh-chhatravritti-avedan-ki-antim-tithi'],
    ['श्रमिक पंजीकरण में ₹5,000 की सहायता', 'shramik-panjikaran-mein-5000-ki-sahayta'],
    ['सड़क और ज्ञान केंद्र (फ़ेज़-२)', 'sadak-aur-gyan-kendra-fez-2'],
  ])('turns %s into %s', (title, slug) => {
    expect(slugify(title)).toBe(slug);
  });

  it.each([
    ['सरकारी', 'sarkari'],
    ['समझना', 'samajhna'],
    ['जनवरी', 'janvari'],
    ['धर्म मित्र राज्य', 'dharm-mitra-rajya'],
    ['संपत्ति कर', 'sampatti-kar'],
    ['न', 'na'],
    ['दुःख', 'duhkh'],
    ['गाँव', 'ganv'],
    ['ऑनलाइन', 'onlain'],
  ])('writes %s the way it is said: %s', (word, slug) => {
    expect(slugify(word)).toBe(slug);
  });

  it('gives the same slug for both spellings of a dotted letter, with or without joiners', () => {
    expect(slugify('सड़क')).toBe('sadak');
    expect(slugify('सड़‍क')).toBe('sadak');
  });

  it('keeps English words and digits, without accents', () => {
    expect(slugify('KDA Résumé — PM-KISAN 2.0')).toBe('kda-resume-pm-kisan-2-0');
  });

  it('cuts a long title between words', () => {
    expect(slugify('कानपुर नगर निगम', 15)).toBe('kanpur-nagar');
    expect(slugify('कानपुर नगर निगम', 12)).toBe('kanpur-nagar');
    expect(slugify('abcdefghij', 4)).toBe('abcd');
  });

  it('returns an empty string when nothing can be transliterated', () => {
    expect(slugify('— ₹ ।')).toBe('');
  });
});

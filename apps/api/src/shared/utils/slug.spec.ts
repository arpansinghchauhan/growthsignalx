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
  ])('writes %s the way it is said: %s', (word, slug) => {
    expect(slugify(word)).toBe(slug);
  });

  it.each([
    // Place names and compounds, where the spelling rules alone fail.
    ['लखनऊ', 'lucknow'],
    ['वाराणसी', 'varanasi'],
    ['रायबरेली', 'raebareli'],
    ['विधानसभा लोकसभा ग्रामसभा', 'vidhansabha-loksabha-gramsabha'],
    ['अम्बेडकर आंबेडकर', 'ambedkar-ambedkar'],
    ['अनवरगंज', 'anwarganj'],
    ['जनपद जनगणना जलकर जलभराव', 'janpad-janganana-jalkar-jalbharav'],
    ['अल्पसंख्यक', 'alpsankhyak'],
    ['महायोजना', 'mahayojana'],
    ['योजनाओं योजनाएँ', 'yojanaon-yojanayen'],
    ['गाँव गांव', 'gaon-gaon'],
    ['सिंह सिंहपुर संहिता', 'singh-singhpur-sanhita'],
    // Frequent endings.
    ['महिलाओं के लिए चाहिए', 'mahilaon-ke-liye-chahiye'],
    ['राष्ट्रीय भारतीय केंद्रीय आवासीय', 'rashtriya-bhartiya-kendriya-avasiya'],
    // English words written in Hindi.
    ['राशन कार्ड ऑनलाइन आवेदन', 'ration-card-online-avedan'],
    ['राशनकार्ड कार्डधारक', 'rationcard-carddharak'],
    ['लैपटॉप टैबलेट कैंप हेल्पलाइन', 'laptop-tablet-camp-helpline'],
    ['स्मार्ट सिटी पेंशन ऑफ़िस ई-केवाईसी क्रेडिट', 'smart-city-pension-office-e-kyc-credit'],
    // फ is often written without its dot.
    ['सफाई सफ़ाई', 'safai-safai'],
    ['फार्म फ्लाईओवर फर्रुखाबाद फतेहपुर', 'farm-flyover-farrukhabad-fatehpur'],
    ['फल फूल फिर फरवरी', 'phal-phul-phir-farvari'],
    // Numbers.
    ['वार्ड 12,13 में 1,20,000', 'ward-12-13-mein-120000'],
    ['10वीं 12वीं पास', '10vi-12vi-pas'],
  ])('spells %s as %s', (title, slug) => {
    expect(slugify(title)).toBe(slug);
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

  it.each([
    ['होमगार्ड', 'home-guard'],
    ['एडमिट कार्ड', 'admit-card'],
    ['रिजल्ट', 'result'],
    ['फ्री मशीन', 'free-machine'],
    ['इंटरव्यू', 'interview'],
    ['सर्किल रेट', 'circle-rate'],
    ['स्मार्टफोन', 'smartphone'],
    ['वार्डन', 'warden'],
    ['अप्रेंटिस', 'apprentice'],
    ['काउंसलिंग', 'counselling'],
    ['रजिस्ट्री', 'registry'],
    ['फोन', 'phone'],
    ['फाइल', 'file'],
    ['फंड', 'fund'],
    ['टूलकिट', 'toolkit'],
    ['पंप', 'pump'],
    ['ड्रोन', 'drone'],
    ['रिकॉर्ड', 'record'],
    ['अवार्ड', 'award'],
    ['सब्सिडी', 'subsidy'],
    ['फूलबाग', 'phool-bagh'],
    ['श्यामनगर', 'shyamnagar'],
    ['गोविंदनगर', 'govindnagar'],
    ['महानगर', 'mahanagar'],
    ['योजनायें', 'yojanayen'],
    ['योजनाये', 'yojanayen'],
    ['योजनाएं', 'yojanayen'],
  ])('spells %s as %s', (word, slug) => {
    expect(slugify(word)).toBe(slug);
  });

  it.each([0, -1, 1.5, Number.NaN])('rejects maxLength %s', (maxLength) => {
    expect(() => slugify('कानपुर', maxLength)).toThrow(RangeError);
  });

  it('returns an empty string when nothing can be transliterated', () => {
    expect(slugify('— ₹ ।')).toBe('');
  });
});

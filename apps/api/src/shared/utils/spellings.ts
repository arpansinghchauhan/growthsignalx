/**
 * Words whose usual Latin spelling the rules in `slug.ts` do not produce. Keys are written without
 * a nukta and with anusvara (ं) rather than chandrabindu (ँ), so one key covers both spellings.
 * Add a word here, with a test, when a slug reads wrong before the record is saved.
 */
export const SPELLINGS: Record<string, string> = {
  // Places and names.
  लखनऊ: 'lucknow',
  वाराणसी: 'varanasi',
  रायबरेली: 'raebareli',
  अम्बेडकर: 'ambedkar',
  आंबेडकर: 'ambedkar',
  सिंह: 'singh',
  सिंहपुर: 'singhpur',

  // Hindi words.
  योजना: 'yojana',
  योजनाओं: 'yojanaon',
  योजनाएं: 'yojanayen',
  गांव: 'gaon',
  में: 'mein',
  लिए: 'liye',
  चाहिए: 'chahiye',
  नए: 'naye',
  गए: 'gaye',
  दिए: 'diye',
  किए: 'kiye',
  जनवरी: 'janvari',
  फरवरी: 'farvari',
  फल: 'phal',
  फूल: 'phul',
  फिर: 'phir',
  जनपद: 'janpad',
  जनगणना: 'janganana',
  जलकर: 'jalkar',
  जलभराव: 'jalbharav',
  जलनिकासी: 'jalnikasi',
  अल्पसंख्यक: 'alpsankhyak',

  // English words written in Hindi.
  अनवर: 'anwar',
  फ्लाईओवर: 'flyover',
  ई: 'e',
  ऑनलाइन: 'online',
  ऑफलाइन: 'offline',
  ऑफिस: 'office',
  कार्ड: 'card',
  राशन: 'ration',
  पेंशन: 'pension',
  वार्ड: 'ward',
  बोर्ड: 'board',
  रोड: 'road',
  बैंक: 'bank',
  लोन: 'loan',
  फीस: 'fees',
  टैक्स: 'tax',
  गैस: 'gas',
  प्लॉट: 'plot',
  स्कूल: 'school',
  कॉलेज: 'college',
  यूनिवर्सिटी: 'university',
  स्कॉलरशिप: 'scholarship',
  ट्रेनिंग: 'training',
  रजिस्ट्रेशन: 'registration',
  सर्टिफिकेट: 'certificate',
  लाइसेंस: 'license',
  टेंडर: 'tender',
  लैपटॉप: 'laptop',
  टैबलेट: 'tablet',
  मोबाइल: 'mobile',
  डिजिटल: 'digital',
  स्मार्ट: 'smart',
  सिटी: 'city',
  कैंप: 'camp',
  कैम्प: 'camp',
  हेल्पलाइन: 'helpline',
  क्रेडिट: 'credit',
  केवाईसी: 'kyc',
  स्टेशन: 'station',
  पुलिस: 'police',
  ड्राइविंग: 'driving',
};

/**
 * Second halves of compound words. The word is split before them, because the vowel rules cannot
 * see where one word ends inside another ("लोक" + "सभा", not "lokasbha").
 */
export const COMPOUND_ENDINGS = ['सभा', 'गंज', 'योजना', 'कार्ड', 'धारक'];

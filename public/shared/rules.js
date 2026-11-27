// Формын дүрмүүд — хөтөч болон сервер ХОЁУЛАА энэ нэг файлыг ашиглана.
// Ингэснээр дэлгэц дээрх шалгалт, сервер дээрх шалгалт хоёр хэзээ ч зөрөхгүй.

export const LIMITS = {
  nameMin: 1,
  nameMax: 100,
  emailMax: 254,
  messageMin: 10,
  messageMax: 2000,
  filesMax: 3,
  fileMaxBytes: 5 * 1024 * 1024,
};

export const TOPICS = {
  question: 'Асуулт',
  suggestion: 'Санал',
  complaint: 'Гомдол',
};

// digits: улсын кодын дараах дугаарын урт [хамгийн бага, хамгийн их]
export const COUNTRIES = {
  MN: { name: 'Монгол', dial: '976', digits: [8, 8], example: '9911 2233' },
  CN: { name: 'Хятад', dial: '86', digits: [11, 11], example: '138 0013 8000' },
  RU: { name: 'Орос', dial: '7', digits: [10, 10], example: '912 345 6789' },
  KZ: { name: 'Казахстан', dial: '7', digits: [10, 10], example: '701 234 5678' },
  KR: { name: 'Өмнөд Солонгос', dial: '82', digits: [9, 10], example: '10 1234 5678' },
  JP: { name: 'Япон', dial: '81', digits: [10, 10], example: '90 1234 5678' },
  US: { name: 'АНУ / Канад', dial: '1', digits: [10, 10], example: '202 555 0123' },
  GB: { name: 'Их Британи', dial: '44', digits: [10, 10], example: '7400 123456' },
  DE: { name: 'Герман', dial: '49', digits: [10, 11], example: '1512 3456789' },
  AU: { name: 'Австрали', dial: '61', digits: [9, 9], example: '412 345 678' },
  TR: { name: 'Турк', dial: '90', digits: [10, 10], example: '501 234 5678' },
};

export const FILE_TYPES = {
  'image/jpeg': { ext: 'jpg', exts: ['jpg', 'jpeg'] },
  'image/png': { ext: 'png', exts: ['png'] },
  'image/webp': { ext: 'webp', exts: ['webp'] },
  'application/pdf': { ext: 'pdf', exts: ['pdf'] },
};

const NAME_RE = /^[\p{L}\p{M}][\p{L}\p{M}\s'.\-]*$/u;
const EMAIL_RE =
  /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*\.[A-Za-z]{2,24}$/;
// Кирил үсэг, тоо, цэг таслал, энгийн тэмдэг, хоосон зай. Латин болон бусад бичгийн үсэг, эможи орохгүй.
const MESSAGE_RE = /^[\p{Script=Cyrillic}\p{N}\p{P}\p{Sm}\p{Sc}\s№]+$/u;
const HAS_CYRILLIC_WORD_RE = /\p{Script=Cyrillic}{2,}/u;

/** Тэмдэгтийн уртыг хэрэглэгчийн нүдээр (code point-оор) тоолно. */
export function charLength(s) {
  return Array.from(s).length;
}

/** Үл үзэгдэх удирдлагын тэмдэгтийг арилгаж, NFC хэлбэрт оруулна. */
export function cleanText(value, { multiline = false } = {}) {
  let s = String(value ?? '').normalize('NFC').replace(/\r\n?/g, '\n');
  // Cc = удирдлагын тэмдэгт, Cf = үл үзэгдэх формат тэмдэгт (zero-width, bidi), Zl/Zp = мөр таслагч
  s = multiline
    ? s.replace(/[^\P{Cc}\n\t]|[\p{Cf}\p{Zl}\p{Zp}]/gu, '')
    : s.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ').replace(/\s+/g, ' ');
  return s.trim();
}

/** Мессеж доторх зөвшөөрөгдөөгүй тэмдэгтүүдийг давхардалгүй буцаана (алдааны тайлбарт). */
export function findForbiddenChars(message) {
  const bad = new Set();
  for (const ch of String(message)) {
    if (!MESSAGE_RE.test(ch)) bad.add(ch);
    if (bad.size >= 8) break;
  }
  return [...bad];
}

/* ---------- Латин галиг → кирил ----------
 * Монгол хүний латинаар бичдэг хэв маягийг (sain baina uu, uilchilgee, irehgui …) ойролцоогоор хөрвүүлнэ.
 * Бүрэн зөв байх боломжгүй: латин "u" нь у/ү, "o" нь о/ө хоёуланг тэмдэглэдэг. Тиймээс хэрэглэгч өөрөө хянана.
 */
const LATIN_WORD_RE = /[A-Za-zÖöÜü]+/g;
const LATIN_VOWELS = 'aeiouöü';
const DIGRAPHS = [
  ['shch', 'щ'], ['kh', 'х'], ['sh', 'ш'], ['ch', 'ч'], ['ts', 'ц'], ['zh', 'ж'],
  ['ya', 'я'], ['yo', 'ё'], ['yu', 'ю'], ['ye', 'е'],
  ['ai', 'ай'], ['ei', 'эй'], ['oi', 'ой'], ['ui', 'уй'], ['öi', 'өй'], ['üi', 'үй'], ['ii', 'ий'],
];
const SINGLES = {
  a: 'а', b: 'б', v: 'в', w: 'в', g: 'г', d: 'д', e: 'э', z: 'з', i: 'и', j: 'ж', k: 'к', q: 'к', l: 'л',
  m: 'м', n: 'н', o: 'о', ö: 'ө', p: 'п', r: 'р', s: 'с', t: 'т', u: 'у', ü: 'ү', f: 'ф', h: 'х', x: 'х', c: 'ц',
};
// Дүрмээр гаргах боломжгүй, маш түгээмэл үгс.
const WHOLE_WORDS = { ni: 'нь', ugui: 'үгүй' };
// Эдгээр гийгүүлэгчийн дараа үгийн төгсгөлд "ь" биш "и" бичдэг (анги, архи, чи).
const NO_SOFT_SIGN_AFTER = 'gkjhqx';

const isUpperCase = (s) => s !== s.toLowerCase() && s === s.toUpperCase();

function matchCase(latin, cyr) {
  if (latin.length > 1 && isUpperCase(latin)) return cyr.toUpperCase();
  if (isUpperCase(latin[0])) return cyr[0].toUpperCase() + cyr.slice(1);
  return cyr;
}

function convertLatinWord(word) {
  const lower = word.toLowerCase();
  if (Object.hasOwn(WHOLE_WORDS, lower)) return matchCase(word, WHOLE_WORDS[lower]);

  // Эгшиг зохицол: "e"-тэй, "a"-гүй үг нь эм үг байх магадлал өндөр → u = ү, o = ө (huselt → хүсэлт).
  // f, p, k орсон үг ихэвчлэн гадаад үг тул хөндөхгүй.
  const front = lower.includes('e') && !lower.includes('a') && !/[fp]|k(?!h)/.test(lower);
  const allCaps = word.length > 1 && isUpperCase(word);

  let out = '';
  for (let i = 0; i < lower.length; ) {
    const rest = lower.slice(i);
    const prev = lower[i - 1];
    const afterVowel = prev !== undefined && LATIN_VOWELS.includes(prev);
    const pair = DIGRAPHS.find(([lat]) => rest.startsWith(lat));
    let latin;
    let cyr;
    if (rest === 'gui' && i > 0) {
      [latin, cyr] = ['gui', 'гүй']; // үгүйсгэх нөхцөл: bolohgui → болохгүй
    } else if (pair) {
      [latin, cyr] = pair;
    } else {
      latin = lower[i];
      if (latin === 'y') {
        cyr = i === 0 || afterVowel ? 'й' : 'ы'; // bayna → байна, ulsyn → улсын
      } else if (
        latin === 'i' && i > 0 && i === lower.length - 1 && !afterVowel &&
        !NO_SOFT_SIGN_AFTER.includes(prev) && /[aeiouöü]/.test(lower.slice(0, i))
      ) {
        cyr = 'ь'; // surguuli → сургууль, mori → морь (харин bi → би, angi → анги)
      } else {
        cyr = SINGLES[latin];
      }
    }
    if (front) cyr = cyr.replaceAll('у', 'ү').replaceAll('о', 'ө');
    out += allCaps ? cyr.toUpperCase() : matchCase(word.slice(i, i + latin.length), cyr);
    i += latin.length;
  }
  return out;
}

/** Текст доторх латин үгсийг кирил рүү хөрвүүлнэ; бусад тэмдэгтийг хөндөхгүй. */
export function latinToCyrillic(text) {
  return String(text).replace(LATIN_WORD_RE, convertLatinWord);
}

/**
 * Бүх талбарыг шалгаж цэвэрлэнэ.
 * @returns {{ values: object, errors: Record<string,string> }}
 */
export function validateFields(raw = {}) {
  const errors = {};
  const values = {};

  // name
  const name = cleanText(raw.name);
  const nameLen = charLength(name);
  if (nameLen < LIMITS.nameMin) errors.name = 'Нэрээ оруулна уу.';
  else if (nameLen > LIMITS.nameMax) errors.name = `Нэр ${LIMITS.nameMax} тэмдэгтээс хэтрэхгүй байх ёстой.`;
  else if (!NAME_RE.test(name)) errors.name = 'Нэрэнд зөвхөн үсэг, зай, цэг, зураас байж болно.';
  values.name = name;

  // email
  const email = cleanText(raw.email).toLowerCase();
  if (!email) errors.email = 'И-мэйл хаягаа оруулна уу.';
  else if (email.length > LIMITS.emailMax || email.split('@')[0].length > 64 || !EMAIL_RE.test(email) || email.includes('..'))
    errors.email = 'И-мэйл хаяг буруу байна. Жишээ: bat@example.mn';
  values.email = email;

  // phone (заавал биш)
  const digits = String(raw.number ?? '').replace(/[\s\-().]/g, '');
  const countryKey = String(raw.country ?? 'MN').toUpperCase();
  const country = Object.hasOwn(COUNTRIES, countryKey) ? COUNTRIES[countryKey] : null;
  values.phoneCountry = null;
  values.phoneE164 = null;
  if (digits) {
    if (!country) errors.number = 'Улсын кодоо жагсаалтаас сонгоно уу.';
    else if (!/^\d+$/.test(digits)) errors.number = 'Утасны дугаарт зөвхөн тоо бичнэ үү.';
    else {
      const national = digits.replace(/^0+/, '');
      const [min, max] = country.digits;
      if (national.length < min || national.length > max) {
        errors.number =
          min === max
            ? `${country.name}-ын дугаар ${min} оронтой байна. Жишээ: ${country.example}`
            : `${country.name}-ын дугаар ${min}–${max} оронтой байна. Жишээ: ${country.example}`;
      } else {
        values.phoneCountry = countryKey;
        values.phoneE164 = `+${country.dial}${national}`;
      }
    }
  }

  // topic
  const topic = String(raw.topic ?? '');
  if (!Object.hasOwn(TOPICS, topic)) errors.topic = 'Сэдвээ сонгоно уу.';
  values.topic = topic;

  // message
  const message = cleanText(raw.message, { multiline: true });
  const msgLen = charLength(message);
  if (msgLen < LIMITS.messageMin) errors.message = `Дор хаяж ${LIMITS.messageMin} тэмдэгт бичнэ үү (одоо ${msgLen}).`;
  else if (msgLen > LIMITS.messageMax) errors.message = `${LIMITS.messageMax} тэмдэгтээс хэтэрлээ (одоо ${msgLen}).`;
  else if (!MESSAGE_RE.test(message)) {
    const bad = findForbiddenChars(message).map((c) => `«${c}»`).join(' ');
    errors.message = `Зөвхөн кирил үсгээр бичнэ үү. Зөвшөөрөгдөөгүй тэмдэгт: ${bad}`;
  } else if (!HAS_CYRILLIC_WORD_RE.test(message)) errors.message = 'Мессеждээ үгээр тайлбар бичнэ үү.';
  values.message = message;

  // consent
  const consent = raw.consent === true || ['on', 'true', '1', 'yes'].includes(String(raw.consent ?? '').toLowerCase());
  if (!consent) errors.consent = 'Үргэлжлүүлэхийн тулд нууцлалын бодлогыг зөвшөөрнө үү.';
  values.consent = consent;

  return { values, errors };
}

/** Файлын эхний байтуудаас бодит төрлийг тодорхойлно (өргөтгөлд итгэхгүй). */
export function sniffMime(bytes) {
  const b = bytes;
  if (!b || b.length < 12) return null;
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a)
    return 'image/png';
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50)
    return 'image/webp';
  if (b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46 && b[4] === 0x2d) return 'application/pdf';
  return null;
}

export function extensionOf(filename) {
  const m = /\.([A-Za-z0-9]{1,8})$/.exec(String(filename ?? ''));
  return m ? m[1].toLowerCase() : '';
}

/** Нэг файлыг шалгана. Алдаагүй бол null буцаана. */
export function checkFile({ name, size, head }) {
  if (size === 0) return 'Хоосон файл байна.';
  if (size > LIMITS.fileMaxBytes) return `5 MB-аас том байна (${(size / 1024 / 1024).toFixed(1)} MB).`;
  const mime = sniffMime(head);
  if (!mime) return 'Зөвхөн JPG, PNG, WEBP зураг эсвэл PDF файл хавсаргана. Файлын агуулга эдгээрийн аль нь ч биш байна.';
  const ext = extensionOf(name);
  if (!FILE_TYPES[mime].exts.includes(ext)) return `Файлын өргөтгөл (.${ext || '?'}) нь бодит төрөлтэйгээ (${FILE_TYPES[mime].ext.toUpperCase()}) таарахгүй байна.`;
  return null;
}

export function formatBytes(n) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

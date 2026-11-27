// Ажиллуулах: npm test
// Тест бүр өөрийн түр өгөгдлийн сан, түр хавтастай жинхэнэ HTTP сервер асааж шалгана.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { solvePow } from '../src/security.js';
import { latinToCyrillic, validateFields } from '../public/shared/rules.js';

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 1)]);
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64, 2)]);
const PDF = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(64, 3)]);
const EXE = Buffer.concat([Buffer.from('MZ'), Buffer.alloc(64, 4)]);

const VALID = {
  name: 'Бат-Эрдэнэ',
  email: 'bat@example.mn',
  country: 'MN',
  number: '9911 2233',
  topic: 'suggestion',
  message: 'Сайн байна уу? Үйлчилгээний цагийг 20:00 хүртэл сунгавал зүгээр байна.',
  consent: 'on',
};

async function startServer(overrides = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), 'sanal-'));
  const base = loadConfig({}, { dbPath: ':memory:', uploadDir: dir, powDifficulty: 6, minFillMs: 0, silent: true, adminToken: 'test-admin-token' });
  const config = { ...base, ...overrides, rate: { ...base.rate, apiMax: 1000, submitMax: 1000, emailMax: 1000, ...overrides.rate } };
  const app = createApp(config);
  const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  const url = `http://127.0.0.1:${server.address().port}`;
  return {
    url, dir, config, db: app.locals.db,
    count: () => app.locals.db.raw.prepare('SELECT count(*) AS n FROM feedback').get().n,
    storedFiles: () => readdirSync(dir, { recursive: true }).filter((f) => /\.\w+$/.test(String(f))),
    async close() {
      await new Promise((resolve) => server.close(resolve));
      app.locals.shutdown();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

/** Хөтчийн хийдэг алхмууд: токен авах → PoW бодох. */
async function openForm(s) {
  const res = await fetch(`${s.url}/api/form-token`);
  const { token, difficulty } = await res.json();
  const cookie = res.headers.getSetCookie()[0].split(';')[0];
  return { token, cookie, nonce: solvePow(token, difficulty) };
}

function buildBody(fields, files = []) {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.set(k, v);
  for (const f of files) fd.append('files', new Blob([f.data], { type: f.type || 'application/octet-stream' }), f.name);
  return fd;
}

async function submit(s, form, fields = VALID, files = [], headers = {}) {
  const res = await fetch(`${s.url}/api/feedback`, {
    method: 'POST',
    headers: { 'x-form-token': form.token, 'x-pow-nonce': form.nonce, cookie: form.cookie, ...headers },
    body: buildBody(fields, files),
  });
  return { status: res.status, body: await res.json(), headers: res.headers };
}

describe('Хэвийн илгээлт', () => {
  let s;
  before(async () => { s = await startServer(); });
  after(() => s.close());

  test('зөв өгөгдөл файлтайгаа хадгалагдана', async () => {
    const r = await submit(s, await openForm(s), VALID, [
      { name: 'зураг.png', data: PNG, type: 'image/png' },
      { name: 'баримт.pdf', data: PDF, type: 'application/pdf' },
    ]);
    assert.equal(r.status, 201);
    assert.match(r.body.id, /^SH-\d{6}-[0-9A-F]{6}$/);
    const row = s.db.raw.prepare('SELECT * FROM feedback').get();
    assert.equal(row.email, 'bat@example.mn');
    assert.equal(row.phone_e164, '+97699112233');
    assert.equal(s.storedFiles().length, 2);
    // Дискэн дээрх нэр нь хэрэглэгчийн өгсөн нэр биш, санамсаргүй UUID байна.
    assert.ok(s.storedFiles().every((f) => /[0-9a-f-]{36}\.(png|pdf)$/.test(String(f))));
  });

  test('и-мэйлийг жижиг үсэг болгож, нэрийн илүү зайг цэвэрлэнэ', async () => {
    const r = await submit(s, await openForm(s), { ...VALID, name: '  Сараа   Дорж ', email: 'SARAA@Example.MN', message: 'Энэ бол өөр агуулгатай хоёр дахь санал юм.' });
    assert.equal(r.status, 201);
    const row = s.db.raw.prepare('SELECT name, email FROM feedback WHERE email = ?').get('saraa@example.mn');
    assert.equal(row.name, 'Сараа Дорж');
  });

  test('админ бүтэн текстээр хайж олно, токенгүй бол 401', async () => {
    const denied = await fetch(`${s.url}/api/admin/feedback?q=цагийг`);
    assert.equal(denied.status, 401);
    const ok = await fetch(`${s.url}/api/admin/feedback?q=${encodeURIComponent('ЦАГИЙГ сунга')}&topic=suggestion`, { headers: { authorization: 'Bearer test-admin-token' } });
    const data = await ok.json();
    assert.equal(data.total, 1);
    assert.equal(data.rows[0].files.length, 2);
  });

  test('хавсралтыг вэбээс шууд авах боломжгүй', async () => {
    const stored = String(s.storedFiles()[0]).replaceAll('\\', '/');
    for (const p of [`/storage/uploads/${stored}`, `/uploads/${stored}`, `/${stored}`]) {
      assert.equal((await fetch(s.url + p)).status, 404);
    }
  });
});

describe('Талбарын шалгалт', () => {
  let s;
  before(async () => { s = await startServer(); });
  after(() => s.close());

  const cases = [
    ['нэр хоосон', { name: '   ' }, 'name'],
    ['нэр 101 тэмдэгт', { name: 'а'.repeat(101) }, 'name'],
    ['нэрэнд HTML', { name: '<script>alert(1)</script>' }, 'name'],
    ['и-мэйл буруу', { email: 'bat@example' }, 'email'],
    ['и-мэйл зайтай', { email: 'bat @example.mn' }, 'email'],
    ['утас богино', { number: '9911' }, 'number'],
    ['утас үсэгтэй', { number: '9911abcd' }, 'number'],
    ['улсын код буруу', { country: 'XX' }, 'number'],
    ['сэдэв буруу', { topic: 'spam' }, 'topic'],
    ['мессеж богино', { message: 'Богино' }, 'message'],
    ['мессеж 2001 тэмдэгт', { message: 'а'.repeat(2001) }, 'message'],
    ['мессеж латин үсэгтэй', { message: 'Сайн байна уу hello world' }, 'message'],
    ['мессеж зөвхөн тоо', { message: '1234567890 12345' }, 'message'],
    ['зөвшөөрөл өгөөгүй', { consent: '' }, 'consent'],
  ];
  for (const [label, patch, field] of cases) {
    test(label, async () => {
      const r = await submit(s, await openForm(s), { ...VALID, ...patch });
      assert.equal(r.status, 422);
      assert.ok(r.body.errors[field], `${field} талбарт алдаа гарах ёстой`);
    });
  }

  test('утас заавал биш; 2000 тэмдэгт, нэр 100 тэмдэгт зөвшөөрнө', async () => {
    const r = await submit(s, await openForm(s), { ...VALID, number: '', name: 'Ө'.repeat(100), message: 'ү'.repeat(2000) });
    assert.equal(r.status, 201);
  });

  test('буруу өгөгдөл хадгалагдаагүй', () => assert.equal(s.count(), 1));

  test('дүрмийн функцууд', () => {
    assert.equal(validateFields({ ...VALID, country: 'US', number: '(202) 555-0123' }).values.phoneE164, '+12025550123');
    assert.equal(validateFields({ ...VALID, number: '099112233' }).values.phoneE164, '+97699112233');
  });

  test('латин галигийг кирил рүү хөрвүүлнэ', () => {
    const cases = [
      ['Sain baina uu', 'Сайн байна уу'],
      ['sanal huselt', 'санал хүсэлт'],
      ['uilchilgee ni udaan baina', 'үйлчилгээ нь удаан байна'],
      ['hariu irehgui baina, ugui yu', 'хариу ирэхгүй байна, үгүй ю'],
      ['Mongol ulsyn ih surguuli', 'Монгол улсын их сургууль'],
      ['minii angi, bi chi', 'миний анги, би чи'],
      ['bayarlalaa, yawna', 'баярлалаа, явна'],
      ['Ene yamar uchirtai ve?', 'Энэ ямар учиртай вэ?'],
      ['heregtei oilgomjtoi hetsuu', 'хэрэгтэй ойлгомжтой хэцүү'],
      ['ögööch, Ünen', 'өгөөч, Үнэн'],
      ['SAIN BAINA UU', 'САЙН БАЙНА УУ'],
      ['telefon', 'тэлэфон'],
      ['Сайн baina уу 123', 'Сайн байна уу 123'],
    ];
    for (const [latin, cyrillic] of cases) assert.equal(latinToCyrillic(latin), cyrillic);
    // Хөрвүүлсэн бичвэр нь мессежийн «зөвхөн кирил» дүрмийг давна.
    const converted = latinToCyrillic('Sain baina uu, tsagiin huvaariig urtasgaj ogooch');
    assert.equal(converted, 'Сайн байна уу, цагийн хуваарийг уртасгаж огооч');
    assert.equal(validateFields({ ...VALID, message: converted }).errors.message, undefined);
  });
});

describe('Тохиолдол 1: давхар илгээлт', () => {
  let s;
  before(async () => { s = await startServer(); });
  after(() => s.close());

  test('товчийг хоёр дарах (зэрэг 2 хүсэлт) → нэг бичлэг, ижил дугаар', async () => {
    const form = await openForm(s);
    const file = [{ name: 'a.jpg', data: JPG, type: 'image/jpeg' }];
    const [a, b] = await Promise.all([submit(s, form, VALID, file), submit(s, form, VALID, file)]);
    assert.deepEqual([a.status, b.status].sort(), [200, 201]);
    assert.equal(a.body.id, b.body.id);
    assert.equal(s.count(), 1);
    assert.equal(s.storedFiles().length, 1);
  });

  test('ижил хүсэлтийг дараа нь дахин илгээх (retry) → шинэ бичлэг үүсэхгүй', async () => {
    const form = await openForm(s);
    const fields = { ...VALID, message: 'Сүлжээ тасарсан үед дахин илгээгдэх хүсэлтийн жишээ.' };
    const first = await submit(s, form, fields);
    const again = await submit(s, form, fields);
    assert.equal(first.status, 201);
    assert.equal(again.status, 200);
    assert.equal(again.body.duplicate, true);
    assert.equal(again.body.id, first.body.id);
  });

  test('хуудсаа дахин ачаалаад (шинэ токен) ижил агуулга илгээх → нэг бичлэг', async () => {
    const before = s.count();
    const fields = { ...VALID, message: 'Яг ижил агуулгыг шинэ хуудаснаас дахин илгээж байна.' };
    const first = await submit(s, await openForm(s), fields);
    const second = await submit(s, await openForm(s), { ...fields, message: `  ${fields.message.toUpperCase()}  ` });
    assert.equal(second.body.duplicate, true);
    assert.equal(second.body.id, first.body.id);
    assert.equal(s.count(), before + 1);
  });
});

describe('Тохиолдол 2: хөтөчгүй скрипт API руу шууд илгээх', () => {
  let s;
  before(async () => { s = await startServer({ powDifficulty: 12 }); });
  after(() => s.close());

  test('токенгүй → 403', async () => {
    const res = await fetch(`${s.url}/api/feedback`, { method: 'POST', body: buildBody(VALID) });
    assert.equal(res.status, 403);
    assert.equal((await res.json()).code, 'TOKEN_INVALID');
  });

  test('JSON биетэй → 415', async () => {
    const res = await fetch(`${s.url}/api/feedback`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(VALID) });
    assert.equal(res.status, 415);
  });

  test('хуурамч гарын үсэгтэй токен → 403', async () => {
    const form = await openForm(s);
    const forged = `${form.token.split('.')[0]}.${'A'.repeat(43)}`;
    assert.equal((await submit(s, { ...form, token: forged })).status, 403);
  });

  test('cookie-гүй (токеныг өөр клиентэд зөөсөн) → 403', async () => {
    const form = await openForm(s);
    assert.equal((await submit(s, { ...form, cookie: '' })).status, 403);
    const other = await openForm(s);
    assert.equal((await submit(s, { ...form, cookie: other.cookie })).status, 403);
  });

  test('proof-of-work бодоогүй → 403', async () => {
    const form = await openForm(s);
    const r = await submit(s, { ...form, nonce: 'x' });
    assert.equal(r.status, 403);
    assert.equal(r.body.code, 'POW_INVALID');
  });

  test('өөр сайтаас (Origin) → 403', async () => {
    const r = await submit(s, await openForm(s), VALID, [], { origin: 'https://evil.example' });
    assert.equal(r.status, 403);
    assert.equal(r.body.code, 'BAD_ORIGIN');
  });

  test('хугацаа дууссан токен → 403 TOKEN_EXPIRED', async () => {
    const t = await startServer({ tokenTtlMs: -1 });
    const r = await submit(t, await openForm(t));
    assert.equal(r.body.code, 'TOKEN_EXPIRED');
    await t.close();
  });

  test('юу ч хадгалагдаагүй', () => assert.equal(s.count(), 0));
});

describe('Тохиолдол 3: бүх талбарыг автоматаар бөглөдөг скрипт', () => {
  test('нууц (honeypot) талбарыг бөглөвөл амжилттай мэт хариулна, гэхдээ хадгалахгүй', async () => {
    const s = await startServer();
    const r = await submit(s, await openForm(s), { ...VALID, website: 'https://spam.example' }, [{ name: 'a.png', data: PNG }]);
    assert.equal(r.status, 201);
    assert.equal(s.count(), 0);
    assert.equal(s.storedFiles().length, 0);
    await s.close();
  });

  test('хүнээс хурдан (хуудас нээгээд шууд) илгээвэл татгалзана, хүлээсний дараа зөвшөөрнө', async () => {
    const s = await startServer({ minFillMs: 1200 });
    const form = await openForm(s);
    const fast = await submit(s, form);
    assert.equal(fast.status, 429);
    assert.equal(fast.body.code, 'TOO_FAST');
    assert.equal(s.count(), 0);
    await new Promise((r) => setTimeout(r, 1300));
    assert.equal((await submit(s, form)).status, 201);
    await s.close();
  });
});

describe('Тохиолдол 4: нэг эх сурвалжаас 10 секундэд 20 хүсэлт', () => {
  test('эхний 5 нь хадгалагдаж, үлдсэн 15 нь 429 авна', async () => {
    const s = await startServer({ rate: { submitMax: 5, submitWindowMs: 60_000 } });
    const results = [];
    for (let i = 0; i < 20; i++) {
      const form = await openForm(s);
      results.push(await submit(s, form, { ...VALID, message: `Спам хүсэлтийн дугаар ${i} гэсэн өөр өөр агуулга.` }));
    }
    assert.equal(results.filter((r) => r.status === 201).length, 5);
    const limited = results.filter((r) => r.status === 429);
    assert.equal(limited.length, 15);
    assert.ok(Number(limited[0].headers.get('retry-after')) > 0);
    assert.equal(s.count(), 5);
    await s.close();
  });

  test('токены хаяг руу үерлүүлэхэд ерөнхий хязгаар ажиллана', async () => {
    const s = await startServer({ rate: { apiMax: 30, apiWindowMs: 10_000 } });
    const codes = await Promise.all(Array.from({ length: 40 }, () => fetch(`${s.url}/api/form-token`).then((r) => r.status)));
    assert.equal(codes.filter((c) => c === 200).length, 30);
    assert.equal(codes.filter((c) => c === 429).length, 10);
    await s.close();
  });

  test('нэг и-мэйлээс цагт 5-аас их санал хадгалахгүй (IP солигдсон ч)', async () => {
    const s = await startServer({ rate: { emailMax: 5 } });
    const codes = [];
    for (let i = 0; i < 7; i++) codes.push((await submit(s, await openForm(s), { ...VALID, message: `Нэг хаягаас ирж буй санал дугаар ${i} байна.` })).status);
    assert.deepEqual(codes, [201, 201, 201, 201, 201, 429, 429]);
    await s.close();
  });
});

describe('Тохиолдол 5: буруу файлууд', () => {
  let s;
  before(async () => { s = await startServer(); });
  after(() => s.close());

  test('.exe-г .jpg болгон нэрлэсэн → 422', async () => {
    const r = await submit(s, await openForm(s), VALID, [{ name: 'photo.jpg', data: EXE, type: 'image/jpeg' }]);
    assert.equal(r.status, 422);
    assert.match(r.body.errors.files, /photo\.jpg/);
  });

  test('жинхэнэ PNG-г .pdf гэж нэрлэсэн (өргөтгөл таарахгүй) → 422', async () => {
    const r = await submit(s, await openForm(s), VALID, [{ name: 'doc.pdf', data: PNG, type: 'application/pdf' }]);
    assert.equal(r.status, 422);
  });

  test('давхар өргөтгөл photo.jpg.exe → 422', async () => {
    const r = await submit(s, await openForm(s), VALID, [{ name: 'photo.jpg.exe', data: JPG, type: 'image/jpeg' }]);
    assert.equal(r.status, 422);
  });

  test('8 MB файл → 413', async () => {
    const big = Buffer.concat([JPG, Buffer.alloc(8 * 1024 * 1024)]);
    const r = await submit(s, await openForm(s), VALID, [{ name: 'big.jpg', data: big, type: 'image/jpeg' }]);
    assert.equal(r.status, 413);
    assert.ok(r.body.errors.files);
  });

  test('яг 5 MB файл → зөвшөөрнө', async () => {
    const exact = Buffer.concat([JPG, Buffer.alloc(5 * 1024 * 1024 - JPG.length)]);
    const r = await submit(s, await openForm(s), { ...VALID, message: 'Яг таван мегабайт хэмжээтэй файл хавсаргалаа.' }, [{ name: 'exact.jpg', data: exact, type: 'image/jpeg' }]);
    assert.equal(r.status, 201);
  });

  test('4 файл → 422', async () => {
    const files = [1, 2, 3, 4].map((i) => ({ name: `f${i}.png`, data: PNG, type: 'image/png' }));
    const r = await submit(s, await openForm(s), VALID, files);
    assert.equal(r.status, 422);
    assert.ok(r.body.errors.files);
  });

  test('хоосон файл → 422', async () => {
    const r = await submit(s, await openForm(s), VALID, [{ name: 'empty.png', data: Buffer.alloc(0), type: 'image/png' }]);
    assert.equal(r.status, 422);
  });

  test('замын довтолгоотой нэр ../../evil.png → хавтаснаас гарахгүй', async () => {
    const r = await submit(s, await openForm(s), { ...VALID, message: 'Файлын нэрээр хавтаснаас гарах оролдлого хийж байна.' }, [{ name: '../../evil.png', data: PNG, type: 'image/png' }]);
    assert.equal(r.status, 201);
    assert.ok(s.storedFiles().every((f) => /^\d{4}[\\/]\d{2}[\\/][0-9a-f-]{36}\.\w+$/.test(String(f))));
  });

  test('татгалзсан файлууд дискэнд үлдээгүй', () => assert.equal(s.storedFiles().length, 2));
});

describe('Хөтчийн талын SHA-256 / proof-of-work', () => {
  test('өөрийн SHA-256 нь Node-ийн crypto-той ижил үр дүн өгнө', async () => {
    const { sha256 } = await import('../public/shared/sha256.js');
    const { createHash } = await import('node:crypto');
    for (const text of ['', 'abc', 'Сайн байна уу', 'x'.repeat(55), 'x'.repeat(56), 'x'.repeat(64), 'y'.repeat(1000)]) {
      const mine = Buffer.from(sha256(new TextEncoder().encode(text))).toString('hex');
      assert.equal(mine, createHash('sha256').update(text).digest('hex'), `"${text.slice(0, 10)}" (${text.length})`);
    }
  });

  test('хөтчийн олсон nonce-ийг сервер хүлээн зөвшөөрнө', async () => {
    const { searchNonce } = await import('../public/shared/sha256.js');
    const { verifyPow } = await import('../src/security.js');
    const nonce = searchNonce('token.abc', 10, 0, 1_000_000);
    assert.ok(verifyPow('token.abc', nonce, 10));
    assert.equal(verifyPow('token.abc', String(Number(nonce) + 1), 30), false);
  });
});

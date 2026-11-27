import express from 'express';
import multer from 'multer';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdir, unlink, writeFile } from 'node:fs/promises';
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';

import { openDatabase } from './db.js';
import { createRateLimiter, issueToken, securityHeaders, sha256hex, verifyPow, verifyToken } from './security.js';
import { FILE_TYPES, LIMITS, TOPICS, checkFile, cleanText, sniffMime, validateFields } from '../public/shared/rules.js';

const PUBLIC_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const SESSION_COOKIE = 'fsid';
const MAX_BODY_BYTES = LIMITS.filesMax * LIMITS.fileMaxBytes + 256 * 1024;

function readCookie(req, name) {
  for (const part of (req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return null;
}

function publicId(now) {
  const d = new Date(now);
  const ymd = `${String(d.getUTCFullYear()).slice(2)}${String(d.getUTCMonth() + 1).padStart(2, '0')}${String(d.getUTCDate()).padStart(2, '0')}`;
  return `SH-${ymd}-${randomBytes(3).toString('hex').toUpperCase()}`;
}

function fail(res, status, code, message, extra = {}) {
  return res.status(status).json({ ok: false, code, message, ...extra });
}

export function createApp(config) {
  const db = openDatabase(config.dbPath);
  const uploadRoot = path.resolve(config.uploadDir);
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', config.trustProxy);

  const log = (event, req, extra = {}) => {
    if (config.silent) return;
    console.log(JSON.stringify({ t: new Date().toISOString(), event, ip: sha256hex(config.secret + req.ip).slice(0, 12), ...extra }));
  };

  const ipKey = (req) => req.ip || 'unknown';
  const apiLimiter = createRateLimiter({ windowMs: config.rate.apiWindowMs, max: config.rate.apiMax, keyFn: ipKey });
  const submitLimiter = createRateLimiter({
    windowMs: config.rate.submitWindowMs,
    max: config.rate.submitMax,
    keyFn: ipKey,
    message: 'Богино хугацаанд олон удаа илгээлээ. Түр хүлээгээд дахин оролдоно уу.',
  });

  app.use(securityHeaders);
  app.use('/api', apiLimiter, (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  /* ---------- 1. Формын токен олгох ---------- */
  app.get('/api/form-token', (req, res) => {
    let sid = readCookie(req, SESSION_COOKIE);
    if (!sid || !/^[a-f0-9]{32}$/.test(sid)) {
      sid = randomBytes(16).toString('hex');
      res.cookie(SESSION_COOKIE, sid, { httpOnly: true, sameSite: 'strict', secure: config.isProd, path: '/api', maxAge: 24 * 3600 * 1000 });
    }
    res.json({ ok: true, token: issueToken(config.secret, sid), difficulty: config.powDifficulty, minFillMs: config.minFillMs });
  });

  /* ---------- 2. Санал хүсэлт хүлээн авах ---------- */
  const upload = multer({
    storage: multer.memoryStorage(), // бүрэн шалгаж дуустал дискэнд юу ч бичихгүй
    limits: { fileSize: LIMITS.fileMaxBytes, files: LIMITS.filesMax, fields: 12, fieldSize: 16 * 1024, parts: 20 },
  }).array('files', LIMITS.filesMax);

  const inFlight = new Map(); // tokenId → Promise: зэрэг ирсэн давхар хүсэлтийг нэгтгэнэ

  // Биеийг уншихаас ӨМНӨ хийх хямд шалгалтууд (том файл татаж авахаас өмнө ботыг буцаана).
  function guard(req, res, next) {
    // a) Өөр сайтаас ирсэн хүсэлтийг хориглоно.
    const origin = req.headers.origin;
    if (origin) {
      const same = origin === `${req.protocol}://${req.headers.host}`;
      if (!same && !config.allowedOrigins.includes(origin)) {
        log('blocked.origin', req, { origin });
        return fail(res, 403, 'BAD_ORIGIN', 'Энэ хүсэлтийг өөр сайтаас илгээх боломжгүй.');
      }
    }
    const site = req.headers['sec-fetch-site'];
    if (site && site !== 'same-origin' && site !== 'none' && !config.allowedOrigins.includes(origin)) {
      log('blocked.fetch-site', req, { site });
      return fail(res, 403, 'BAD_ORIGIN', 'Энэ хүсэлтийг өөр сайтаас илгээх боломжгүй.');
    }
    if (!req.is('multipart/form-data')) return fail(res, 415, 'BAD_CONTENT_TYPE', 'Хүсэлтийн формат буруу байна.');
    if (Number(req.headers['content-length'] || 0) > MAX_BODY_BYTES)
      return fail(res, 413, 'TOO_LARGE', 'Хавсралтын нийт хэмжээ хэт том байна. Файл бүр 5 MB-аас бага байх ёстой.');

    // b) Гарын үсэгтэй токен + cookie.
    const token = req.get('x-form-token');
    const check = verifyToken(config.secret, token, readCookie(req, SESSION_COOKIE), { ttlMs: config.tokenTtlMs, minAgeMs: config.minFillMs });
    if (!check.ok && check.reason === 'too-fast') {
      log('blocked.too-fast', req);
      res.set('Retry-After', String(Math.ceil(check.waitMs / 1000)));
      return fail(res, 429, 'TOO_FAST', 'Форм хэт хурдан илгээгдлээ. Хэдэн секундийн дараа дахин дарна уу.', { retryAfter: Math.ceil(check.waitMs / 1000) });
    }
    if (!check.ok) {
      log('blocked.token', req, { reason: check.reason });
      const expired = check.reason === 'expired';
      return fail(res, 403, expired ? 'TOKEN_EXPIRED' : 'TOKEN_INVALID',
        expired ? 'Формын хугацаа дууссан байна. Дахин илгээнэ үү.' : 'Формыг вэб хуудсаар дамжуулан илгээнэ үү.');
    }

    // c) Proof of work.
    if (!verifyPow(token, req.get('x-pow-nonce'), config.powDifficulty)) {
      log('blocked.pow', req);
      return fail(res, 403, 'POW_INVALID', 'Хамгаалалтын шалгалт амжилтгүй боллоо. Хуудсаа дахин ачаалаад оролдоно уу.');
    }

    req.tokenId = check.payload.id;
    next();
  }

  async function handleSubmission(req) {
    const body = req.body || {};

    // Honeypot: хүнд харагдахгүй талбар. Бөглөгдсөн бол бот — амжилттай мэт хариулаад хадгалахгүй.
    if (typeof body.website === 'string' && body.website.trim() !== '') {
      log('blocked.honeypot', req);
      return { status: 201, json: { ok: true, id: publicId(Date.now()), duplicate: false } };
    }

    const { values, errors } = validateFields(body);

    const files = req.files || [];
    const fileErrors = [];
    const accepted = [];
    for (const f of files) {
      // Хөтөч нэрийг latin1-ээр дамжуулдаг тул UTF-8 рүү сэргээнэ.
      const originalName = cleanText(Buffer.from(f.originalname, 'latin1').toString('utf8')).replace(/[\\/:*?"<>|]/g, '_').slice(-120) || 'file';
      const problem = checkFile({ name: originalName, size: f.size, head: f.buffer.subarray(0, 16) });
      if (problem) fileErrors.push(`${originalName}: ${problem}`);
      else accepted.push({ originalName, buffer: f.buffer, size: f.size, mime: sniffMime(f.buffer) });
    }
    if (fileErrors.length) errors.files = fileErrors.join(' ');

    if (Object.keys(errors).length) return { status: 422, json: { ok: false, code: 'VALIDATION', message: 'Зарим талбарыг засах шаардлагатай.', errors } };

    const now = Date.now();
    const fileHashes = accepted.map((f) => { f.sha256 = sha256hex(f.buffer); return f.sha256; }).sort();
    const contentHash = sha256hex(JSON.stringify([values.email, values.topic, values.message.replace(/\s+/g, ' ').toLowerCase(), fileHashes]));

    // Ижил агуулгыг (өөр токеноор ч) дахин илгээсэн бол өмнөх бичлэгийг буцаана.
    const same = db.findByHash(contentHash, now - config.duplicateWindowMs);
    if (same) {
      log('duplicate.content', req);
      return { status: 200, json: { ok: true, id: same.public_id, duplicate: true } };
    }

    if (db.countByEmail(values.email, now - config.rate.emailWindowMs) >= config.rate.emailMax) {
      log('blocked.email-rate', req);
      return { status: 429, json: { ok: false, code: 'RATE_LIMITED', message: 'Энэ и-мэйл хаягаас сүүлийн нэг цагт олон санал ирсэн байна. Дараа дахин оролдоно уу.', retryAfter: 600 } };
    }

    // Файлыг санамсаргүй нэрээр, вэбээс шууд хандах боломжгүй хавтаст хадгална.
    const d = new Date(now);
    const subdir = `${d.getUTCFullYear()}/${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
    await mkdir(path.join(uploadRoot, subdir), { recursive: true });
    const written = [];
    try {
      for (const f of accepted) {
        f.storedPath = `${subdir}/${randomUUID()}.${FILE_TYPES[f.mime].ext}`;
        const abs = path.join(uploadRoot, f.storedPath);
        await writeFile(abs, f.buffer, { flag: 'wx', mode: 0o640 });
        written.push(abs);
      }
      const id = publicId(now);
      db.save(
        {
          publicId: id, tokenId: req.tokenId, contentHash, name: values.name, email: values.email,
          phoneCountry: values.phoneCountry, phoneE164: values.phoneE164, topic: values.topic, message: values.message,
          ipHash: sha256hex(config.secret + req.ip), userAgent: cleanText(req.get('user-agent') || '').slice(0, 300), createdAt: now,
        },
        accepted,
      );
      log('saved', req, { id, files: accepted.length });
      return { status: 201, json: { ok: true, id, duplicate: false } };
    } catch (err) {
      await Promise.all(written.map((p) => unlink(p).catch(() => {})));
      // Ховор тохиолдол: өөр процесс яг энэ токеныг түрүүлж хадгалсан.
      const existing = db.findByToken(req.tokenId);
      if (existing) return { status: 200, json: { ok: true, id: existing.public_id, duplicate: true } };
      throw err;
    }
  }

  app.post('/api/feedback', submitLimiter, guard, async (req, res, next) => {
    try {
      // Товчийг хоёр дарсан / сүлжээ дахин илгээсэн: ижил токен → ижил хариу, шинэ бичлэг үүсэхгүй.
      const done = db.findByToken(req.tokenId);
      if (done) {
        log('duplicate.token', req);
        return res.status(200).json({ ok: true, id: done.public_id, duplicate: true });
      }
      const pending = inFlight.get(req.tokenId);
      if (pending) {
        req.resume(); // биеийг уншихгүй хаяна
        const first = await pending;
        log('duplicate.in-flight', req);
        return res.status(first.status === 201 ? 200 : first.status).json(first.status === 201 ? { ...first.json, duplicate: true } : first.json);
      }

      const work = new Promise((resolve, reject) => {
        upload(req, res, (err) => {
          if (err) return reject(err);
          handleSubmission(req).then(resolve, reject);
        });
      });
      inFlight.set(req.tokenId, work.catch((err) => errorToResponse(err)));
      try {
        const result = await work;
        res.status(result.status).json(result.json);
      } finally {
        inFlight.delete(req.tokenId);
      }
    } catch (err) {
      next(err);
    }
  });

  /* ---------- 3. Админ: хайлт, файл татах (Bearer токеноор) ---------- */
  function requireAdmin(req, res, next) {
    const given = Buffer.from((req.get('authorization') || '').replace(/^Bearer\s+/i, ''));
    const expected = Buffer.from(config.adminToken);
    if (!config.adminToken || given.length !== expected.length || !timingSafeEqual(given, expected))
      return fail(res, 401, 'UNAUTHORIZED', 'Админы токен буруу байна.');
    next();
  }

  app.get('/api/admin/feedback', requireAdmin, (req, res) => {
    const str = (v) => (typeof v === 'string' ? v.trim().slice(0, 200) : '');
    const date = (v) => { const t = Date.parse(str(v)); return Number.isFinite(t) ? t : undefined; };
    const page = Math.max(1, Number.parseInt(str(req.query.page), 10) || 1);
    const limit = Math.min(100, Math.max(1, Number.parseInt(str(req.query.limit), 10) || 20));
    const topic = Object.hasOwn(TOPICS, str(req.query.topic)) ? str(req.query.topic) : undefined;
    const to = date(req.query.to);
    const result = db.search({
      text: str(req.query.q), topic, email: str(req.query.email).toLowerCase() || undefined,
      from: date(req.query.from), to: to === undefined ? undefined : to + 86_399_999, limit, offset: (page - 1) * limit,
    });
    res.json({ ok: true, page, limit, ...result });
  });

  app.get('/api/admin/files/:id', requireAdmin, (req, res) => {
    const file = /^\d{1,12}$/.test(req.params.id) ? db.fileById(Number(req.params.id)) : null;
    if (!file) return fail(res, 404, 'NOT_FOUND', 'Файл олдсонгүй.');
    res.set('Content-Type', file.mime);
    // Үргэлж "татах" хэлбэрээр өгнө — хөтөч дотор ажиллуулахгүй.
    res.set('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(file.original_name)}`);
    res.sendFile(file.stored_path, { root: uploadRoot, dotfiles: 'deny' });
  });

  app.get('/healthz', (req, res) => res.json({ ok: true }));
  app.use(express.static(PUBLIC_DIR, { index: 'index.html', extensions: ['html'], maxAge: config.isProd ? '1h' : 0 }));
  app.use('/api', (req, res) => fail(res, 404, 'NOT_FOUND', 'Ийм хаяг алга.'));

  function errorToResponse(err) {
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE')
        return { status: 413, json: { ok: false, code: 'VALIDATION', message: 'Файл хэт том байна.', errors: { files: 'Файл бүр 5 MB-аас бага байх ёстой.' } } };
      if (err.code === 'LIMIT_FILE_COUNT' || err.code === 'LIMIT_UNEXPECTED_FILE')
        return { status: 422, json: { ok: false, code: 'VALIDATION', message: 'Хэт олон файл байна.', errors: { files: `Хамгийн ихдээ ${LIMITS.filesMax} файл хавсаргана.` } } };
      return { status: 400, json: { ok: false, code: 'BAD_REQUEST', message: 'Хүсэлтийн формат буруу байна.' } };
    }
    if (!config.silent) console.error(err);
    return { status: err.status === 400 ? 400 : 500, json: { ok: false, code: 'SERVER_ERROR', message: 'Серверт алдаа гарлаа. Түр хүлээгээд дахин оролдоно уу.' } };
  }

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    const r = errorToResponse(err);
    if (!res.headersSent) res.status(r.status).json(r.json);
  });

  app.locals.db = db;
  app.locals.shutdown = () => {
    apiLimiter.stop();
    submitLimiter.stop();
    db.close();
  };
  return app;
}

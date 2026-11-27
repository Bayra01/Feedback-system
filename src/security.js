import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';

export const sha256hex = (data) => createHash('sha256').update(data).digest('hex');

function safeEqual(a, b) {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/* ---------- Формын токен ----------
 * Сервер форм нээгдэх бүрд гарын үсэгтэй (HMAC) токен олгоно. Токен нь:
 *   - id   : илгээлтийн давтагдашгүй түлхүүр (idempotency key) болно
 *   - iat  : олгосон цаг → "хэт хурдан бөглөсөн" болон хугацаа дууссаныг шалгана
 *   - sid  : HttpOnly cookie-тэй холбож, токеныг өөр клиент рүү зөөхийг хорино
 * Сервер талд токены жагсаалт хадгалах шаардлагагүй (stateless).
 */
export function issueToken(secret, sessionId, now = Date.now()) {
  const payload = { id: randomUUID(), iat: now, sid: sha256hex(sessionId).slice(0, 16) };
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = createHmac('sha256', secret).update(body).digest('base64url');
  return `${body}.${sig}`;
}

export function verifyToken(secret, token, sessionId, { now = Date.now(), ttlMs, minAgeMs = 0 } = {}) {
  if (typeof token !== 'string' || token.length > 400) return { ok: false, reason: 'missing' };
  const [body, sig, extra] = token.split('.');
  if (!body || !sig || extra !== undefined) return { ok: false, reason: 'malformed' };
  const expected = createHmac('sha256', secret).update(body).digest('base64url');
  if (!safeEqual(sig, expected)) return { ok: false, reason: 'bad-signature' };
  let payload;
  try {
    payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
  } catch {
    return { ok: false, reason: 'malformed' };
  }
  if (!sessionId || payload.sid !== sha256hex(sessionId).slice(0, 16)) return { ok: false, reason: 'session-mismatch' };
  const age = now - payload.iat;
  if (age > ttlMs) return { ok: false, reason: 'expired' };
  if (age < minAgeMs) return { ok: false, reason: 'too-fast', waitMs: minAgeMs - age, payload };
  return { ok: true, payload };
}

/* ---------- Proof of work ----------
 * Хөтөч sha256(token + ':' + nonce)-ийн эхний N бит 0 байх nonce-ийг арын горимд олно.
 * Хүнд мэдэгдэхгүй (форм бөглөх зуур дуусна), харин олноор илгээх скриптэд хүсэлт бүр CPU зарцуулна.
 */
export function leadingZeroBits(buf) {
  let bits = 0;
  for (const byte of buf) {
    if (byte === 0) {
      bits += 8;
      continue;
    }
    bits += Math.clz32(byte) - 24;
    break;
  }
  return bits;
}

export function verifyPow(token, nonce, difficulty) {
  if (difficulty <= 0) return true;
  if (typeof nonce !== 'string' || !/^\d{1,12}$/.test(nonce)) return false;
  const digest = createHash('sha256').update(`${token}:${nonce}`).digest();
  return leadingZeroBits(digest) >= difficulty;
}

/** Тест болон скриптэд: PoW-г шийднэ. */
export function solvePow(token, difficulty) {
  for (let n = 0; ; n++) {
    if (verifyPow(token, String(n), difficulty)) return String(n);
  }
}

/* ---------- Хурдны хязгаар (sliding window) ----------
 * Түлхүүр бүрийн сүүлийн хүсэлтүүдийн цагийг санах ойд хадгална.
 * Нэг процесс дээр ажиллах жижиг үйлчилгээнд хангалттай; олон сервертэй бол Redis рүү шилжүүлнэ.
 */
export function createRateLimiter({ windowMs, max, keyFn, message }) {
  const hits = new Map();
  const timer = setInterval(() => {
    const cutoff = Date.now() - windowMs;
    for (const [key, list] of hits) {
      const fresh = list.filter((t) => t > cutoff);
      if (fresh.length) hits.set(key, fresh);
      else hits.delete(key);
    }
  }, Math.max(windowMs, 5000));
  timer.unref();

  function middleware(req, res, next) {
    const key = keyFn(req);
    const now = Date.now();
    const list = (hits.get(key) || []).filter((t) => t > now - windowMs);
    if (list.length >= max) {
      const retryAfter = Math.max(1, Math.ceil((list[0] + windowMs - now) / 1000));
      hits.set(key, list);
      res.set('Retry-After', String(retryAfter));
      return res.status(429).json({
        ok: false,
        code: 'RATE_LIMITED',
        message: message || 'Хэт олон хүсэлт илгээлээ. Түр хүлээгээд дахин оролдоно уу.',
        retryAfter,
      });
    }
    list.push(now);
    hits.set(key, list);
    res.set('RateLimit-Limit', String(max));
    res.set('RateLimit-Remaining', String(max - list.length));
    next();
  }
  middleware.stop = () => clearInterval(timer);
  return middleware;
}

/** Хариултын аюулгүй байдлын толгойнууд. */
export function securityHeaders(req, res, next) {
  res.set({
    'Content-Security-Policy':
      "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' blob: data:; worker-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Cross-Origin-Resource-Policy': 'same-origin',
  });
  next();
}

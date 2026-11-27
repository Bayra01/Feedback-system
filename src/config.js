import { randomBytes } from 'node:crypto';

function int(value, fallback) {
  const n = Number.parseInt(value ?? '', 10);
  return Number.isFinite(n) ? n : fallback;
}

function parseTrustProxy(value) {
  if (value === undefined || value === '' || value === 'false') return false;
  if (value === 'true') return true;
  const n = Number(value);
  return Number.isInteger(n) ? n : value; // тоо = прокси хэдэн давхар, эсвэл "loopback" гэх мэт
}

/** Орчны хувьсагчаас тохиргоог уншина. `overrides`-ийг тестэд ашиглана. */
export function loadConfig(env = process.env, overrides = {}) {
  const isProd = env.NODE_ENV === 'production';

  if (isProd && (!env.FORM_SECRET || env.FORM_SECRET.length < 32)) {
    throw new Error('Production орчинд FORM_SECRET (32+ тэмдэгт) заавал тохируулна. .env.example-г үзнэ үү.');
  }
  if (isProd && (!env.ADMIN_TOKEN || env.ADMIN_TOKEN.length < 24)) {
    throw new Error('Production орчинд ADMIN_TOKEN (24+ тэмдэгт) заавал тохируулна. .env.example-г үзнэ үү.');
  }

  return {
    isProd,
    port: int(env.PORT, 3000),
    host: env.HOST || '0.0.0.0',
    dbPath: env.DB_PATH || './data/feedback.db',
    uploadDir: env.UPLOAD_DIR || './storage/uploads',
    // Хөгжүүлэлтийн үед санамсаргүй түлхүүр үүсгэнэ (сервер дахин асахад хуучин токен хүчингүй болно).
    secret: env.FORM_SECRET || randomBytes(32).toString('hex'),
    adminToken: env.ADMIN_TOKEN || '',
    trustProxy: parseTrustProxy(env.TRUST_PROXY),
    allowedOrigins: (env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean),
    powDifficulty: int(env.POW_DIFFICULTY, 15), // SHA-256-ийн эхний хэдэн бит 0 байх вэ
    minFillMs: int(env.MIN_FILL_MS, 3000), // хүн формыг үүнээс хурдан бөглөж чадахгүй
    tokenTtlMs: int(env.TOKEN_TTL_MIN, 120) * 60_000,
    duplicateWindowMs: int(env.DUPLICATE_WINDOW_HOURS, 24) * 3_600_000,
    rate: {
      apiMax: int(env.RATE_API_MAX, 30), // нэг IP-ээс бүх API руу
      apiWindowMs: int(env.RATE_API_WINDOW_SEC, 10) * 1000,
      submitMax: int(env.RATE_SUBMIT_MAX, 5), // нэг IP-ээс илгээх оролдлого
      submitWindowMs: int(env.RATE_SUBMIT_WINDOW_SEC, 60) * 1000,
      emailMax: int(env.RATE_EMAIL_MAX, 5), // нэг и-мэйлээс хадгалагдах илгээлт
      emailWindowMs: int(env.RATE_EMAIL_WINDOW_MIN, 60) * 60_000,
    },
    ...overrides,
  };
}

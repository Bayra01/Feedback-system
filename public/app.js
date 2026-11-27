import { COUNTRIES, LIMITS, charLength, checkFile, formatBytes, latinToCyrillic, validateFields } from './shared/rules.js';
import { searchNonce } from './shared/sha256.js';

const $ = (id) => document.getElementById(id);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const form = $('form');
const MESSAGE_HINT = $('message-hint').textContent;
const FIELDS = ['topic', 'message', 'files', 'name', 'email', 'number', 'consent'];
const DRAFT_KEY = 'sanal-huselt-noorog-v1';
const PLACEHOLDERS = {
  question: 'Юу мэдэхийг хүсэж байгаагаа кирил үсгээр бичнэ үү…',
  suggestion: 'Юуг, хэрхэн сайжруулбал зүгээр вэ? Кирил үсгээр бичнэ үү…',
  complaint: 'Хэзээ, хаана, юу болсныг дэлгэрэнгүй, кирил үсгээр бичнэ үү…',
};
const SUCCESS_TEXT = {
  question: 'Таны асуултад и-мэйлээр хариу өгнө.',
  suggestion: 'Таны саналыг хянаж үзээд и-мэйлээр эргэн холбогдоно.',
  complaint: 'Таны гомдлыг шалгаж, и-мэйлээр эргэн мэдэгдэнэ.',
};
const EMAIL_TYPOS = {
  'gmial.com': 'gmail.com', 'gmai.com': 'gmail.com', 'gamil.com': 'gmail.com', 'gnail.com': 'gmail.com', 'gmail.con': 'gmail.com',
  'gmail.co': 'gmail.com', 'gmail.cm': 'gmail.com', 'gmail.mn': 'gmail.com', 'yahoo.con': 'yahoo.com', 'yaho.com': 'yahoo.com',
  'yahooo.com': 'yahoo.com', 'hotmial.com': 'hotmail.com', 'hotmail.con': 'hotmail.com', 'outlok.com': 'outlook.com', 'outlook.con': 'outlook.com',
};

const touched = new Set(); // хэрэглэгч хүрсэн талбарт л алдаа үзүүлнэ
let files = []; // { file, url }
let sending = false;
let guardPromise = null;

/* ================= Хамгаалалтын бэлтгэл (хэрэглэгчид үл мэдэгдэнэ) ================= */

function solveInWorker(token, difficulty) {
  return new Promise((resolve) => {
    const fallback = async () => {
      // Worker ажиллахгүй хөтөч: үндсэн урсгалд жижиг хэсгүүдээр бодно (дэлгэц гацахгүй).
      for (let from = 0; ; from += 1500) {
        const nonce = searchNonce(token, difficulty, from, 1500);
        if (nonce !== null) return resolve(nonce);
        await sleep(0);
      }
    };
    try {
      const worker = new Worker('/pow-worker.js', { type: 'module' });
      worker.onmessage = (e) => { worker.terminate(); resolve(e.data.nonce); };
      worker.onerror = () => { worker.terminate(); fallback(); };
      worker.postMessage({ token, difficulty });
    } catch {
      fallback();
    }
  });
}

async function prepareGuard() {
  const res = await fetch('/api/form-token', { credentials: 'same-origin' });
  if (!res.ok) throw new Error('token');
  const { token, difficulty, minFillMs } = await res.json();
  return { token, nonce: solveInWorker(token, difficulty), readyAt: Date.now() + minFillMs, issuedAt: Date.now() };
}

function refreshGuard() {
  guardPromise = prepareGuard();
  guardPromise.catch(() => { guardPromise = null; }); // офлайн байсан бол илгээх үед дахин оролдоно
}

/* ================= Утга унших, шалгах ================= */

function readValues() {
  const data = new FormData(form);
  return {
    name: data.get('name'), email: data.get('email'), country: data.get('country'), number: data.get('number'),
    topic: data.get('topic'), message: data.get('message'), consent: $('consent').checked,
  };
}

function setError(field, message) {
  const wrap = form.querySelector(`[data-field="${field}"]`);
  const el = $(`${field}-error`);
  if (!wrap || !el) return;
  el.textContent = message || '';
  wrap.classList.toggle('invalid', Boolean(message));
  for (const input of wrap.querySelectorAll('input, textarea')) {
    if (message) input.setAttribute('aria-invalid', 'true');
    else input.removeAttribute('aria-invalid');
  }
}

function validate({ all = false } = {}) {
  const { values, errors } = validateFields(readValues());
  for (const field of FIELDS) {
    if (field === 'files') continue;
    const show = all || touched.has(field);
    setError(field, show ? errors[field] : '');
    const wrap = form.querySelector(`[data-field="${field}"]`);
    wrap.classList.toggle('valid', touched.has(field) && !errors[field] && Boolean(readValues()[field]));
  }
  return { values, errors };
}

/* ================= Мессеж: тоолуур, латин үсэг ================= */

function updateMessageUi() {
  const text = $('message').value;
  const len = charLength(text.trim());
  const counter = $('message-counter');
  const meter = $('message-meter');
  const over = len > LIMITS.messageMax;
  const good = len >= LIMITS.messageMin && !over;
  counter.textContent = len > 0 && len < LIMITS.messageMin ? `дахиад ${LIMITS.messageMin - len} тэмдэгт` : `${len} / ${LIMITS.messageMax}`;
  counter.classList.toggle('over', over);
  counter.classList.toggle('good', good);
  meter.style.width = `${Math.min(100, (len / LIMITS.messageMax) * 100)}%`;
  meter.classList.toggle('over', over);
  meter.classList.toggle('good', good);

  const latin = text.match(/[A-Za-zöüÖÜ]+/g);
  $('latin-assist').hidden = !latin;
  if (latin) $('latin-text').textContent = `Латин үсэг орсон байна: «${latin.slice(0, 3).join('», «')}»${latin.length > 3 ? '…' : ''}`;
}

/* ================= И-мэйл: түгээмэл алдааг санал болгох ================= */

function updateEmailSuggestion() {
  const box = $('email-suggest');
  const value = $('email').value.trim();
  const at = value.lastIndexOf('@');
  const fixed = at > 0 ? EMAIL_TYPOS[value.slice(at + 1).toLowerCase()] : null;
  box.hidden = !fixed;
  box.replaceChildren();
  if (!fixed) return;
  const suggestion = `${value.slice(0, at)}@${fixed}`;
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'link-btn';
  btn.textContent = suggestion;
  btn.addEventListener('click', () => {
    $('email').value = suggestion;
    box.hidden = true;
    touched.add('email');
    validate();
    saveDraft();
  });
  box.append('Та ', btn, ' гэж бичих гэсэн үү?');
}

/* ================= Утас ================= */

function fillCountries() {
  const select = $('country');
  for (const [key, c] of Object.entries(COUNTRIES)) select.add(new Option(`${c.name} (+${c.dial})`, key));
  select.value = 'MN';
  updatePhonePlaceholder();
}
function updatePhonePlaceholder() {
  $('number').placeholder = COUNTRIES[$('country').value]?.example || '';
}
function normalizePhoneInput() {
  const input = $('number');
  let value = input.value;
  // "+976 9911 2233" гэж бүтнээр нь буулгасан бол улсын кодыг нь таниж салгана.
  const intl = /^\s*(?:\+|00)(\d+)/.exec(value.replace(/[\s\-()]/g, ''));
  if (intl) {
    const match = Object.entries(COUNTRIES).filter(([, c]) => intl[1].startsWith(c.dial)).sort((a, b) => b[1].dial.length - a[1].dial.length)[0];
    if (match) {
      $('country').value = match[0];
      value = intl[1].slice(match[1].dial.length);
      updatePhonePlaceholder();
    }
  }
  const clean = value.replace(/[^\d\s\-()]/g, '');
  if (clean !== input.value) input.value = clean;
}

/* ================= Файл ================= */

function renderFiles() {
  const list = $('file-list');
  list.replaceChildren();
  files.forEach((entry, index) => {
    const li = document.createElement('li');
    li.className = 'file';
    let thumb;
    if (entry.file.type.startsWith('image/')) {
      thumb = document.createElement('img');
      thumb.src = entry.url;
      thumb.alt = '';
    } else {
      thumb = document.createElement('div');
      thumb.textContent = 'PDF';
    }
    thumb.className = 'file-thumb';
    const info = document.createElement('div');
    info.className = 'file-info';
    const name = document.createElement('div');
    name.className = 'file-name';
    name.textContent = entry.file.name;
    const meta = document.createElement('div');
    meta.className = 'file-meta';
    meta.textContent = formatBytes(entry.file.size);
    info.append(name, meta);
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'file-remove';
    remove.setAttribute('aria-label', `${entry.file.name} файлыг хасах`);
    remove.textContent = '×';
    remove.addEventListener('click', () => {
      URL.revokeObjectURL(entry.url);
      files.splice(index, 1);
      setError('files', '');
      renderFiles();
    });
    li.append(thumb, info, remove);
    list.append(li);
  });
  $('files-counter').textContent = `${files.length} / ${LIMITS.filesMax}`;
  $('dropzone').classList.toggle('full', files.length >= LIMITS.filesMax);
}

async function addFiles(fileList) {
  const problems = [];
  for (const file of fileList) {
    if (files.some((f) => f.file.name === file.name && f.file.size === file.size && f.file.lastModified === file.lastModified)) continue;
    if (files.length >= LIMITS.filesMax) {
      problems.push(`Хамгийн ихдээ ${LIMITS.filesMax} файл хавсаргана — «${file.name}» нэмэгдсэнгүй.`);
      continue;
    }
    // Өргөтгөлд биш, файлын бодит агуулгад (эхний байтуудад) итгэнэ — серверийнхтэй ижил шалгалт.
    const head = new Uint8Array(await file.slice(0, 16).arrayBuffer());
    const problem = checkFile({ name: file.name, size: file.size, head });
    if (problem) problems.push(`«${file.name}»: ${problem}`);
    else files.push({ file, url: URL.createObjectURL(file) });
  }
  setError('files', problems.join(' '));
  renderFiles();
}

/* ================= Ноорог ================= */

let draftTimer;
function saveDraft() {
  clearTimeout(draftTimer);
  draftTimer = setTimeout(() => {
    const { consent, ...draft } = readValues();
    try { localStorage.setItem(DRAFT_KEY, JSON.stringify(draft)); } catch { /* хувийн горимд хадгалахгүй байж болно */ }
  }, 300);
}
function clearDraft() {
  clearTimeout(draftTimer);
  try { localStorage.removeItem(DRAFT_KEY); } catch { /* */ }
}
function restoreDraft() {
  let draft;
  try { draft = JSON.parse(localStorage.getItem(DRAFT_KEY) || 'null'); } catch { return; }
  if (!draft || typeof draft !== 'object') return;
  for (const key of ['name', 'email', 'number', 'message']) if (typeof draft[key] === 'string') form.elements[key].value = draft[key];
  if (Object.hasOwn(COUNTRIES, draft.country)) $('country').value = draft.country;
  const radio = form.querySelector(`input[name="topic"][value="${CSS.escape(String(draft.topic || ''))}"]`);
  if (radio) radio.checked = true;
  if (draft.name || draft.email || draft.number || draft.message) $('draft-banner').hidden = false;
}

/* ================= Илгээх ================= */

function setBusy(busy, label) {
  const btn = $('submit');
  btn.disabled = busy;
  btn.classList.toggle('busy', busy);
  btn.setAttribute('aria-busy', String(busy));
  $('submit-label').textContent = label || 'Илгээх';
}

function showFormError(message) {
  const box = $('form-error');
  box.textContent = message || '';
  box.hidden = !message;
  if (message) box.focus();
}

async function send(values, attempt = 0) {
  if (!guardPromise) refreshGuard();
  const guard = await guardPromise;
  const nonce = await guard.nonce;
  const wait = guard.readyAt - Date.now();
  if (wait > 0) await sleep(wait);

  const body = new FormData();
  body.set('name', values.name);
  body.set('email', values.email);
  body.set('country', $('country').value);
  body.set('number', $('number').value);
  body.set('topic', values.topic);
  body.set('message', values.message);
  body.set('consent', 'on');
  body.set('website', $('website').value);
  for (const entry of files) body.append('files', entry.file, entry.file.name);

  const res = await fetch('/api/feedback', {
    method: 'POST',
    body,
    credentials: 'same-origin',
    headers: { 'X-Form-Token': guard.token, 'X-Pow-Nonce': nonce },
  });
  const data = await res.json().catch(() => ({}));
  if (res.ok && data.ok) return data;

  // Хуудас удаан нээлттэй байснаас токен хуучирсан бол хэрэглэгчээс юу ч асуулгүй шинэчилж дахин илгээнэ.
  if (['TOKEN_EXPIRED', 'TOKEN_INVALID', 'POW_INVALID'].includes(data.code) && attempt < 1) {
    refreshGuard();
    return send(values, attempt + 1);
  }
  if (data.code === 'TOO_FAST' && attempt < 2) {
    await sleep((data.retryAfter || 1) * 1000);
    return send(values, attempt + 1);
  }
  throw Object.assign(new Error(data.message || 'Илгээж чадсангүй.'), { status: res.status, data });
}

async function countdown(seconds) {
  for (let left = seconds; left > 0; left--) {
    setBusy(true, `${left} сек хүлээнэ үү`);
    await sleep(1000);
  }
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (sending) return; // товчийг давхар дарсан
  showFormError('');
  const { values, errors } = validate({ all: true });
  FIELDS.forEach((f) => touched.add(f));
  const firstBad = FIELDS.find((f) => errors[f]);
  if (firstBad) {
    const target = form.querySelector(`[data-field="${firstBad}"]`).querySelector('input, textarea');
    target?.focus();
    target?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    return;
  }

  sending = true;
  setBusy(true, 'Илгээж байна…');
  $('status').textContent = '';
  try {
    const result = await send(values);
    clearDraft();
    showSuccess(result, values);
  } catch (err) {
    const data = err.data || {};
    if (data.errors) {
      for (const [field, message] of Object.entries(data.errors)) setError(field, message);
      const first = FIELDS.find((f) => data.errors[f]);
      form.querySelector(`[data-field="${first}"]`)?.querySelector('input, textarea')?.focus();
      showFormError(data.message);
    } else if (err.status === 429) {
      showFormError(data.message);
      await countdown(Math.min(Number(data.retryAfter) || 10, 120));
      showFormError('');
      $('status').textContent = 'Одоо дахин илгээж болно.';
    } else if (err.status) {
      showFormError(err.message);
    } else {
      // Сүлжээ тасарсан. Ижил токеноор дахин илгээхэд давхардахгүй тул аюулгүй.
      showFormError('Сүлжээнд холбогдож чадсангүй. Таны бичсэн зүйл хэвээрээ байгаа — холболтоо шалгаад «Илгээх»-ийг дахин дарна уу.');
    }
  } finally {
    sending = false;
    setBusy(false);
  }
});

function showSuccess(result, values) {
  $('success-title').textContent = result.duplicate ? 'Энэ хүсэлтийг бид аль хэдийн хүлээн авсан' : 'Баярлалаа, хүлээн авлаа!';
  $('success-text').textContent = result.duplicate
    ? 'Ижил агуулгатай хүсэлт өмнө нь бүртгэгдсэн тул давхардуулж хадгалсангүй.'
    : `${SUCCESS_TEXT[values.topic]} (${values.email})`;
  $('ref-id').textContent = result.id;
  form.hidden = true;
  $('draft-banner').hidden = true;
  $('success').hidden = false;
  $('success').focus();
}

$('again').addEventListener('click', () => {
  // Нэр, и-мэйл, утсыг үлдээнэ — дахин бичүүлэхгүй.
  for (const radio of form.querySelectorAll('input[name="topic"]')) radio.checked = false;
  $('message').value = '';
  $('consent').checked = false;
  files.forEach((f) => URL.revokeObjectURL(f.url));
  files = [];
  touched.clear();
  FIELDS.forEach((f) => setError(f, ''));
  form.querySelectorAll('.valid').forEach((el) => el.classList.remove('valid'));
  renderFiles();
  updateMessageUi();
  refreshGuard(); // шинэ илгээлт = шинэ токен
  $('success').hidden = true;
  form.hidden = false;
  form.querySelector('input[name="topic"]').focus();
});

$('ref-copy').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText($('ref-id').textContent);
    $('ref-copy').textContent = 'Хуулагдлаа ✓';
    setTimeout(() => { $('ref-copy').textContent = 'Хуулах'; }, 2000);
  } catch { /* clipboard зөвшөөрөлгүй бол дугаарыг гараар сонгож болно */ }
});

/* ================= Үйл явдлууд ================= */

form.addEventListener('input', (event) => {
  const field = event.target.closest('[data-field]')?.dataset.field;
  if (event.target.id === 'number') normalizePhoneInput();
  if (event.target.id === 'message') {
    updateMessageUi();
    $('message-hint').textContent = MESSAGE_HINT;
  }
  if (event.target.id === 'email') $('email-suggest').hidden = true;
  if (event.target.name === 'topic') {
    touched.add('topic');
    $('message').placeholder = PLACEHOLDERS[event.target.value];
  }
  if (event.target.id === 'consent') touched.add('consent');
  if (field && touched.has(field)) validate();
  saveDraft();
});

form.addEventListener('focusout', (event) => {
  const field = event.target.closest('[data-field]')?.dataset.field;
  if (!field || field === 'files' || field === 'topic' || field === 'consent') return;
  // Хоосон орхисон заавал биш/хараахан бөглөөгүй талбарыг шууд улайлгахгүй.
  if (event.target.value.trim() === '' && !touched.has(field)) return;
  touched.add(field);
  validate();
  if (event.target.id === 'email') updateEmailSuggestion();
});

$('country').addEventListener('change', () => {
  updatePhonePlaceholder();
  if (touched.has('number')) validate();
});

$('message').addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) form.requestSubmit();
});

$('latin-convert').addEventListener('click', () => {
  $('message').value = latinToCyrillic($('message').value);
  touched.add('message');
  updateMessageUi();
  validate();
  saveDraft();
  // Хөрвүүлэлт ойролцоо (латин u = у/ү, o = о/ө) тул нэг уншихыг сануулна; дараагийн бичилтээр арилна.
  $('message-hint').textContent = 'Кирил рүү хөрвүүллээ. Ө, ү, ь үсэг зөв болсон эсэхийг нэг уншаад шалгаарай.';
  $('message').focus();
});

$('file-pick').addEventListener('click', () => $('file-input').click());
$('file-input').addEventListener('change', (event) => {
  addFiles([...event.target.files]);
  event.target.value = ''; // ижил файлыг дахин сонгох боломжтой байлгана
});
const dropzone = $('dropzone');
for (const type of ['dragenter', 'dragover']) {
  dropzone.addEventListener(type, (event) => { event.preventDefault(); dropzone.classList.add('drag'); });
}
for (const type of ['dragleave', 'drop']) {
  dropzone.addEventListener(type, (event) => { event.preventDefault(); dropzone.classList.remove('drag'); });
}
dropzone.addEventListener('drop', (event) => addFiles([...event.dataTransfer.files]));
// Файлыг хуудасны өөр хэсэгт унагахад хөтөч түүнийг нээж, бичсэн зүйл алга болохоос сэргийлнэ.
for (const type of ['dragover', 'drop']) window.addEventListener(type, (event) => event.preventDefault());
document.addEventListener('paste', (event) => {
  const pasted = [...(event.clipboardData?.files || [])];
  if (pasted.length) {
    event.preventDefault();
    addFiles(pasted);
  }
});

$('privacy-open').addEventListener('click', () => $('privacy').showModal());
$('draft-clear').addEventListener('click', () => {
  form.reset();
  $('country').value = 'MN';
  updatePhonePlaceholder();
  clearDraft();
  touched.clear();
  FIELDS.forEach((f) => setError(f, ''));
  updateMessageUi();
  $('draft-banner').hidden = true;
});

/* ================= Эхлүүлэх ================= */

fillCountries();
restoreDraft();
updatePhonePlaceholder();
updateMessageUi();
renderFiles();
const checkedTopic = form.querySelector('input[name="topic"]:checked');
if (checkedTopic) $('message').placeholder = PLACEHOLDERS[checkedTopic.value];
refreshGuard();
// Хуудас удаан нээлттэй байвал токеныг хугацаа дуусахаас өмнө чимээгүй шинэчилнэ.
setInterval(() => { if (!sending) refreshGuard(); }, 90 * 60 * 1000);

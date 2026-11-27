# Санал хүсэлтийн форм

Файл хавсаргаж асуулт / санал / гомдол илгээх форм. Frontend (цэвэр HTML/CSS/JS) болон backend (Node.js + Express + SQLite) нэг процесс дээр ажиллана.

## Шаардлагатай орчин

- **Node.js 22.13 буюу түүнээс дээш** (Node 24.14 дээр шалгасан). Суулгасан хувилбараа шалгах: `node -v`
- npm (Node-тэй хамт ирдэг)
- Өөр юу ч хэрэггүй: өгөгдлийн сан нь Node-д суулгагдсан SQLite (`node:sqlite`), тусад нь сервер суулгахгүй.

## Суулгах, локалд ажиллуулах

```bash
npm install
npm start
```

Дараа нь хөтөч дээр <http://localhost:3000> нээнэ.

- `.env` файлгүйгээр шууд ажиллана (хөгжүүлэлтийн горим: түр нууц түлхүүр үүсгэнэ, админ хэсэг хаалттай).
- Код засах үед автоматаар дахин асаах: `npm run dev`
- Өөр порт: `PORT=4000 npm start` (Windows PowerShell: `$env:PORT=4000; npm start`)

> **Windows PowerShell дээр ажиллуулах бол.** `npm` командыг бичихэд
> `npm.ps1 cannot be loaded because running scripts is disabled on this system` гэсэн алдаа гарвал
> (Windows-ийн өгөгдмөл тохиргоотой үед гардаг) дараах хоёрын аль нэгийг хийнэ:
>
> - командыг `npm.cmd`-ээр бичнэ: `npm.cmd install`, `npm.cmd start`, `npm.cmd test`;
> - эсвэл PowerShell-ийн оронд Command Prompt (`cmd`) нээж ажиллуулна.
>
> Энэ нь төслийн алдаа биш — Node.js-ийн аль ч төсөлд адил тохиолддог PowerShell-ийн хамгаалалт юм.

## Тест ажиллуулах

```bash
npm test
```

49 тест. Тест бүр түр хавтас, санах ой дахь өгөгдлийн сантай жинхэнэ HTTP сервер асааж шалгадаг тул юу ч тохируулах шаардлагагүй, таны өгөгдөлд хүрэхгүй.

## Deploy хийх

Build хийх алхам байхгүй — frontend нь хөрвүүлэлт шаарддаггүй статик файл. «Production build» гэдэг нь зөвхөн production хамаарлуудыг суулгахыг хэлнэ.

```bash
# 1. Кодыг сервер рүү хуулаад
npm ci --omit=dev

# 2. Тохиргоо
cp .env.example .env
#    .env дотор FORM_SECRET, ADMIN_TOKEN-ийг заавал солино. Үүсгэх:
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"

# 3. Ажиллуулах
npm start
```

| Зүйл | Өгөгдмөл | Тохируулах |
|---|---|---|
| Порт | `3000` | `PORT` |
| Өгөгдлийн сан | `./data/feedback.db` | `DB_PATH` |
| Файл хадгалах хавтас | `./storage/uploads/ЖЖЖЖ/СС/` | `UPLOAD_DIR` |
| Нууц түлхүүр | — (production-д заавал) | `FORM_SECRET` |
| Админы токен | — (production-д заавал) | `ADMIN_TOKEN` |
| Проксины ард эсэх | `false` | `TRUST_PROXY` |

Бүх хувьсагчийн тайлбар [.env.example](.env.example) дотор бий. Хавтаснууд байхгүй бол сервер өөрөө үүсгэнэ; `data/` болон `storage/` хоёрыг нөөцөлж байх хэрэгтэй. `NODE_ENV=production` үед `FORM_SECRET` эсвэл `ADMIN_TOKEN` дутуу бол сервер асахгүй, алдаагаа хэлнэ.

**Сервер дээр байнга ажиллуулах** (аль нэгийг):

```bash
# pm2
npm i -g pm2
pm2 start "npm start" --name sanal-huselt && pm2 save

# эсвэл systemd: ExecStart=/usr/bin/npm start, WorkingDirectory=<төслийн хавтас>, Restart=always
```

**HTTPS / reverse proxy.** Интернэтэд гаргахдаа Nginx эсвэл Caddy-ийн ард тавьж HTTPS идэвхжүүлнэ. Тэр үед:

- `.env`-д `TRUST_PROXY=1` болгоно — эс бөгөөс бүх хэрэглэгч нэг IP (проксины IP) гэж тоологдож, хурдны хязгаар бүгдэд нь зэрэг үйлчилнэ.
- Проксины хүсэлтийн биеийн хязгаарыг 16 MB-аас багагүй болгоно (Nginx: `client_max_body_size 16m;`).
- Прокси `X-Forwarded-For`, `X-Forwarded-Proto` толгойг дамжуулдаг байх ёстой.

## Админы хайлт

Хадгалагдсан саналыг `ADMIN_TOKEN`-оор хайна (UI байхгүй, API):

```bash
# бүтэн текстээр (нэр, и-мэйл, мессежээс), сэдэв, и-мэйл, огноогоор шүүнэ
curl -G http://localhost:3000/api/admin/feedback \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  --data-urlencode "q=хуваарь" -d topic=suggestion -d from=2026-01-01 -d page=1

# хавсралт татах (id нь дээрх хариултын files[].id)
curl -OJ http://localhost:3000/api/admin/files/1 -H "Authorization: Bearer $ADMIN_TOKEN"
```

Локалд туршихдаа: `ADMIN_TOKEN=test-token npm start`. Шууд SQL-ээр харах бол `data/feedback.db` файлыг дурын SQLite хэрэгслээр нээнэ.

## Бүтэц

```
server.js               сервер асаах
src/app.js              замууд: токен олгох, санал хүлээн авах, админ
src/security.js         токен (HMAC), proof-of-work, хурдны хязгаар, аюулгүй байдлын толгойнууд
src/db.js               SQLite схем, индекс, бүтэн текстийн хайлт
src/config.js           орчны хувьсагч
public/                 frontend (index.html, styles.css, app.js, pow-worker.js)
public/shared/rules.js  талбарын дүрэм — хөтөч, сервер ХОЁУЛАА энэ нэг файлыг ашиглана
public/shared/sha256.js хөтчийн proof-of-work
test/feedback.test.js   тестүүд
NOTES.md                шийдэл, хамгаалалт, шалгасан байдлын тайлбар
```

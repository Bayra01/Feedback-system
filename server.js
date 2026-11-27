import { createApp } from './src/app.js';
import { loadConfig } from './src/config.js';

const config = loadConfig();
const app = createApp(config);

const server = app.listen(config.port, config.host, () => {
  console.log(`Санал хүсэлтийн форм: http://localhost:${config.port}`);
  if (!process.env.FORM_SECRET) console.log('Анхаар: FORM_SECRET тохируулаагүй тул түр түлхүүр ашиглаж байна (зөвхөн хөгжүүлэлтэд).');
  if (!config.adminToken) console.log('Анхаар: ADMIN_TOKEN тохируулаагүй тул админы хэсэг хаалттай.');
});

// Дутуу/удаан хүсэлтээр холболт барихаас сэргийлнэ.
server.requestTimeout = 60_000;
server.headersTimeout = 15_000;

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    server.close(() => {
      app.locals.shutdown();
      process.exit(0);
    });
  });
}

// Картинки рассылки «Вопрос дня в чате» 1280×1280 → entgrant/public/img/chatq_kk.jpg, chatq_ru.jpg (node shot.js)
const path = require('path');
const puppeteer = require('../styles10/code/node_modules/puppeteer-core');
const CH = process.env.USERPROFILE + '/.cache/puppeteer/chrome/win64-134.0.6998.35/chrome-win64/chrome.exe';
(async () => {
  const b = await puppeteer.launch({ executablePath: CH, headless: 'new' });
  const p = await b.newPage(); await p.setViewport({ width: 1280, height: 1280 });
  for (const l of ['kk', 'ru']) {
    await p.goto('file:///' + path.join(__dirname, 'card3.html').split(path.sep).join('/') + '?l=' + l, { waitUntil: 'networkidle0' });
    await new Promise((r) => setTimeout(r, 500));
    await p.screenshot({ path: 'C:/Users/nariman_ospanov/Downloads/entgrant/public/img/chatq_' + l + '.jpg', type: 'jpeg', quality: 88 });
  }
  await b.close();
})();

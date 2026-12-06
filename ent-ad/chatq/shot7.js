// Новости конкурса (06.12.2026): бонус за друзей (4 недели с 13.12), новичок недели, повтор 0,5 1280×1280 → rules3_kk.jpg, rules3_ru.jpg (v2: 20% от друзей, новичок недели) (node shot4.js)
const path = require('path');
const puppeteer = require('../styles10/code/node_modules/puppeteer-core');
const CH = process.env.USERPROFILE + '/.cache/puppeteer/chrome/win64-134.0.6998.35/chrome-win64/chrome.exe';
(async () => {
  const b = await puppeteer.launch({ executablePath: CH, headless: 'new' });
  const p = await b.newPage(); await p.setViewport({ width: 1280, height: 1280 });
  for (const l of ['kk', 'ru']) {
    await p.goto('file:///' + path.join(__dirname, 'card7.html').split(path.sep).join('/') + '?l=' + l, { waitUntil: 'networkidle0' });
    await new Promise((r) => setTimeout(r, 500));
    await p.screenshot({ path: path.join(__dirname, 'news_' + l + '.jpg'), type: 'jpeg', quality: 90 });
  }
  await b.close();
})();

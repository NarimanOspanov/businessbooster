// Кадры для рилса «Промпты :» (копия формата theharshfactor на русском) → frames/*.png (node shot.js)
const path = require('path');
const puppeteer = require('../styles10/code/node_modules/puppeteer-core');
const CH = process.env.USERPROFILE + '/.cache/puppeteer/chrome/win64-134.0.6998.35/chrome-win64/chrome.exe';
const B = ['ты тупой ?', 'почему ты это не исправляешь', 'не испытывай моё терпение...', 'быстрее', 'ещё быстрее', 'Просто исправь.', 'сделай лучше'];
const Q = '“Ты же работаешь в IT?<br>Подскажи несколько хороших<br>промптов для работы”';
(async () => {
  const b = await puppeteer.launch({ executablePath: CH, headless: 'new' });
  const p = await b.newPage(); await p.setViewport({ width: 1080, height: 1920 });
  const url = 'file:///' + path.join(__dirname, 'frame.html').split(path.sep).join('/');
  const go = async (qs, out, transparent) => {
    await p.goto(url + '?' + qs, { waitUntil: 'networkidle0' }); await new Promise((r) => setTimeout(r, 300));
    await p.screenshot({ path: path.join(__dirname, 'frames', out), omitBackground: !!transparent });
  };
  await go('q=' + encodeURIComponent(Q), 'quote.png', true);
  await go('', 'empty.png');
  for (let i = 0; i < B.length; i++) await go('b=' + encodeURIComponent(B[i]), 'b' + i + '.png');
  await b.close();
})();

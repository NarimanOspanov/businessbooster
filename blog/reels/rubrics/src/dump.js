// node dump.js url… — видимый текст страниц в мобильном окне (для выбора строк подсветки)
const puppeteer = require('../../../../ent-ad/styles10/code/node_modules/puppeteer-core');
const CH = process.env.USERPROFILE + '/.cache/puppeteer/chrome/win64-134.0.6998.35/chrome-win64/chrome.exe';
(async () => { const b = await puppeteer.launch({ executablePath: CH, headless: 'new' });
  await Promise.all(process.argv.slice(2).map(async (u) => { const p = await b.newPage();
    await p.setViewport({ width: 432, height: 768, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
    await p.setUserAgent('Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1');
    try { await p.goto(u, { waitUntil: 'networkidle2', timeout: 60000 }); } catch (e) {}
    await new Promise((r) => setTimeout(r, 2500));
    const t = await p.evaluate(() => document.body.innerText.replace(/\n\s*\n+/g, '\n'));
    console.log('=====', u, '\n' + t.slice(0, +(process.env.N || 2200))); }));
  await b.close(); })();

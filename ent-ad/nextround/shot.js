const puppeteer = require('../styles10/code/node_modules/puppeteer-core');
const CH = process.env.USERPROFILE + '/.cache/puppeteer/chrome/win64-134.0.6998.35/chrome-win64/chrome.exe';
(async () => {
  const b = await puppeteer.launch({ executablePath: CH, headless: 'new' });
  const p = await b.newPage(); await p.setViewport({ width: 540, height: 460, deviceScaleFactor: 2 });
  await p.goto('https://next-round.me/app/companies.html', { waitUntil: 'networkidle0', timeout: 60000 });
  await new Promise(r => setTimeout(r, 1500));
  await p.screenshot({ path: 'fr/site0.png' });
  const H = await p.evaluate(() => document.documentElement.scrollHeight);
  console.log('H', H, await p.evaluate(() => document.body.innerText.slice(0, 1500)));
  await p.setViewport({ width: 540, height: Math.min(H, 4000), deviceScaleFactor: 2 });
  await p.screenshot({ path: 'fr/site_full.png' });
  await b.close();
})();

// «Правила конкурса ENT QUIZ» → rules_ent_quiz.pdf (+ rules_preview.png для проверки) (node shotpdf.js)
const path = require('path');
const puppeteer = require('../styles10/code/node_modules/puppeteer-core');
const CH = process.env.USERPROFILE + '/.cache/puppeteer/chrome/win64-134.0.6998.35/chrome-win64/chrome.exe';
(async () => {
  const b = await puppeteer.launch({ executablePath: CH, headless: 'new' });
  const p = await b.newPage(); await p.setViewport({ width: 794, height: 1123, deviceScaleFactor: 1.5 });
  await p.goto('file:///' + path.join(__dirname, 'rules_pdf.html').split(path.sep).join('/'), { waitUntil: 'networkidle0' });
  await new Promise((r) => setTimeout(r, 500));
  await p.pdf({ path: path.join(__dirname, 'rules_ent_quiz.pdf'), format: 'A4', printBackground: true, pageRanges: '1' });
  await p.emulateMediaType('print'); await p.screenshot({ path: path.join(__dirname, 'rules_preview.png'), fullPage: true });
  const n = await p.evaluate(() => document.documentElement.scrollHeight); console.log('height', n);
  await b.close();
})();

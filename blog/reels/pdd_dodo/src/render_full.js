// Полноэкранная визуализация ДОДО: top_full.html → кадры → tmp/full.mp4 (1080x1920, 30 fps). Тайминг, тема и окно лица — sc.json от build_full.py
const path = require('path'), fs = require('fs'), { execFileSync } = require('child_process');
const puppeteer = require('../../../../ent-ad/styles10/code/node_modules/puppeteer-core');
const CH = process.env.USERPROFILE + '/.cache/puppeteer/chrome/win64-134.0.6998.35/chrome-win64/chrome.exe';
const FF = require('../../../../node_modules/ffmpeg-static');
const url = (f) => 'file:///' + path.join(__dirname, f).split(path.sep).join('/');
(async () => {
  const s = JSON.parse(fs.readFileSync('sc.json', 'utf8'));
  const b = await puppeteer.launch({ executablePath: CH, headless: 'new' });
  const p = await b.newPage(); await p.setViewport({ width: 1080, height: 1920 });
  await p.goto(url('top_full.html'), { waitUntil: 'networkidle0' });
  await p.evaluate((s) => { window.SC = s.SC; window.setLang(s.LANG || 'ru'); window.setup(s);
    Object.keys(s.SC).filter((k) => document.querySelector('#' + k + ' .num')).forEach((k, i) => { document.querySelector('#' + k + ' .num').textContent = i + 1; }); }, s);
  fs.mkdirSync('tmp/ffr', { recursive: true }); for (const f of fs.readdirSync('tmp/ffr')) fs.unlinkSync('tmp/ffr/' + f);
  const N = Math.round(s.TOTAL * 30), only = process.env.ONLY ? +process.env.ONLY : 0;
  for (let i = 0; i < N; i++) {
    if (only && i % only) continue;
    await p.evaluate((t) => window.render(t), i / 30);
    await p.screenshot({ path: `tmp/ffr/${String(only ? i / only : i).padStart(5, '0')}.jpg`, type: 'jpeg', quality: 90 });
  }
  await b.close();
  if (!only) execFileSync(FF, ['-y', '-loglevel', 'error', '-framerate', '30', '-i', 'tmp/ffr/%05d.jpg', '-c:v', 'libx264', '-crf', '18', '-pix_fmt', 'yuv420p', 'tmp/full.mp4']);
  console.log('full ok', N);
})();

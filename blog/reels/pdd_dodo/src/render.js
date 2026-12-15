// Верх рилса ДОДО: top.html → кадры → tmp/top.mp4 (1080x740, 30 fps). Тайминг сцен — sc.json от build.py
const path = require('path'), fs = require('fs'), { execFileSync } = require('child_process');
const puppeteer = require('../../../../ent-ad/styles10/code/node_modules/puppeteer-core');
const CH = process.env.USERPROFILE + '/.cache/puppeteer/chrome/win64-134.0.6998.35/chrome-win64/chrome.exe';
const FF = require('../../../../node_modules/ffmpeg-static');
const url = (f) => 'file:///' + path.join(__dirname, f).split(path.sep).join('/');
(async () => {
  const b = await puppeteer.launch({ executablePath: CH, headless: 'new' });
  const p = await b.newPage(); await p.setViewport({ width: 1080, height: 740 });
  await p.goto(url(process.env.TOP || 'top.html'), { waitUntil: 'networkidle0' });
  const s = JSON.parse(fs.readFileSync('sc.json', 'utf8'));
  await p.evaluate((s) => { window.SC = s.SC; window.setLang(s.LANG || 'ru'); Object.keys(s.SC).filter((k) => document.querySelector('#' + k + ' .num')).forEach((k, i) => { document.querySelector('#' + k + ' .num').textContent = i + 1; }); }, s);
  fs.mkdirSync('tmp/fr', { recursive: true }); for (const f of fs.readdirSync('tmp/fr')) fs.unlinkSync('tmp/fr/' + f);
  const N = Math.round(s.TOTAL * 30);
  for (let i = 0; i < N; i++) { await p.evaluate((t) => window.render(t), i / 30); await p.screenshot({ path: `tmp/fr/${String(i).padStart(5, '0')}.jpg`, type: 'jpeg', quality: 92 }); }
  await b.close();
  execFileSync(FF, ['-y', '-loglevel', 'error', '-framerate', '30', '-i', 'tmp/fr/%05d.jpg', '-c:v', 'libx264', '-crf', '18', '-pix_fmt', 'yuv420p', 'tmp/top.mp4']);
  console.log('top ok', N);
})();

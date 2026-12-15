// Верх рилса СТАЖ: top_stj.html → кадры → tmp/top.mp4 (1080x1920, 30 fps). Тайминг сцен и номера шагов — sc.json от build.py
const path = require('path'), fs = require('fs'), { execFileSync } = require('child_process');
const puppeteer = require('../../../../ent-ad/styles10/code/node_modules/puppeteer-core');
const CH = process.env.USERPROFILE + '/.cache/puppeteer/chrome/win64-134.0.6998.35/chrome-win64/chrome.exe';
const FF = require('../../../../node_modules/ffmpeg-static');
const T = process.env.T || 'tmp';
const url = (f) => 'file:///' + path.join(__dirname, f).split(path.sep).join('/');
(async () => {
  const b = await puppeteer.launch({ executablePath: CH, headless: 'new' });
  const p = await b.newPage(); await p.setViewport({ width: 1080, height: 1920 });
  await p.goto(url(process.env.TOP || 'top_stj.html'), { waitUntil: 'networkidle0' });
  const s = JSON.parse(fs.readFileSync(T + '/sc.json', 'utf8'));
  await p.evaluate((s) => { window.SC = s.SC; window.setLang(s.LANG || 'ru'); for (const [k, n] of Object.entries(s.NUM || {})) { const e = document.querySelector('#' + k + ' .num'); if (e) e.textContent = n; } }, s);
  fs.mkdirSync(T + '/fr', { recursive: true }); for (const f of fs.readdirSync(T + '/fr')) fs.unlinkSync(T + '/fr/' + f);
  const N = Math.round(s.TOTAL * 30);
  for (let i = 0; i < N; i++) { await p.evaluate((t) => window.render(t), i / 30); await p.screenshot({ path: `${T}/fr/${String(i).padStart(5, '0')}.jpg`, type: 'jpeg', quality: 92 }); }
  await b.close();
  execFileSync(FF, ['-y', '-loglevel', 'error', '-framerate', '30', '-i', T + '/fr/%05d.jpg', '-c:v', 'libx264', '-crf', '18', '-pix_fmt', 'yuv420p', T + '/top.mp4']);
  console.log('top ok', N);
})();

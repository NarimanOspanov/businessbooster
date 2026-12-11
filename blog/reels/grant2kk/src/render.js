// Верх рилса «Гранты — коротко»: top.html → tmp/top.mp4 (1080x740, 30 fps) по T из tmp/t.json. node render.js
const path = require('path'), fs = require('fs'), { execFileSync } = require('child_process');
const puppeteer = require('../../../../ent-ad/styles10/code/node_modules/puppeteer-core');
const CH = process.env.USERPROFILE + '/.cache/puppeteer/chrome/win64-134.0.6998.35/chrome-win64/chrome.exe';
const FF = require('../../../../node_modules/ffmpeg-static');
(async () => {
  const j = JSON.parse(fs.readFileSync('tmp/t.json', 'utf8')), names = JSON.parse(fs.readFileSync('names.json', 'utf8'));
  const b = await puppeteer.launch({ executablePath: CH, headless: 'new' });
  const p = await b.newPage(); await p.setViewport({ width: 1080, height: 740 });
  await p.goto('file:///' + path.resolve('top.html').split(path.sep).join('/'), { waitUntil: 'networkidle0' });
  await p.evaluate((T, n) => { window.T = T; window.NAMES = n; }, j.T, names);
  fs.mkdirSync('tmp/fr', { recursive: true }); for (const f of fs.readdirSync('tmp/fr')) fs.unlinkSync('tmp/fr/' + f);
  const N = Math.round(j.TOTAL * 30);
  for (let i = 0; i < N; i++) { await p.evaluate((t) => window.render(t), i / 30); await p.screenshot({ path: `tmp/fr/${String(i).padStart(5, '0')}.jpg`, type: 'jpeg', quality: 92 }); }
  await b.close();
  execFileSync(FF, ['-y', '-loglevel', 'error', '-framerate', '30', '-i', 'tmp/fr/%05d.jpg', '-c:v', 'libx264', '-crf', '18', '-pix_fmt', 'yuv420p', 'tmp/top.mp4']);
  console.log('ok', N);
})();

// Верхняя половина рилса «Pinduoduo + Claude»: top.html → кадры → tmp/top.mp4 (1080x740, 30 fps). node render.js
const path = require('path'), fs = require('fs'), { execFileSync } = require('child_process');
const puppeteer = require('../../../../ent-ad/styles10/code/node_modules/puppeteer-core');
const CH = process.env.USERPROFILE + '/.cache/puppeteer/chrome/win64-134.0.6998.35/chrome-win64/chrome.exe';
const FF = require('../../../../node_modules/ffmpeg-static');
const url = (f) => 'file:///' + path.join(__dirname, f).split(path.sep).join('/');
(async () => {
  const b = await puppeteer.launch({ executablePath: CH, headless: 'new' });
  const g = await b.newPage(); await g.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'light' }]); await g.setViewport({ width: 540, height: 1000, deviceScaleFactor: 2 });
  await g.goto(url('../../../../pinduoduo/index.html'), { waitUntil: 'networkidle0' }); await new Promise((r) => setTimeout(r, 400));
  await g.screenshot({ path: path.join(__dirname, 'guide.png') });
  const p = await b.newPage(); await p.setViewport({ width: 1080, height: 740 });
  await p.goto(url('top_kk.html'), { waitUntil: 'networkidle0' });
  if (fs.existsSync('sc_kk.json')) await p.evaluate((s) => { window.SC = s.SC; window.TOTAL = s.TOTAL; }, JSON.parse(fs.readFileSync('sc_kk.json', 'utf8')));
  const total = await p.evaluate(() => window.TOTAL); fs.mkdirSync('tmp/frk', { recursive: true });
  for (const f of fs.readdirSync('tmp/frk')) fs.unlinkSync('tmp/frk/' + f);
  const N = Math.round(total * 30);
  for (let i = 0; i < N; i++) { await p.evaluate((t) => window.render(t), i / 30); await p.screenshot({ path: `tmp/frk/${String(i).padStart(5, '0')}.jpg`, type: 'jpeg', quality: 92 }); }
  await b.close();
  execFileSync(FF, ['-y', '-loglevel', 'error', '-framerate', '30', '-i', 'tmp/frk/%05d.jpg', '-c:v', 'libx264', '-crf', '18', '-pix_fmt', 'yuv420p', 'tmp/top_kk.mp4']);
  console.log('ok', N);
})();

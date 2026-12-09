// Варианты рилса «Промпты :» для пробных рилсов: другая цитата + другой кусок IMG_2903 в первые 7.5 с,
// вторая часть (чат-пузыри) и звук — из prompts_ru.mp4. Внизу полоска ключевых слов. node trial.js → trial/pr_t{B,C,D}.mp4
const path = require('path'), fs = require('fs'), { execFileSync } = require('child_process');
const puppeteer = require('../styles10/code/node_modules/puppeteer-core');
const FF = 'C:/Users/nariman_ospanov/Downloads/bbooster/node_modules/ffmpeg-static/ffmpeg.exe';
const CH = process.env.USERPROFILE + '/.cache/puppeteer/chrome/win64-134.0.6998.35/chrome-win64/chrome.exe';
const SRC = path.join(process.env.USERPROFILE, 'Downloads/IMG_2903.mp4'), CUT = 7.5;
const KEYS = 'промпты · нейросети · ИИ · ChatGPT · Claude · IT юмор · программист · айтишник · работа в IT · AI';
const V = {
  B: [3.8, '“Ты же программист.<br>Скинь промпты, которыми<br>сам пользуешься”'],
  C: [2.0, '“Как ты так быстро<br>всё делаешь с ИИ?<br>Какие промпты пишешь?”'],
  D: [0.0, '“Покажи, как ты<br>общаешься с нейросетью<br>на работе”'],
};
(async () => {
  fs.mkdirSync(path.join(__dirname, 'trial'), { recursive: true });
  const b = await puppeteer.launch({ executablePath: CH, headless: 'new' });
  const p = await b.newPage(); await p.setViewport({ width: 1080, height: 1920 });
  const url = 'file:///' + path.join(__dirname, 'frame.html').split(path.sep).join('/');
  for (const [k, [, q]] of Object.entries(V)) {
    await p.goto(url + '?q=' + encodeURIComponent(q), { waitUntil: 'networkidle0' }); await new Promise((r) => setTimeout(r, 300));
    await p.screenshot({ path: path.join(__dirname, 'trial', 'q' + k + '.png'), omitBackground: true });
  }
  // полоска ключей — прозрачный PNG
  await p.setContent('<body style="margin:0;background:transparent"><div style="position:absolute;bottom:40px;left:30px;right:30px;text-align:center;color:rgba(255,255,255,.45);font:30px Arial;text-shadow:0 0 3px #000">' + KEYS + '</div></body>');
  await p.screenshot({ path: path.join(__dirname, 'trial', 'keys.png'), omitBackground: true });
  await b.close();
  for (const [k, [off]] of Object.entries(V)) {
    const fc = `[0:v]trim=${off}:${off + CUT},setpts=PTS-STARTPTS,scale=1080:-2,crop=1080:1920,fps=30,setsar=1[a0];[a0][2:v]overlay=0:0:shortest=1[a];` +
      `[1:v]trim=${CUT},setpts=PTS-STARTPTS,setsar=1[b];[a][b]concat=n=2:v=1:a=0[c];[c][3:v]overlay=0:0:shortest=1,format=yuv420p[v]`;
    execFileSync(FF, ['-hide_banner', '-loglevel', 'error', '-y', '-i', SRC, '-i', 'prompts_ru.mp4', '-loop', '1', '-i', `trial/q${k}.png`, '-loop', '1', '-i', 'trial/keys.png',
      '-filter_complex', fc, '-map', '[v]', '-map', '1:a', '-shortest', '-c:v', 'libx264', '-preset', 'medium', '-crf', '20', '-c:a', 'aac', '-b:a', '128k',
      '-map_metadata', '-1', '-movflags', '+faststart', `trial/pr_t${k}.mp4`], { cwd: __dirname, stdio: 'inherit' });
    console.log('ok', k);
  }
})();

// 19.12.2026: верх сплита «карточками» как в хите Outreachy F (85K) — вместо записи сайта. node cards.js <T> → <T>/web.mp4 (1080×1000)
// rec.json: scenes [{t, note, cta?}], TOTAL, CTA {big, small}, TAG
const fs = require('fs'), path = require('path'), { execFileSync } = require('child_process');
const puppeteer = require('../../../../ent-ad/styles10/code/node_modules/puppeteer-core');
const CH = process.env.USERPROFILE + '/.cache/puppeteer/chrome/win64-134.0.6998.35/chrome-win64/chrome.exe';
const FF = require('../../../../node_modules/ffmpeg-static');
const T = process.argv[2]; const R = JSON.parse(fs.readFileSync(T + '/rec.json', 'utf8'));
const esc = (s) => String(s || '').replace(/[<>&]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' }[c]));
const split = (note) => { const m = /^(\p{Extended_Pictographic}(?:\uFE0F|\u200D\p{Extended_Pictographic})*\s*)?(.*)$/u.exec(note || ''); return [(m[1] || '').trim(), m[2]]; };
const scenes = R.scenes.map((s, i) => {
  if (s.cta) return `<div class="sc cta" id="s${i}"><div class="in"><div class="big">${R.CTA.big}</div><div class="sub">${esc(R.CTA.small)}</div></div></div>`;
  const [em, tx] = split(s.note); const [a, b] = tx.split(/\s+[—:·]\s+|:\s+/);
  return `<div class="sc" id="s${i}"><div class="in"><div class="em">${em}</div><div class="h">${esc(a)}</div>${b ? `<div class="sub">${esc(b)}</div>` : ''}</div></div>`;
}).join('');
const html = `<!doctype html><html><head><meta charset="utf-8"><style>
*{box-sizing:border-box;margin:0}html,body{width:1080px;height:1000px;overflow:hidden;font-family:"Segoe UI",Arial,sans-serif;background:#f3f1ff;color:#17153a}
.tag{position:absolute;top:44px;left:50%;transform:translateX(-50%);background:#5b4bff;color:#fff;font-weight:800;font-size:36px;border-radius:40px;padding:10px 34px;white-space:nowrap;z-index:3}
.sc{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;opacity:0;padding:130px 50px 50px}
.in{background:#fff;border-radius:48px;box-shadow:0 22px 50px rgba(91,75,255,.18);padding:50px 50px;text-align:center;width:980px;min-height:640px;display:flex;flex-direction:column;justify-content:center}
.em{font-size:170px;line-height:1.1;margin-bottom:10px}
.h{font-size:100px;font-weight:900;line-height:1.08;letter-spacing:-1px}
.sub{font-size:60px;font-weight:700;color:#5b4bff;margin-top:20px;line-height:1.2}
.cta .in{background:#5b4bff;color:#fff}.cta .big{font-size:104px;font-weight:900;line-height:1.1}.cta .big i{font-style:normal;background:#ffd43b;color:#17153a;border-radius:16px;padding:0 16px}.cta .sub{color:#e6e3ff}
.bar{position:absolute;left:0;bottom:0;height:12px;background:#5b4bff}
</style></head><body><div class="tag">${esc(R.TAG || '')}</div>${scenes}<div class="bar" id="bar"></div></body></html>`;
fs.writeFileSync(T + '/cards.html', html);
(async () => {
  const b = await puppeteer.launch({ executablePath: CH, headless: 'new' }); const p = await b.newPage();
  await p.setViewport({ width: 1080, height: 1000 }); await p.goto('file:///' + path.resolve(T + '/cards.html').split(path.sep).join('/'));
  const ts = R.scenes.map((s) => s.t);
  await p.evaluate((ts, TOTAL) => { window.render = (t) => { let k = 0; ts.forEach((x, i) => { if (t >= x) k = i; });
    ts.forEach((x, i) => { const e = document.getElementById('s' + i); if (i !== k) { e.style.opacity = 0; return; }
      const a = Math.min(1, (t - x) / 0.28), ez = 1 - Math.pow(1 - a, 3); e.style.opacity = 0.35 + 0.65 * ez; e.firstChild.style.transform = `translateY(${(1 - ez) * 60}px) scale(${0.92 + 0.08 * ez})`; });
    document.getElementById('bar').style.width = (t / TOTAL * 100) + '%'; }; }, ts, R.TOTAL);
  fs.mkdirSync(T + '/cf', { recursive: true }); for (const f of fs.readdirSync(T + '/cf')) fs.unlinkSync(T + '/cf/' + f);
  const N = Math.ceil(R.TOTAL * 30);
  for (let i = 0; i < N; i++) { await p.evaluate((t) => window.render(t), i / 30); await p.screenshot({ path: `${T}/cf/${String(i).padStart(5, '0')}.jpg`, type: 'jpeg', quality: 90 }); }
  await b.close();
  execFileSync(FF, ['-y', '-loglevel', 'error', '-framerate', '30', '-i', T + '/cf/%05d.jpg', '-c:v', 'libx264', '-crf', '18', '-pix_fmt', 'yuv420p', T + '/web.mp4']);
  console.log('cards ok', N);
})();

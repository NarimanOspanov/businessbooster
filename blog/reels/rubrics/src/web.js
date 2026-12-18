// Рубрики (18.12.2026): «запись экрана» любых сайтов для рилсов — кадр за кадром через puppeteer.
// Адресная строка, плавное пролистывание к нужной строке, жёлтый маркер, наезд, русская плашка, финальная плашка CTA.
// node web.js <T>  — читает <T>/rec.json, пишет <T>/web.mp4
// rec.json: { W, H (CSS px; ×2.5 = пиксели видео), NOTE: 'bottom'|'top'|число px от низа, TOTAL, CTA:{big,small},
//             scenes:[{ t, url, marks:[текст], focus?, z?, note?, cta? }] }
const fs = require('fs'), { execFileSync } = require('child_process');
const puppeteer = require('../../../../ent-ad/styles10/code/node_modules/puppeteer-core');
const CH = process.env.USERPROFILE + '/.cache/puppeteer/chrome/win64-134.0.6998.35/chrome-win64/chrome.exe';
const FF = require('../../../../node_modules/ffmpeg-static');
const DSF = 2.5, BAR = 34;
const T = process.argv[2]; const R = JSON.parse(fs.readFileSync(T + '/rec.json', 'utf8'));
const W = R.W, H = R.H, FY = R.FOCUSY || BAR + (H - BAR) / 2;
const notePos = R.NOTE === 'top' ? `top:${BAR + 10}px` : typeof R.NOTE === 'number' ? `bottom:${R.NOTE}px` : 'bottom:12px';
const CSS = `
 html,body{overflow:hidden!important;scroll-behavior:auto!important}
 #cam{transform-origin:0 0;will-change:transform}
 mark.hl{color:inherit;background:linear-gradient(#ffe14d,#ffe14d) no-repeat 0 0/var(--p,0%) 100%;box-decoration-break:clone;-webkit-box-decoration-break:clone;padding:0 2px;border-radius:3px}
 #bar{position:fixed;left:0;top:0;width:100%;height:${BAR}px;background:#f1f3f4;border-bottom:1px solid #d6d9dc;z-index:2147483646;display:flex;align-items:center;justify-content:center}
 #bar div{background:#fff;border-radius:14px;height:24px;width:86%;display:flex;align-items:center;padding:0 10px;box-sizing:border-box;font:500 13px "Segoe UI",Arial,sans-serif;color:#202124;white-space:nowrap;overflow:hidden}
 #bar span{color:#5f6368;margin-right:6px}
 #note{position:fixed;left:50%;${notePos};transform:translateX(-50%);max-width:92%;z-index:2147483646;background:#14171f;color:#fff;font:700 16px/1.25 "Segoe UI",Arial,sans-serif;padding:8px 13px;border-radius:10px;text-align:center;box-shadow:0 4px 14px rgba(0,0,0,.25);opacity:0}
 #cta{position:fixed;inset:${BAR}px 0 0 0;z-index:2147483645;display:flex;flex-direction:column;align-items:center;justify-content:center;background:rgba(10,12,20,.9);opacity:0;color:#fff;font-family:"Segoe UI",Arial,sans-serif;text-align:center;padding:0 16px}
 #cta b{font-size:36px;line-height:1.12;font-weight:800}#cta b i{font-style:normal;background:#ffe14d;color:#111;padding:0 8px;border-radius:8px}
 #cta p{font-size:17px;margin:14px 0 0;opacity:.9}`;
const ease = (x) => (x <= 0 ? 0 : x >= 1 ? 1 : x < .5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) / 2);
(async () => {
  const b = await puppeteer.launch({ executablePath: CH, headless: 'new', args: ['--lang=ru-RU'] });
  const urls = [...new Set(R.scenes.map((s) => s.url))], P = {};
  for (const u of urls) {
    const p = await b.newPage(); await p.setViewport({ width: W, height: H, deviceScaleFactor: DSF, isMobile: true, hasTouch: true });
    await p.setUserAgent('Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1');
    // Cookie-баннеры, которые подгружаются после очистки (OneTrust у Всемирного банка и т.п.), — не грузим их скрипты.
    await p.setRequestInterception(true);
    p.on('request', (r) => (/onetrust|cookielaw|cookiebot|trustarc|consensu|usercentrics|didomi|quantcast/i.test(r.url()) ? r.abort() : r.continue()));
    console.log('open', u); await p.goto(u, { waitUntil: 'networkidle2', timeout: 90000 }).catch(() => p.goto(u, { waitUntil: 'domcontentloaded', timeout: 90000 }));
    await new Promise((r) => setTimeout(r, 2500));
    const want = [...new Set(R.scenes.filter((s) => s.url === u).flatMap((s) => [...(s.marks || []), s.focus].filter(Boolean)))];
    const pos = await p.evaluate((want, CSS, BAR, CTA) => {
      // убрать баннеры куки, липкие шапки и всплывашки — они закрывают текст при пролистывании
      for (const e of document.querySelectorAll('body *')) { const cs = getComputedStyle(e); if ((cs.position === 'fixed' || cs.position === 'sticky') && e.innerText.length < 400) e.remove(); }
      for (const e of document.querySelectorAll('[id*="cookie" i],[class*="cookie" i],[class*="consent" i],[id*="consent" i]')) if (e.innerText.length < 400) e.remove(); for (const e of document.querySelectorAll('#onetrust-consent-sdk,#onetrust-banner-sdk,.onetrust-pc-dark-filter')) e.remove();
      const st = document.createElement('style'); st.textContent = CSS; document.head.appendChild(st);
      const cam = document.createElement('div'); cam.id = 'cam'; while (document.body.firstChild) cam.appendChild(document.body.firstChild); document.body.appendChild(cam);
      cam.style.paddingTop = BAR + 'px'; document.body.style.margin = '0';
      const host = location.hostname.replace(/^www\./, '') + (location.pathname.length > 1 ? location.pathname.replace(/\/$/, '') : '');
      document.body.insertAdjacentHTML('beforeend', '<div id="bar"><div><span>🔒</span>' + host + '</div></div><div id="note"></div><div id="cta"><b>' + (CTA ? CTA.big : '') + '</b><p>' + (CTA ? CTA.small : '') + '</p></div>');
      window.scrollTo(0, 0);
      const out = {};
      for (const s of want) {
        const w = document.createTreeWalker(cam, NodeFilter.SHOW_TEXT); let n, done = false;
        while (!done && (n = w.nextNode())) {
          const rx = new RegExp(s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '[\\s\\u00a0]+'));
          const mm = rx.exec(n.data); if (!mm) continue;
          const r = document.createRange(); r.setStart(n, mm.index); r.setEnd(n, mm.index + mm[0].length);
          if (r.getBoundingClientRect().height === 0) continue;
          const m = document.createElement('mark'); m.className = 'hl'; r.surroundContents(m);
          const rs = [...m.getClientRects()]; const x0 = Math.min(...rs.map((q) => q.left)), x1 = Math.max(...rs.map((q) => q.right)), y0 = Math.min(...rs.map((q) => q.top)), y1 = Math.max(...rs.map((q) => q.bottom));
          m.dataset.k = s; out[s] = { x: (x0 + x1) / 2, y: (y0 + y1) / 2 + window.scrollY, w: x1 - x0, h: y1 - y0 }; done = true;
        }
        if (!done) out[s] = null;
      }
      window.setCam = (cx, cy, z, H, W, FY) => { const tx = W / 2 - cx * z, ty = FY - cy * z; cam.style.transform = `translate(${tx}px,${ty}px) scale(${z})`; };
      window.setMarks = (o) => { for (const m of document.querySelectorAll('mark.hl')) m.style.setProperty('--p', ((o[m.dataset.k] || 0) * 100).toFixed(1) + '%'); };
      window.setNote = (txt, a) => { const e = document.getElementById('note'); if (e.textContent !== txt) e.textContent = txt; e.style.opacity = a; e.style.transform = `translateX(-50%) translateY(${(1 - a) * 10}px)`; };
      window.setCta = (a) => { const e = document.getElementById('cta'); e.style.opacity = a; e.firstChild.style.transform = `scale(${0.85 + 0.15 * a})`; };
      return out;
    }, want, CSS, BAR, R.CTA || null);
    const miss = want.filter((s) => !pos[s]); if (miss.length) throw new Error(u + ': не найдено ' + JSON.stringify(miss));
    P[u] = { p, pos }; console.log('marked', u, Object.keys(pos).length);
  }
  const cam = (sc, z) => {
    const pos = P[sc.url].pos, ks = sc.focus ? [sc.focus] : (sc.marks || []);
    if (!ks.length) return { cx: W / 2, cy: FY / z, z };
    const pts = ks.map((k) => pos[k]); let cy = (Math.min(...pts.map((q) => q.y - q.h / 2)) + Math.max(...pts.map((q) => q.y + q.h / 2))) / 2;
    let cx = W / 2; if (z > 1) { const x = pts.reduce((a, q) => a + q.x, 0) / pts.length; cx = Math.min(W - W / (2 * z), Math.max(W / (2 * z), x)); }
    cy = Math.max(cy, FY / z); return { cx, cy, z };
  };
  const S = R.scenes.map((s) => ({ ...s, z: s.z || 1 }));
  S.forEach((s, i) => { s.end = i + 1 < S.length ? S[i + 1].t : R.TOTAL; s.c0 = cam(s, s.z); });
  fs.mkdirSync(T + '/web', { recursive: true }); for (const f of fs.readdirSync(T + '/web')) fs.unlinkSync(T + '/web/' + f);
  let front = null; const N = Math.round(R.TOTAL * 30), seen = {};
  for (let i = 0; i < N; i++) {
    const t = i / 30; let k = S.findIndex((s) => t < s.end); if (k < 0) k = S.length - 1;
    const s = S[k], pv = S[k - 1], d = t - s.t;
    const drift = 1 + 0.05 * ease(Math.min(1, Math.max(0, d - 0.5) / Math.max(1, s.end - s.t - 0.5)));
    let c = { ...s.c0, z: s.z * drift };
    if (pv && pv.url === s.url && d < 0.55) {
      const e = ease(d / 0.55), a = { ...pv.c0, z: pv.z * 1.05 };
      c = { cx: a.cx + (c.cx - a.cx) * e, cy: a.cy + (c.cy - a.cy) * e, z: a.z + (c.z - a.z) * e };
    } else if (!pv || pv.url !== s.url) { const e = ease(Math.min(1, d / 0.7)); c.cy = c.cy + (1 - e) * 90; }
    c.cy = Math.max(c.cy, FY / c.z);
    const o = (seen[s.url] = seen[s.url] || {});
    for (const m of s.marks || []) o[m] = Math.max(o[m] || 0, ease((d - 0.45) / 0.55));
    const pg = P[s.url].p; if (front !== pg) { await pg.bringToFront(); front = pg; }
    await pg.evaluate((c, o, note, na, ca, H, W, FY) => { setCam(c.cx, c.cy, c.z, H, W, FY); setMarks(o); setNote(note, na); setCta(ca); },
      c, o, s.note || '', s.note ? Math.min(1, Math.max(0, (d - 0.6) / 0.3)) : 0, s.cta ? Math.min(1, d / 0.35) : 0, H, W, FY);
    if (i % 300 === 0) console.log('frame', i, '/', N);
    await pg.screenshot({ path: `${T}/web/${String(i).padStart(5, '0')}.jpg`, type: 'jpeg', quality: 90 });
  }
  await b.close();
  execFileSync(FF, ['-y', '-loglevel', 'error', '-framerate', '30', '-i', T + '/web/%05d.jpg', '-c:v', 'libx264', '-crf', '17', '-pix_fmt', 'yuv420p', T + '/web.mp4']);
  console.log('web ok', N);
})().catch((e) => { console.error(e); process.exit(1); });

// СТАЖ, третья волна: «запись экрана» сайта outreachy.org для верхней половины рилса (1080×1000, 30 fps).
// Кадр за кадром: камера (пролистывание + наезд) к нужной строке, жёлтый маркер, русская плашка-пояснение, адресная строка.
// node rec.js <T>   — читает <T>/rec.json {scenes:[{t,key,z?}], TOTAL}, пишет <T>/top.mp4
const fs = require('fs'), { execFileSync } = require('child_process');
const puppeteer = require('../../../../../ent-ad/styles10/code/node_modules/puppeteer-core');
const CH = process.env.USERPROFILE + '/.cache/puppeteer/chrome/win64-134.0.6998.35/chrome-win64/chrome.exe';
const FF = require('../../../../../node_modules/ffmpeg-static');
const W = 432, H = 400, DSF = 2.5, BAR = 34;   // CSS px; 432×400 @2.5 = 1080×1000
const PAGES = { home: 'https://www.outreachy.org/', el: 'https://www.outreachy.org/apply/eligibility/' };
// сцены: страница, что подсветить, наезд, плашка по-русски
const LIB = {
  top:    { page: 'home', marks: ['internships in open source'], z: 1.0, note: 'Outreachy — стажировки в open source' },
  paid:   { page: 'home', marks: ['$7,000 USD total internship stipend'], z: 1.45, note: '💵 $7 000 за всю стажировку' },
  remote: { page: 'home', marks: ['both interns and mentors work remotely', 'internships run May to August, or December to March'], z: 1.0, note: '🌍 удалённо · 3 месяца · ментор' },
  nocode: { page: 'home', marks: ['documentation, graphical design', 'user advocacy, event planning'], z: 1.05, note: '🎨 не только код: дизайн, документация, сообщество' },
  who:    { page: 'home', marks: ['discrimination in the technology industry of their country'], z: 1.05, note: 'для тех, кому сложнее попасть в IT в своей стране' },
  twice:  { page: 'home', marks: ['May 2026 internships', 'December 2026 internships'], z: 1.0, focus: 'May 2026 internships', note: '📅 набор два раза в год' },
  dates:  { page: 'home', marks: ['February 6 to February 13, 2026'], z: 1.12, note: '✍️ заявки — в начале февраля, окно короткое' },
  world:  { page: 'el', marks: ['Outreachy is open to applicants around the world.'], z: 1.1, note: '🌍 подать можно из любой страны' },
  rules:  { page: 'el', marks: ['You must be 18 years of age or older', 'Outreachy interns work 30 hours per week'], z: 1.0, note: '18+ · 30 часов в неделю · 3 месяца' },
  cta:    { page: 'home', marks: [], z: 1.0, focus: 'internships in open source', cta: true },
};
const CSS = `
 html,body{overflow:hidden!important;scroll-behavior:auto!important}
 #cam{transform-origin:0 0;will-change:transform}
 mark.hl{color:inherit;background:linear-gradient(#ffe14d,#ffe14d) no-repeat 0 0/var(--p,0%) 100%;box-decoration-break:clone;-webkit-box-decoration-break:clone;padding:0 2px;border-radius:3px}
 #bar{position:fixed;left:0;top:0;width:100%;height:${BAR}px;background:#f1f3f4;border-bottom:1px solid #d6d9dc;z-index:99999;display:flex;align-items:center;justify-content:center}
 #bar div{background:#fff;border-radius:14px;height:24px;width:86%;display:flex;align-items:center;padding:0 10px;box-sizing:border-box;font:500 13px "Segoe UI",Arial,sans-serif;color:#202124}
 #bar span{color:#5f6368;margin-right:6px}
 #note{position:fixed;left:50%;bottom:12px;transform:translateX(-50%);max-width:92%;z-index:99999;background:#14171f;color:#fff;font:700 15px/1.25 "Segoe UI",Arial,sans-serif;padding:7px 12px;border-radius:10px;text-align:center;box-shadow:0 4px 14px rgba(0,0,0,.25);opacity:0}
 #cta{position:fixed;inset:${BAR}px 0 0 0;z-index:99998;display:flex;flex-direction:column;align-items:center;justify-content:center;background:rgba(10,12,20,.88);opacity:0;color:#fff;font-family:"Segoe UI",Arial,sans-serif;text-align:center}
 #cta b{font-size:38px;line-height:1.1;font-weight:800}#cta b i{font-style:normal;background:#ffe14d;color:#111;padding:0 8px;border-radius:8px}
 #cta p{font-size:17px;margin:14px 0 0;opacity:.9}`;
const T = process.argv[2]; const R = JSON.parse(fs.readFileSync(T + '/rec.json', 'utf8'));
const ease = (x) => (x <= 0 ? 0 : x >= 1 ? 1 : x < .5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) / 2);
(async () => {
  const b = await puppeteer.launch({ executablePath: CH, headless: 'new' });
  const P = {};
  for (const [k, u] of Object.entries(PAGES)) {
    if (!R.scenes.some((s) => LIB[s.key].page === k)) continue;
    const p = await b.newPage(); await p.setViewport({ width: W, height: H, deviceScaleFactor: DSF, isMobile: true, hasTouch: true });
    console.log('open', u); await p.goto(u, { waitUntil: 'domcontentloaded', timeout: 90000 }); await new Promise((r) => setTimeout(r, 3000)); console.log('loaded', k);
    const want = [...new Set(R.scenes.filter((s) => LIB[s.key].page === k).flatMap((s) => [...LIB[s.key].marks, LIB[s.key].focus].filter(Boolean)))];
    const pos = await p.evaluate((want, CSS, BAR) => {
      const st = document.createElement('style'); st.textContent = CSS; document.head.appendChild(st);
      const cam = document.createElement('div'); cam.id = 'cam'; while (document.body.firstChild) cam.appendChild(document.body.firstChild); document.body.appendChild(cam);
      cam.style.paddingTop = BAR + 'px';
      document.body.insertAdjacentHTML('beforeend', '<div id="bar"><div><span>🔒</span>outreachy.org' + (location.pathname.length > 1 ? location.pathname.replace(/\/$/, '') : '') + '</div></div><div id="note"></div><div id="cta"><b>Напиши <i>«СТАЖ»</i><br>в директ</b><p>пришлю ссылки и что подготовить заранее</p></div>');
      window.scrollTo(0, 0);
      const out = {};
      for (const s of want) {
        const w = document.createTreeWalker(cam, NodeFilter.SHOW_TEXT); let n, done = false;
        while (!done && (n = w.nextNode())) {
          const j = n.data.indexOf(s); if (j < 0) continue;
          const r = document.createRange(); r.setStart(n, j); r.setEnd(n, j + s.length);
          if (r.getBoundingClientRect().height === 0) continue;
          const m = document.createElement('mark'); m.className = 'hl'; r.surroundContents(m);
          const rs = [...m.getClientRects()]; const x0 = Math.min(...rs.map((q) => q.left)), x1 = Math.max(...rs.map((q) => q.right)), y0 = Math.min(...rs.map((q) => q.top)), y1 = Math.max(...rs.map((q) => q.bottom));
          m.dataset.k = s; out[s] = { x: (x0 + x1) / 2, y: (y0 + y1) / 2, w: x1 - x0, h: y1 - y0 }; done = true;
        }
        if (!done) out[s] = null;
      }
      window.setCam = (cx, cy, z, H, W, BAR) => { const tx = W / 2 - cx * z, ty = BAR + (H - BAR) / 2 - cy * z; cam.style.transform = `translate(${tx}px,${ty}px) scale(${z})`; };
      window.setMarks = (o) => { for (const m of document.querySelectorAll('mark.hl')) m.style.setProperty('--p', ((o[m.dataset.k] || 0) * 100).toFixed(1) + '%'); };
      window.setNote = (txt, a) => { const e = document.getElementById('note'); if (e.textContent !== txt) e.textContent = txt; e.style.opacity = a; e.style.transform = `translateX(-50%) translateY(${(1 - a) * 10}px)`; };
      window.setCta = (a) => { const e = document.getElementById('cta'); e.style.opacity = a; e.firstChild.style.transform = `scale(${0.85 + 0.15 * a})`; };
      return out;
    }, want, CSS, BAR);
    for (const s of want) if (!pos[s]) throw new Error(k + ': не найдено «' + s + '»');
    P[k] = { p, pos }; console.log('marked', k, JSON.stringify(pos));
  }
  // камера сцены: центр подсветок, по x — с учётом наезда, по y — чтобы не уехать выше начала страницы
  const cam = (sc, z) => {
    const L = LIB[sc.key], pos = P[L.page].pos, ks = L.focus ? [L.focus] : L.marks;
    const pts = ks.map((k) => pos[k]); let cy = (Math.min(...pts.map((q) => q.y - q.h / 2)) + Math.max(...pts.map((q) => q.y + q.h / 2))) / 2;
    let cx = W / 2; if (z > 1) { const x = pts.reduce((a, q) => a + q.x, 0) / pts.length; cx = Math.min(W - W / (2 * z), Math.max(W / (2 * z), x)); }
    cy = Math.max(cy, (H - BAR) / (2 * z) + BAR); return { cx, cy, z, page: L.page };
  };
  const S = R.scenes.map((s) => ({ ...s, ...LIB[s.key], z: s.z || LIB[s.key].z }));
  S.forEach((s, i) => { s.end = i + 1 < S.length ? S[i + 1].t : R.TOTAL; s.c0 = cam(s, s.z); });
  fs.mkdirSync(T + '/top', { recursive: true }); for (const f of fs.readdirSync(T + '/top')) fs.unlinkSync(T + '/top/' + f);
  let front = null; const N = Math.round(R.TOTAL * 30), seen = { home: {}, el: {} };
  for (let i = 0; i < N; i++) {
    const t = i / 30; let k = S.findIndex((s) => t < s.end); if (k < 0) k = S.length - 1;
    const s = S[k], pv = S[k - 1], d = t - s.t;
    const drift = 1 + 0.05 * ease(Math.min(1, Math.max(0, d - 0.5) / Math.max(1, s.end - s.t - 0.5)));
    let c = { ...s.c0, z: s.z * drift };
    if (pv && pv.page === s.page && d < 0.55) {   // пролистывание от прошлой сцены
      const e = ease(d / 0.55), a = { ...pv.c0, z: pv.z * 1.05 };
      c = { cx: a.cx + (c.cx - a.cx) * e, cy: a.cy + (c.cy - a.cy) * e, z: a.z + (c.z - a.z) * e };
    } else if (!pv || pv.page !== s.page) {         // открыли страницу: лёгкий въезд сверху
      const e = ease(Math.min(1, d / 0.7)); c.cy = c.cy + (1 - e) * 90;
    }
    c.cy = Math.max(c.cy, (H - BAR) / (2 * c.z) + BAR);
    const o = seen[s.page];
    for (const m of s.marks) o[m] = Math.max(o[m] || 0, ease((d - 0.45) / 0.55));
    const pg = P[s.page].p; if (front !== pg) { await pg.bringToFront(); front = pg; }
    await pg.evaluate((c, o, note, na, ca, H, W, BAR) => { setCam(c.cx, c.cy, c.z, H, W, BAR); setMarks(o); setNote(note, na); setCta(ca); },
      c, o, s.note || '', s.note ? Math.min(1, Math.max(0, (d - 0.6) / 0.3)) : 0, s.cta ? Math.min(1, d / 0.35) : 0, H, W, BAR);
    if (i % 150 === 0) console.log('frame', i, '/', N);
    await pg.screenshot({ path: `${T}/top/${String(i).padStart(5, '0')}.jpg`, type: 'jpeg', quality: 90 });
  }
  await b.close();
  execFileSync(FF, ['-y', '-loglevel', 'error', '-framerate', '30', '-i', T + '/top/%05d.jpg', '-c:v', 'libx264', '-crf', '17', '-pix_fmt', 'yuv420p', T + '/top.mp4']);
  console.log('top ok', N);
})().catch((e) => { console.error(e); process.exit(1); });

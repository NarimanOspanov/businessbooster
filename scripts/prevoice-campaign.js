// Заранее озвучить то, что увидит человек из рекламы (01.12.2026): node scripts/prevoice-campaign.js
// 1) лекции «Электрические цепи» (4 урока, русский) — разделы + завершающая фраза, плюс картинки лекции;
// 2) аудиогид на главной каждого предмета (русский) — проигрываем его в браузере на ×2, озвучка кэшируется на сервере.
// Озвучка хранится навсегда (luch.tts_cache), повторный запуск ничего не тратит.
const path = require("path");
const db = require("./db.js");
const BASE = "https://openschool.work";
const OUTRO = "Ну что, давай попробуем на практике! Если что-то осталось непонятным — ничего страшного: задай мне любой вопрос, я отвечу. Не переживай.";
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function tts(text) {
  for (let t = 0; t < 3; t++) {
    const r = await fetch(BASE + "/api/tutor/tts", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text, hq: true }) }).catch(() => null);
    if (r && r.ok) { const b = await r.arrayBuffer(); return b.byteLength; }
    await wait(3000);
  }
  return 0;
}
async function lectures() {
  const p = await db.getPool(); const rq = p.request(); rq.timeout = 120000;
  const rows = (await rq.query("SELECT story_key, body_json FROM luch.lesson_story WITH (NOLOCK) WHERE story_key LIKE '/labs/phys-circuits/|%|ru|f4' ORDER BY story_key")).recordset;
  for (const s of rows) {
    const j = JSON.parse(s.body_json), secs = (j.sections || []).filter((x) => x && x.text);
    const sizes = [];
    for (const x of secs) sizes.push(await tts(x.text));
    if (!(secs[secs.length - 1] || {}).scheme) sizes.push(await tts(OUTRO));
    const k = s.story_key.split("|").slice(0, 3).join("|"); // /labs/phys-circuits/|N|ru
    let imgs = 0;
    for (let i = 0; i < (j.sections || []).length; i++) { const r = await fetch(BASE + "/api/tutor/story/img?k=" + encodeURIComponent(k) + "&i=" + i).catch(() => null); if (r && r.ok) imgs++; }
    console.log("лекция", k, "голос:", sizes.map((b) => (b > 500 ? "ok" : "НЕТ")).join(" "), "картинки:", imgs);
  }
}
async function guides() {
  const puppeteer = require(path.join(__dirname, "../ent-ad/styles10/code/node_modules/puppeteer-core"));
  const CH = process.env.USERPROFILE + "/.cache/puppeteer/chrome/win64-134.0.6998.35/chrome-win64/chrome.exe";
  const b = await puppeteer.launch({ executablePath: CH, headless: "new", protocolTimeout: 300000, args: ["--autoplay-policy=no-user-gesture-required", "--mute-audio"] });
  const list = (process.argv[2] || "phys,math,chem,bio,cs").split(",");
  for (const subj of list) await (async () => { // по одному: пять тяжёлых страниц сразу роняли браузер по таймауту
    const pg = await b.newPage(); await pg.setViewport({ width: 1280, height: 860 });
    let n = 0, bad = 0;
    pg.on("response", (r) => { if (r.url().endsWith("/api/tutor/tts")) { n++; if (!r.ok()) bad++; } });
    await pg.evaluateOnNewDocument(() => { try { localStorage.setItem("ag-rate", "2"); localStorage.setItem("luch-lang", "ru"); } catch (e) {} });
    await pg.goto(BASE + "/#" + subj, { waitUntil: "networkidle2", timeout: 90000 }); await wait(2500);
    const btn = await pg.evaluateHandle(() => [...document.querySelectorAll("button")].find((x) => /Послушай, как здесь учиться/.test(x.textContent)));
    if (!btn || !btn.asElement()) { console.log("аудиогид", subj, "кнопка не найдена"); return; }
    await btn.asElement().click();
    const t0 = Date.now();
    while (Date.now() - t0 < 8 * 60e3) { // ждём, пока гид доиграет (кнопка вернётся в «Послушай…»)
      await wait(4000);
      const on = await pg.evaluate(() => [...document.querySelectorAll("button")].some((x) => /Остановить/.test(x.textContent))).catch(() => false);
      if (!on) break;
    }
    console.log("аудиогид", subj, "фраз озвучено:", n, bad ? "ошибок: " + bad : "", Math.round((Date.now() - t0) / 1000) + " с");
    await pg.close();
  })();
  await b.close();
}
// node scripts/prevoice-campaign.js [предметы через запятую] — без аргумента сначала лекции, потом все аудиогиды
(async () => { if (!process.argv[2]) await lectures(); await guides(); process.exit(0); })().catch((e) => { console.log("ERR", e.message); process.exit(1); });

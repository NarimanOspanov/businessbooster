// Сколько лекций уже озвучено: для каждой лекции (luch.lesson_story, ключ «/labs/<тема>/|<урок>|<язык>|f4»)
// считаем ключи озвучки её разделов так же, как scripts/tutor.js (speak, hq) и проверяем их в luch.tts_cache.
// Только чтение. node scripts/lecture-audio-coverage.js
const crypto = require("crypto");
const db = require("./db.js");
const ELEVEN_VOICE = process.env.TUTOR_ELEVEN_VOICE || "1ikyXz7KIkVIgmGOM6QM";
const ELEVEN_MODEL_HQ = process.env.TUTOR_ELEVEN_MODEL_HQ || "eleven_multilingual_v2";
const ELEVEN_MODEL_KK = process.env.TUTOR_ELEVEN_MODEL_KK || "eleven_v4_turbo";
const isKk = (t) => /[әғқңөұүһі]/i.test(t);
const keyOf = (raw) => {
  const text = String(raw || "").replace(/[*_`#]/g, "").trim().slice(0, 1200);
  const ck = ELEVEN_VOICE + ":" + (isKk(text) ? "kk:" + ELEVEN_MODEL_KK + ":" : "") + "hq2:" + ELEVEN_MODEL_HQ + ":" + text;
  return crypto.createHash("sha256").update(ck).digest("hex");
};
(async () => {
  const p = await db.getPool();
  const q = async (s) => { const r = p.request(); r.timeout = 180000; return (await r.query(s)).recordset; };
  const have = new Set((await q("SELECT k FROM luch.tts_cache WITH (NOLOCK)")).map((r) => r.k.trim()));
  const stories = await q("SELECT story_key, body_json FROM luch.lesson_story WITH (NOLOCK) WHERE story_key LIKE '/labs/%|f4'");
  const by = {};
  for (const s of stories) {
    const m = /^\/labs\/([a-z0-9-]+)\/\|(\d+)\|(ru|kk|en)\|f4$/.exec(s.story_key); if (!m) continue;
    let j; try { j = JSON.parse(s.body_json); } catch { continue; }
    const secs = (j.sections || []).filter((x) => x && x.text);
    if (!secs.length) continue;
    const ok = secs.filter((x) => have.has(keyOf(x.text))).length;
    const L = by[m[3]] || (by[m[3]] = { lessons: 0, full: 0, partial: 0, none: 0, subj: {} });
    L.lessons++; if (ok === secs.length) L.full++; else if (ok) L.partial++; else L.none++;
    const sub = m[1].split("-")[0]; const S = L.subj[sub] || (L.subj[sub] = { lessons: 0, full: 0 }); S.lessons++; if (ok === secs.length) S.full++;
    if (m[1] === "phys-circuits" || m[1] === "phys-current") console.log("  ", s.story_key, ok + "/" + secs.length);
  }
  console.log("tts_cache:", have.size);
  for (const [l, v] of Object.entries(by)) console.log(l, JSON.stringify(v));
  process.exit(0);
})().catch((e) => { console.log("ERR", e.message); process.exit(1); });

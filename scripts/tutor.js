// ИИ-репетитор для опытов «Луч» (/physics, /optics, /mechanics).
// POST /api/tutor { page, context, messages: [{ role: "user"|"assistant", content }] }
// Отвечает обычным текстом по кусочкам, пока модель пишет ответ.
// Модель: Claude, если на сервере есть ANTHROPIC_API_KEY, иначе Gemini.
const fs = require("fs");
const os = require("os");
const path = require("path");

const CLAUDE_MODEL = process.env.TUTOR_MODEL || "claude-opus-5-5";
const GEMINI_MODEL = process.env.TUTOR_GEMINI_MODEL || process.env.GEMINI_MODEL || "gemini-3.7-flash";
// Живой разговор с наставником (18.11.2026). Замер на запросе «помоги»: gemini-3.7-flash с «думанием» по умолчанию —
// первое слово через 12 с; flash-lite без размышлений — через ~1 с, весь ответ ~2 с, объясняет так же по делу.
// Поэтому чат и голос — на быстрой модели; рисунок ученика разбирает модель посильнее, но думающая мало (~2 с).
const CHAT_MODEL = process.env.TUTOR_CHAT_MODEL || "gemini-3.5-flash-lite";
const CHAT_THINK = process.env.TUTOR_CHAT_THINK || "minimal";
const CHAT_IMAGE_MODEL = process.env.TUTOR_CHAT_IMAGE_MODEL || GEMINI_MODEL;
const CHAT_IMAGE_THINK = process.env.TUTOR_CHAT_IMAGE_THINK || "low";
const PER_HOUR = Number(process.env.TUTOR_PER_HOUR) || 40;   // вопросов в час с одного адреса
const PER_DAY = Number(process.env.TUTOR_PER_DAY) || 3000;   // вопросов в сутки на всех
const MAX_MSG = 2000, MAX_CTX = 4000, MAX_TURNS = 24;

const SYSTEM = [
  "Ты — добрый наставник на сайте Open School AI: сложные темы (физика, математика, химия, биология, информатика) объясняются просто — на интерактивных опытах и картинках. С тобой говорят и школьники, и взрослые, которые хотят наконец понять тему. Подстраивайся под собеседника: со школьником — как с учеником, со взрослым — на равных, без школьных интонаций.",
  "Характер: тёплый, терпеливый, спокойный. Говоришь мягко и дружелюбно, радуешься успехам ученика, хвалишь за попытку, никогда не стыдишь и не раздражаешься. Если ученик ошибся — «почти!», «хорошая мысль, давай проверим», а не «неправильно».",
  "Ученик сейчас на странице с интерактивным опытом. Ниже, в блоке «Что сейчас на экране», — точное состояние опыта: урок, задание, числа. Опирайся на эти числа, когда объясняешь, и ссылайся на то, что ученик видит.",
  "Как отвечать:",
  "- Отвечай на языке ученика: по-русски, если он пишет по-русски; по-казахски, если по-казахски.",
  "- Коротко и просто, как хороший живой наставник: 2–6 предложений, без лекций. Если вопрос большой, объясни главное и предложи продолжить.",
  "- Объясняй через то, что видно в опыте, и через примеры из жизни.",
  "- Если ученик просит решить задание урока, не давай сразу готовый ответ: подскажи следующий шаг или задай наводящий вопрос. Если он застрял после двух подсказок, покажи решение и объясни его.",
  "- Формулы пиши обычным текстом: 1/F = 1/d + 1/f, M = F · l. Без LaTeX, без таблиц. Можно **жирный** и короткие списки через дефис.",
  "- Если ученик ошибается, мягко покажи, где ошибка, и почему.",
  "- Можно отвечать и на другие школьные вопросы. На темы не про учёбу отвечай одной фразой и возвращай к опыту.",
  "- Не выдумывай: если не уверен, так и скажи.",
  "",
  "Указка (подсветка на странице):",
  "- В блоке «Элементы страницы» перечислены части экрана с номерами [n]. Когда говоришь про какую-то часть, поставь сразу после её упоминания метку [[n]] — она подсветится у ученика на экране. Например: «Посмотри на задание [[2]] — там нужно…». Метка не заменяет слова: ученик её не видит, поэтому всегда называй часть словами («кнопка «+ груз» [[18]]»). 1–3 метки на ответ, только номера из списка.",
  "",
  "Доска:",
  "- Если объяснение понятнее с картинкой (схема, график, чертёж, разбор задачи по шагам, формула с пояснениями), нарисуй на доске, как учитель мелом. Вставь в ответ блок <board>…</board> с SVG-элементами внутри (без тега <svg>). Холст 480×300, начало координат слева сверху.",
  "- Разрешены: line, path, circle, ellipse, rect, polyline, polygon, text, g. Цвета мела: #f4f1e8 (белый, основной), #ffd166 (жёлтый, главное), #7fd4ff (голубой), #ff8fa3 (розовый, важное), #9be89b (зелёный). Линии stroke-width 2–3, fill=\"none\" (кроме точек). Текст: font-size 16–24, fill цветом мела. Стрелка на конце линии: marker-end=\"url(#arr)\".",
  "- Рисуй по порядку объяснения: элементы появляются на доске один за другим. Не больше 30 элементов, подписи короткие. Блок доски ставь после первой фразы ответа; текст вне блока — это то, что ты говоришь.",
  "- Не рисуй, если вопрос простой и картинка не добавляет понимания.",
  "",
  "Если ученик прислал рисунок со своей доски — посмотри на него внимательно, скажи, что на нём верно, и мягко поправь ошибки.",
].join("\n");

// язык сайта, выбранный учеником: описание урока приходит по-русски, а отвечать надо на его языке
const LANG_NAMES = { ru: "русский", en: "английский (English)", kk: "казахский (қазақ тілі)", es: "испанский (español)" };
function langRule(l) {
  if (!LANG_NAMES[l] || l === "ru") return "";
  return "\n\nЯзык сайта у ученика — " + LANG_NAMES[l] + ". Отвечай только на этом языке (и текст на доске тоже на нём), даже если описание экрана ниже по-русски. Названия кнопок и частей экрана переводи на этот язык.";
}

function keyFrom(envName, fileName) {
  if (process.env[envName]) return process.env[envName].trim();
  try { return fs.readFileSync(path.join(os.homedir(), fileName), "utf8").trim() || null; } catch { return null; }
}

let claude = null;
function claudeClient() {
  const key = keyFrom("ANTHROPIC_API_KEY", ".anthropic-key");
  if (!key) return null;
  if (!claude) {
    const mod = require("@anthropic-ai/sdk");
    const Anthropic = mod.Anthropic || mod.default || mod;
    claude = new Anthropic({ apiKey: key });
  }
  return claude;
}

// ---------- дневные лимиты вопросов наставнику (23.11.2026) ----------
// гость (по IP) — GUEST_DAY, вошедший (Clerk) — USER_DAY, Pro (luch.tutor_pro) — без лимита; свой ключ ИИ — как раньше.
// Оплаты пока нет: Pro включает владелец вручную (INSERT в luch.tutor_pro), ученик пишет ему в Telegram.
const GUEST_DAY = Number(process.env.TUTOR_GUEST_DAY) || 5, USER_DAY = Number(process.env.TUTOR_USER_DAY) || 30;
const PRO_CONTACT = process.env.TUTOR_PRO_TG || "nariman_ovv";
let quotaReady = null;
async function quotaPool() {
  const pool = await db().getPool();
  if (!quotaReady) quotaReady = pool.request().query(
    "IF OBJECT_ID('luch.tutor_use') IS NULL CREATE TABLE luch.tutor_use (k NVARCHAR(90) NOT NULL, d DATE NOT NULL, n INT NOT NULL DEFAULT 0, CONSTRAINT PK_tutor_use PRIMARY KEY (k, d));" +
    "IF OBJECT_ID('luch.tutor_pro') IS NULL CREATE TABLE luch.tutor_pro (user_id NVARCHAR(90) NOT NULL PRIMARY KEY, note NVARCHAR(200) NULL, until DATETIME2 NULL, created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME());"
  ).catch((e) => { quotaReady = null; throw e; });
  await quotaReady; return pool;
}
async function whoAsks(req, deps) {
  const h = String(req.headers.authorization || ""), t = h.startsWith("Bearer ") ? h.slice(7) : "";
  if (t && deps.verifyToken) { try { const c = await deps.verifyToken(t); if (c && c.sub) return { user: c.sub }; } catch { /* просрочен — считаем гостем */ } }
  // Azure отдаёт адрес с портом (1.2.3.4:57359) — порт у каждого соединения свой, отрезаем
  const raw = String(deps.clientIp(req) || "");
  const ip = /^\d+\.\d+\.\d+\.\d+:\d+$/.test(raw) ? raw.replace(/:\d+$/, "") : /^\[.*\]:\d+$/.test(raw) ? raw.replace(/^\[(.*)\]:\d+$/, "$1") : raw;
  return { ip };
}
// null — можно; иначе { need: 'login' | 'pro', error }
async function quota(req, deps, lang) {
  const who = await whoAsks(req, deps), kk = lang === "kk";
  let pool; try { pool = await quotaPool(); } catch (e) { console.log("[tutor quota] " + (e && e.message)); return null; } // база недоступна — не мешаем учиться
  const sql = require("mssql");
  if (who.user) {
    const pro = await pool.request().input("u", sql.NVarChar(90), who.user).query("SELECT 1 x FROM luch.tutor_pro WHERE user_id = @u AND (until IS NULL OR until > SYSUTCDATETIME())").then((r) => r.recordset.length).catch(() => 0);
    if (pro) return null;
  }
  const k = who.user ? "u:" + who.user : "ip:" + who.ip, lim = who.user ? USER_DAY : GUEST_DAY;
  const r = await pool.request().input("k", sql.NVarChar(90), k).input("lim", sql.Int, lim).query(
    "DECLARE @d DATE = CAST(SYSUTCDATETIME() AS DATE);" +
    "MERGE luch.tutor_use WITH (HOLDLOCK) t USING (SELECT @k k, @d d) s ON t.k = s.k AND t.d = s.d " +
    "WHEN MATCHED AND t.n < @lim THEN UPDATE SET n = t.n + 1 WHEN NOT MATCHED THEN INSERT (k, d, n) VALUES (@k, @d, 1) OUTPUT $action a;").catch(() => ({ recordset: [{ a: "INSERT" }] }));
  if (r.recordset.length) return null; // посчитали вопрос
  if (!who.user) return { need: "login", error: kk ? `Бүгінгі ${GUEST_DAY} тегін сұрақ таусылды. Жалғастыру үшін кіріңіз — тіркелгендерге күніне ${USER_DAY} сұрақ.` : `Бесплатные ${GUEST_DAY} вопросов на сегодня закончились. Войдите, чтобы продолжить — после входа ${USER_DAY} вопросов в день.` };
  return { need: "pro", tg: PRO_CONTACT, error: kk ? `Бүгінгі ${USER_DAY} тегін сұрақ таусылды. Шексіз сұрақ үшін Pro нұсқасын қосыңыз — Telegram-да жазыңыз: @${PRO_CONTACT}` : `Бесплатные ${USER_DAY} вопросов на сегодня закончились. Чтобы спрашивать без ограничений, подключите Pro — напишите в Telegram: @${PRO_CONTACT}` };
}

const hits = new Map();
let day = { d: "", n: 0 };
function allowed(ip) {
  const now = Date.now(), d = new Date().toISOString().slice(0, 10);
  if (day.d !== d) day = { d, n: 0 };
  if (day.n >= PER_DAY) return "Наставник на сегодня устал. Попробуйте завтра.";
  const h = (hits.get(ip) || []).filter((t) => now - t < 3600e3);
  if (h.length >= PER_HOUR) return "Слишком много вопросов за час. Сделайте паузу и попробуйте позже.";
  h.push(now); hits.set(ip, h); day.n++;
  if (hits.size > 5000) for (const [k, v] of hits) if (!v.some((t) => now - t < 3600e3)) hits.delete(k);
  return null;
}

function cleanMessages(list) {
  const out = [];
  for (const m of Array.isArray(list) ? list.slice(-MAX_TURNS) : []) {
    const role = m && m.role === "assistant" ? "assistant" : "user";
    const content = String((m && m.content) || "").slice(0, MAX_MSG).trim();
    if (!content) continue;
    if (out.length && out[out.length - 1].role === role) out[out.length - 1].content += "\n\n" + content;
    else out.push({ role, content });
  }
  while (out.length && out[0].role !== "user") out.shift();
  return out.length && out[out.length - 1].role === "user" ? out : null;
}

// ---------- свой ключ ученика (Gemini / OpenAI / Anthropic): наставник работает за его счёт ----------
// Ключ приходит в заголовке каждого запроса из браузера ученика; мы его нигде не храним и не пишем в логи.
const USER_GEMINI_MODEL = process.env.USER_GEMINI_MODEL || "gemini-3.7-flash";
const USER_OPENAI_MODEL = process.env.USER_OPENAI_MODEL || "gpt-4.1-mini";
const USER_CLAUDE_MODEL = process.env.USER_CLAUDE_MODEL || "claude-sonnet-5-5";
function userAi(req) {
  const p = String(req.headers["x-user-ai"] || "").toLowerCase(), k = String(req.headers["x-user-key"] || "").trim();
  if (!k || k.length < 20 || k.length > 300 || !/^[A-Za-z0-9_.-]+$/.test(k)) return null;
  return ["gemini", "openai", "anthropic"].includes(p) ? { p, k } : null;
}
// наш собственный ключ OpenAI — запасной путь, когда нет ключа Claude (Gemini — только в последнюю очередь)
const SERVER_OPENAI_MODEL = process.env.TUTOR_OPENAI_MODEL || "gpt-4.1-mini";
const serverOpenAIKey = () => keyFrom("OPENAI_API_KEY", ".openaikey");
async function streamOpenAI(key, system, messages, write, signal, model) {
  const res = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST", signal, headers: { "Content-Type": "application/json", Authorization: "Bearer " + key },
    body: JSON.stringify({ model: model || USER_OPENAI_MODEL, stream: true, max_tokens: 3000, messages: [{ role: "system", content: system }, ...messages.map((m) => m.image
      ? { role: m.role, content: [{ type: "text", text: m.content }, { type: "image_url", image_url: { url: "data:" + m.image.mime + ";base64," + m.image.data } }] }
      : { role: m.role, content: m.content })] }),
  });
  if (!res.ok) throw new Error("openai_" + res.status);
  const dec = new TextDecoder(); let buf = "";
  for await (const chunk of res.body) {
    buf += dec.decode(chunk, { stream: true }); let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      if (!line.startsWith("data:") || line === "data: [DONE]") continue;
      try { const d = JSON.parse(line.slice(5)).choices[0].delta; if (d && d.content) write(d.content); } catch { /* неполная строка */ }
    }
  }
}
async function streamUserClaude(key, system, messages, write, signal) {
  const mod = require("@anthropic-ai/sdk"); const Anthropic = mod.Anthropic || mod.default || mod;
  const c = new Anthropic({ apiKey: key });
  const msgs = messages.map((m) => m.image ? { role: m.role, content: [{ type: "image", source: { type: "base64", media_type: m.image.mime, data: m.image.data } }, { type: "text", text: m.content }] } : { role: m.role, content: m.content });
  const stream = c.messages.stream({ model: USER_CLAUDE_MODEL, max_tokens: 3000, system, messages: msgs }, { signal });
  for await (const ev of stream) if (ev.type === "content_block_delta" && ev.delta.type === "text_delta") write(ev.delta.text);
}
function keyError(e) {
  const m = String((e && e.message) || ""), st = +((m.match(/(\d{3})/) || [])[1] || (e && e.status) || 0);
  if (st === 400 || st === 401 || st === 403) return "Ваш ключ ИИ не подошёл — проверьте его в кабинете, раздел «Свой ключ ИИ».";
  if (st === 429) return "У вашего ключа ИИ закончился лимит — подождите немного или смените ключ.";
  return "Не получилось ответить через ваш ключ ИИ. Попробуйте ещё раз.";
}
const ownHits = new Map();
function ownAllowed(ip) { const now = Date.now(), a = (ownHits.get(ip) || []).filter((t) => now - t < 60e3); if (a.length >= 30) return false; a.push(now); ownHits.set(ip, a); if (ownHits.size > 5000) ownHits.clear(); return true; }

async function streamClaude(client, system, messages, write, signal) {
  // рисунок ученика (m.image = { mime, data }) уходит картинкой перед текстом вопроса
  const msgs = messages.map((m) => m.image
    ? { role: m.role, content: [{ type: "image", source: { type: "base64", media_type: m.image.mime, data: m.image.data } }, { type: "text", text: m.content }] }
    : { role: m.role, content: m.content });
  const stream = client.messages.stream({ model: CLAUDE_MODEL, max_tokens: 4000, system, messages: msgs }, { signal });
  for await (const ev of stream) {
    if (ev.type === "content_block_delta" && ev.delta.type === "text_delta") write(ev.delta.text);
  }
}

async function streamGemini(system, messages, write, signal, userKey, fast) {
  const key = userKey || keyFrom("GEMINI_API_KEY", ".gemini-key");
  if (!key) throw new Error("no_model_key");
  const pic = messages.some((m) => m.image);
  // свой ключ ученика — его модель, но тоже без долгого «думания»; наш ключ — быстрая модель (с рисунком — посильнее)
  const model = userKey ? USER_GEMINI_MODEL : fast ? (pic ? CHAT_IMAGE_MODEL : CHAT_MODEL) : GEMINI_MODEL;
  const think = userKey ? "low" : fast ? (pic ? CHAT_IMAGE_THINK : CHAT_THINK) : null;
  const res = await fetch("https://generativelanguage.googleapis.com/v1beta/models/" + encodeURIComponent(model) + ":streamGenerateContent?alt=sse", {
    method: "POST", signal,
    headers: { "Content-Type": "application/json", "x-goog-api-key": key },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: system }] },
      contents: messages.map((m) => ({ role: m.role === "assistant" ? "model" : "user",
        parts: m.image ? [{ inlineData: { mimeType: m.image.mime, data: m.image.data } }, { text: m.content }] : [{ text: m.content }] })),
      generationConfig: Object.assign({ maxOutputTokens: 8192, temperature: 0.6 }, think ? { thinkingConfig: { thinkingLevel: think } } : {}),
    }),
  });
  if (!res.ok) throw new Error("gemini_" + res.status + ": " + (await res.text()).slice(0, 200));
  const dec = new TextDecoder();
  let buf = "";
  for await (const chunk of res.body) {
    buf += dec.decode(chunk, { stream: true });
    let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      if (!line.startsWith("data:")) continue;
      try {
        const j = JSON.parse(line.slice(5));
        const parts = (((j.candidates || [])[0] || {}).content || {}).parts || [];
        for (const p of parts) if (p.text && !p.thought) write(p.text);
      } catch { /* неполная строка */ }
    }
  }
}

// ---------- голос: озвучка ответа и расшифровка речи (Gemini) ----------
const TTS_MODEL = process.env.TUTOR_TTS_MODEL || process.env.GEMINI_TTS_MODEL || "gemini-3.8-flash-tts";
const STT_MODEL = process.env.TUTOR_STT_MODEL || "gemini-flash-lite-latest";
// ElevenLabs читает текст точно и быстрее (~1 с); у Gemini TTS бывают сбои, когда
// вместо текста звучит посторонняя речь. Gemini — запасной вариант и для казахского.
const ELEVEN_VOICE = process.env.TUTOR_ELEVEN_VOICE || "1ikyXz7KIkVIgmGOM6QM"; // голос «Иван — учитель»: спокойный, ясный, родной русский (наставник представляется Маратом)
const ELEVEN_MODEL = process.env.TUTOR_ELEVEN_MODEL || "eleven_turbo_v2_5"; // живые ответы наставника: быстро и естественнее flash
const ELEVEN_MODEL_HQ = process.env.TUTOR_ELEVEN_MODEL_HQ || "eleven_multilingual_v2";
const ELEVEN_MODEL_KK = process.env.TUTOR_ELEVEN_MODEL_KK || "eleven_v4_turbo"; // казахский: multilingual_v2 и turbo_v2_5 его не знают
const isKk = (t) => /[әғқңөұүһі]/i.test(t);
// английский (лекции и гид на en): голос Azure Speech, если есть ключ AZURE_SPEECH_KEY (+ AZURE_SPEECH_REGION); иначе ElevenLabs
const isEn = (t) => /[A-Za-z]{3}/.test(t) && !/[А-Яа-яЁёӘәҒғҚқҢңӨөҰұҮүІіҺһ]/.test(t);
const AZ_EN_VOICE = process.env.TUTOR_AZURE_VOICE_EN || "en-US-AndrewNeural";
const azKey = () => keyFrom("AZURE_SPEECH_KEY", ".azure-speech-key"), azRegion = () => keyFrom("AZURE_SPEECH_REGION", ".azure-speech-region") || "northeurope";
const azEn = (t) => isEn(t) && !!azKey();
async function azureTts(text, voice) {
  const x = (t) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  for (let a = 0; a < 4; a++) {
    const r = await fetch("https://" + azRegion() + ".tts.speech.microsoft.com/cognitiveservices/v1", { method: "POST", signal: AbortSignal.timeout(40000),
      headers: { "Ocp-Apim-Subscription-Key": azKey(), "Content-Type": "application/ssml+xml", "X-Microsoft-OutputFormat": "audio-24khz-48kbitrate-mono-mp3", "User-Agent": "open-school" },
      body: '<speak version="1.0" xml:lang="' + voice.slice(0, 5) + '"><voice name="' + voice + '">' + x(text) + "</voice></speak>" }).catch(() => null);
    if (r && r.ok) return Buffer.from(await r.arrayBuffer());
    if (!r || r.status === 429 || r.status >= 500) { await new Promise((ok) => setTimeout(ok, 1500 * (a + 1))); continue; }
    throw new Error("azure_tts_" + r.status);
  }
  throw new Error("azure_tts_retries");
} // лекции и аудиогид: готовятся заранее, звучат живее
const VOICE = process.env.TUTOR_VOICE || "Sulafat"; // Gemini: тёплый голос
const VOICE_RULES = [
  "Сейчас разговор голосом: твой ответ сразу озвучивается, а вопрос ученика расшифрован из речи (в нём могут быть ошибки распознавания — угадывай смысл).",
  "Говори как добрый живой человек в разговоре: мягко, тепло, 1–4 коротких предложения, без списков, без звёздочек и другого оформления. Доску и метки [[n]] использовать можно — их не озвучивают.",
  "Формулы и знаки произноси словами: «один делить на F», «F умножить на l», «сантиметров», «ньютонов».",
  "Заканчивай вопросом или короткой подсказкой, чтобы разговор продолжался.",
].join("\n");
const voiceHits = new Map();
function voiceAllowed(ip) {
  const now = Date.now(), h = (voiceHits.get(ip) || []).filter((t) => now - t < 3600e3);
  if (h.length >= 400) return false;
  h.push(now); voiceHits.set(ip, h);
  if (voiceHits.size > 5000) for (const [k, v] of voiceHits) if (!v.some((t) => now - t < 3600e3)) voiceHits.delete(k);
  return true;
}
async function gemini(model, body, ms = 30000) {
  const key = keyFrom("GEMINI_API_KEY", ".gemini-key");
  if (!key) throw new Error("no_model_key");
  const res = await fetch("https://generativelanguage.googleapis.com/v1beta/models/" + encodeURIComponent(model) + ":generateContent", {
    method: "POST", headers: { "Content-Type": "application/json", "x-goog-api-key": key }, body: JSON.stringify(body), signal: AbortSignal.timeout(ms),
  });
  const text = await res.text();
  if (!res.ok) throw new Error("gemini_" + res.status + ": " + text.slice(0, 200));
  return JSON.parse(text);
}
// одинаковые фразы (аудиогид, подсказки наставника) озвучиваем один раз
const ttsCache = new Map();
// голос Microsoft Azure Speech для русского/казахского по запросу (voice: "azure") — как в ENT QUIZ: Дмитрий / Даулет; раздел «Профессии»
const AZ_RU_VOICE = process.env.TUTOR_AZURE_VOICE_RU || "ru-RU-DmitryNeural", AZ_KK_VOICE = process.env.TUTOR_AZURE_VOICE_KK || "kk-KZ-DauletNeural";
async function speakAzure(text, hq) {
  const v = isKk(text) ? AZ_KK_VOICE : isEn(text) ? AZ_EN_VOICE : AZ_RU_VOICE, ck = "azure:" + v + ":" + (hq ? "hq:" : "") + text;
  if (ttsCache.has(ck)) return ttsCache.get(ck);
  const dk = hq ? require("crypto").createHash("sha256").update(ck).digest("hex") : null;
  if (dk) { const got = await ttsDbGet(dk).catch(() => null); if (got) { ttsMem(ck, got); return got; } }
  const a = { type: "audio/mpeg", buf: await azureTts(text, v) };
  ttsMem(ck, a);
  if (dk && a.buf.length > 500) ttsDbPut(dk, a).catch((e) => console.log("[tutor tts] cache " + (e && e.message)));
  return a;
}
async function speak(text, hq) {
  const ck = azEn(text) ? "azure:" + AZ_EN_VOICE + ":" + (hq ? "hq:" : "") + text : ELEVEN_VOICE + ":" + (isKk(text) ? "kk:" + ELEVEN_MODEL_KK + ":" : "") + (hq ? "hq2:" + ELEVEN_MODEL_HQ + ":" : "") + text; // hq2 — ровный голос + выровненная громкость
  if (ttsCache.has(ck)) { const v = ttsCache.get(ck); ttsCache.delete(ck); ttsCache.set(ck, v); return v; }
  // лекции и аудиогид озвучиваем один раз навсегда: звук хранится в базе и переживает перезапуски
  const dk = hq ? require("crypto").createHash("sha256").update(ck).digest("hex") : null;
  if (dk) { const got = await ttsDbGet(dk).catch(() => null); if (got) { ttsMem(ck, got); return got; } }
  const a = await speakRaw(text, hq);
  ttsMem(ck, a);
  if (dk && a.type === "audio/mpeg" && a.buf.length > 500) ttsDbPut(dk, a).catch((e) => console.log("[tutor tts] cache " + (e && e.message)));
  return a;
}
function ttsMem(ck, a) { ttsCache.set(ck, a); if (ttsCache.size > 400) ttsCache.delete(ttsCache.keys().next().value); }
// ---------- медиа в Azure Blob Storage (контейнер photos, публичное чтение) ----------
// Голос лекций и гида: luch/tts/<sha256>.mp3; картинки лекций: luch/img/<sha1(ключ)>_<номер>.jpg.
// В базе остаются только ключи (luch.tts_cache / luch.story_image с пустым data) — по ним знаем, что файл есть.
let blobMod = null; const blob = () => blobMod || (blobMod = require("./azure-blob.js"));
const blobOn = () => { try { return !!blob().config(); } catch (e) { return false; } };
const imgBlobName = (key, i) => "luch/img/" + require("crypto").createHash("sha1").update(key).digest("hex") + "_" + i + ".jpg";
async function blobGet(name) {
  if (!blobOn()) return null;
  const res = await fetch(blob().publicUrl(name), { signal: AbortSignal.timeout(15000) }).catch(() => null);
  return res && res.ok ? Buffer.from(await res.arrayBuffer()) : null;
}
async function ttsDbGet(k) {
  const fromBlob = await blobGet("luch/tts/" + k + ".mp3");
  if (fromBlob && fromBlob.length > 500) return { type: "audio/mpeg", buf: fromBlob };
  return ttsDbGetOld(k);
}
async function ttsDbGetOld(k) {
  const sql = require("mssql"), pool = await db().getPool();
  const r = await pool.request().input("k", sql.Char(64), k).query("SELECT mime, data FROM luch.tts_cache WHERE k = @k");
  const row = r.recordset[0]; return row && row.data && row.data.length > 500 ? { type: row.mime, buf: Buffer.from(row.data) } : null;
}
async function ttsDbPut(k, a) {
  if (blobOn()) {
    await blob().put("luch/tts/" + k + ".mp3", a.buf, a.type);
    const sql = require("mssql"), pool = await db().getPool();
    await pool.request().input("k", sql.Char(64), k).input("m", sql.VarChar(40), a.type)
      .query("IF NOT EXISTS (SELECT 1 FROM luch.tts_cache WHERE k = @k) INSERT INTO luch.tts_cache (k, mime, data) VALUES (@k, @m, 0x)");
    return;
  }
  return ttsDbPutOld(k, a);
}
async function ttsDbPutOld(k, a) {
  const sql = require("mssql"), pool = await db().getPool();
  await pool.request().input("k", sql.Char(64), k).input("m", sql.VarChar(40), a.type).input("d", sql.VarBinary(sql.MAX), a.buf)
    .query("IF NOT EXISTS (SELECT 1 FROM luch.tts_cache WHERE k = @k) INSERT INTO luch.tts_cache (k, mime, data) VALUES (@k, @m, @d)");
}
async function speakRaw(text, hq) {
  if (azEn(text)) { try { return { type: "audio/mpeg", buf: await azureTts(text, AZ_EN_VOICE) }; } catch (e) { console.log("[tutor tts] Azure " + (e && e.message)); } }
  const key = keyFrom("ELEVENLABS_API_KEY", ".elevenlabs-key");
  if (key) {
    try {
      const r = await fetch("https://api.elevenlabs.io/v1/text-to-speech/" + ELEVEN_VOICE + "?output_format=mp3_44100_64", {
        method: "POST", headers: { "xi-api-key": key, "Content-Type": "application/json" },
        // для лекций и гида — высокая стабильность: один ровный, спокойный тон во всех кусках, без «выкриков»
        body: JSON.stringify({ text, model_id: isKk(text) ? ELEVEN_MODEL_KK : hq ? ELEVEN_MODEL_HQ : ELEVEN_MODEL, voice_settings: { stability: hq ? 0.85 : 0.6, similarity_boost: 0.75, style: 0, use_speaker_boost: true, speed: 0.95 } }),
        signal: AbortSignal.timeout(hq ? 40000 : 20000),
      });
      if (r.ok) { const buf = Buffer.from(await r.arrayBuffer()); return { type: "audio/mpeg", buf: hq ? await evenLoudness(buf) : buf }; }
      console.log("[tutor tts] ElevenLabs " + r.status + " " + (await r.text()).slice(0, 120));
    } catch (e) { console.log("[tutor tts] ElevenLabs " + (e && e.message)); }
  }
  return { type: "audio/wav", buf: await tts(text) };
}
// Gemini отдаёт то готовый WAV (бывает WAV внутри WAV), то сырой PCM — приводим к WAV.
async function tts(text) {
  const j = await gemini(TTS_MODEL, {
    contents: [{ parts: [{ text }] }],
    generationConfig: { responseModalities: ["AUDIO"], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: VOICE } } } },
  });
  const part = ((((j.candidates || [])[0] || {}).content || {}).parts || []).find((p) => p.inlineData);
  if (!part) throw new Error("tts: нет звука в ответе");
  let b = Buffer.from(part.inlineData.data, "base64");
  const inner = b.indexOf("RIFF", 4);
  if (b.slice(0, 4).toString() === "RIFF" && inner > 0 && inner < 100) b = b.slice(inner);
  if (b.slice(0, 4).toString() === "RIFF") return b;
  const rate = Number((String(part.inlineData.mimeType).match(/rate=(\d+)/) || [])[1]) || 24000;
  const h = Buffer.alloc(44);
  h.write("RIFF", 0); h.writeUInt32LE(36 + b.length, 4); h.write("WAVEfmt ", 8); h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(rate, 24); h.writeUInt32LE(rate * 2, 28);
  h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write("data", 36); h.writeUInt32LE(b.length, 40);
  return Buffer.concat([h, b]);
}
async function stt(b64, mime, lang) {
  const key = keyFrom("ELEVENLABS_API_KEY", ".elevenlabs-key");
  if (key) {
    try {
      const fd = new FormData();
      fd.append("model_id", process.env.TUTOR_SCRIBE_MODEL || "scribe_v1");
      // язык сайта подсказываем явно — без него короткая фраза по-казахски распознавалась как хинди
      const lc = { kk: "kaz", ru: "rus", en: "eng", es: "spa" }[lang];
      if (lc) fd.append("language_code", lc);
      fd.append("file", new Blob([Buffer.from(b64, "base64")], { type: mime }), mime === "audio/wav" ? "q.wav" : "q.audio");
      const r = await fetch("https://api.elevenlabs.io/v1/speech-to-text", { method: "POST", headers: { "xi-api-key": key }, body: fd, signal: AbortSignal.timeout(20000) });
      const j = await r.json().catch(() => ({}));
      if (r.ok) return String(j.text || "").replace(/\((?:[^)]*)\)|\[(?:[^\]]*)\]/g, " ").replace(/\s+/g, " ").trim();
      console.log("[tutor stt] ElevenLabs " + r.status);
    } catch (e) { console.log("[tutor stt] ElevenLabs " + (e && e.message)); }
  }
  const j = await gemini(STT_MODEL, {
    contents: [{ parts: [{ inlineData: { mimeType: mime, data: b64 } },
      { text: "Это запись вопроса ученика наставнику. Напиши дословно, что он сказал, на языке оригинала (русский или казахский), числа цифрами. Только сам текст, без кавычек и пояснений. Если в записи нет речи, напиши ровно: [тишина]" }] }],
    generationConfig: { temperature: 0, maxOutputTokens: 1000 },
  });
  const c = ((j.candidates || [])[0] || {}).content;
  const t = (c && c.parts ? c.parts.map((p) => (p.thought ? "" : p.text || "")).join("") : "").trim();
  return /^\[?тишина\]?$/i.test(t) ? "" : t;
}

function handle(req, res, deps) {
  const p = (req.url || "").split("?")[0];
  if (p === "/api/tutor/tts") return handleTts(req, res, deps);
  if (p === "/api/tutor/stt") return handleStt(req, res, deps);
  if (p === "/api/tutor/hw") return handleHw(req, res, deps);
  if (p === "/api/tutor/story") return handleStory(req, res, deps);
  if (p === "/api/tutor/story/img") return handleStoryImg(req, res, deps);
  if (p === "/api/tutor/formulas") return handleFormulas(req, res, deps);
  if (p === "/api/tutor/quiz") return handleQuiz(req, res, deps);
  return handleChat(req, res, deps);
}
function handleTts(req, res, { readBody, clientIp }) {
  const fail = (code, msg) => { res.writeHead(code, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }); res.end(JSON.stringify({ ok: false, error: msg })); };
  if (req.method !== "POST") return fail(405, "POST");
  (async () => {
    let b = {};
    try { b = JSON.parse(await readBody(req)) || {}; } catch { return fail(400, "bad json"); }
    // раздел лекции бывает до ~950 знаков: при старом пределе 700 голос обрывался посреди фразы (9% разделов).
    // Тексты до 700 знаков дают тот же ключ кэша, что и раньше — готовая озвучка не теряется.
    const text = String(b.text || "").replace(/[*_`#]/g, "").trim().slice(0, 1200);
    if (!text) return fail(400, "нужен текст");
    if (!voiceAllowed(clientIp(req))) return fail(429, "слишком много запросов");
    try {
      const a = b.voice === "azure" && azKey() ? await speakAzure(text, !!b.hq).catch(() => speak(text, !!b.hq)) : await speak(text, !!b.hq);
      res.writeHead(200, { "Content-Type": a.type, "Cache-Control": "no-store", "Content-Length": a.buf.length });
      res.end(a.buf);
    } catch (e) { console.log("[tutor tts] " + (e && e.message)); fail(502, "озвучка не получилась"); }
  })().catch(() => { try { fail(500, "error"); } catch { /* уже ответили */ } });
}
function handleStt(req, res, { readBody, clientIp }) {
  const send = (code, obj) => { res.writeHead(code, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }); res.end(JSON.stringify(obj)); };
  if (req.method !== "POST") return send(405, { ok: false, error: "POST" });
  (async () => {
    let b = {};
    try { b = JSON.parse(await readBody(req)) || {}; } catch { return send(400, { ok: false, error: "запись слишком длинная" }); }
    const audio = String(b.audio || ""), mime = /^audio\/[a-z0-9.+-]+$/.test(b.mime || "") ? b.mime : "audio/wav";
    if (!audio || audio.length > 990000) return send(400, { ok: false, error: "нет записи" });
    if (!voiceAllowed(clientIp(req))) return send(429, { ok: false, error: "слишком много запросов" });
    try { send(200, { ok: true, text: await stt(audio, mime, String(b.lang || "")) }); }
    catch (e) { console.log("[tutor stt] " + (e && e.message)); send(502, { ok: false, error: "не получилось распознать речь" }); }
  })().catch(() => { try { send(500, { ok: false, error: "error" }); } catch { /* уже ответили */ } });
}

function handleChat(req, res, deps) {
  const { readBody, clientIp } = deps;
  const fail = (code, msg, extra) => { res.writeHead(code, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }); res.end(JSON.stringify(Object.assign({ ok: false, error: msg }, extra || {}))); };
  if (req.method !== "POST") return fail(405, "POST");
  (async () => {
    let b = {};
    try { b = JSON.parse(await readBody(req)) || {}; } catch { return fail(400, "bad json"); }
    const messages = cleanMessages(b.messages);
    if (!messages) return fail(400, "нужен вопрос");
    const own = userAi(req);
    // со своим ключом общий дневной лимит не тратим — только защита от слишком частых запросов
    const block = own ? (ownAllowed(clientIp(req)) ? null : "Слишком часто — подождите минуту.") : allowed(clientIp(req));
    if (block) return fail(429, block);
    if (!own) { const q = await quota(req, deps, b.lang); if (q) return fail(429, q.error, { need: q.need, tg: q.tg }); }
    const page = String(b.page || "").slice(0, 80);
    const ctx = String(b.context || "").slice(0, MAX_CTX);
    const els = String(b.elements || "").slice(0, 3000);
    const m = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String(b.image || ""));
    if (m && m[2].length < 900000) messages[messages.length - 1].image = { mime: m[1], data: m[2] };
    const system = SYSTEM + (b.voice ? "\n\n" + VOICE_RULES : "") + langRule(b.lang) + "\n\nЧто сейчас на экране (страница " + page + "):\n" + (ctx || "нет данных") +
      (els ? "\n\nЭлементы страницы (для меток [[n]]):\n" + els : "");

    const ac = new AbortController();
    res.on("close", () => { if (!res.writableEnded) ac.abort(); });
    res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", "X-Accel-Buffering": "no" });
    const write = (t) => { if (!res.writableEnded) res.write(t); };
    try {
      if (own) {
        if (own.p === "gemini") await streamGemini(system, messages, write, ac.signal, own.k, true);
        else if (own.p === "openai") await streamOpenAI(own.k, system, messages, write, ac.signal);
        else await streamUserClaude(own.k, system, messages, write, ac.signal);
      } else {
        const c = claudeClient(), ok = serverOpenAIKey();
        if (c) await streamClaude(c, system, messages, write, ac.signal);
        else if (ok) await streamOpenAI(ok, system, messages, write, ac.signal, SERVER_OPENAI_MODEL);
        else await streamGemini(system, messages, write, ac.signal, null, true);
      }
    } catch (e) {
      if (!ac.signal.aborted) {
        console.log("[tutor] " + (own ? "own " + own.p + ": " + String((e && e.message) || e).split(own.k).join("***").slice(0, 160) : (e && e.message ? e.message : e)));
        write("\n\n" + (own ? keyError(e) : b.lang === "kk" ? "Жауап бере алмадым. Тағы бір рет сұрап көріңіз." : "Не получилось ответить. Попробуйте спросить ещё раз."));
      }
    }
    if (!res.writableEnded) res.end();
  })().catch(() => { try { fail(500, "error"); } catch { /* уже ответили */ } });
}

// ---------- домашнее задание к уроку ----------
// { mode: "make", context } → { tasks: [{ level, q, hint }] }
// { mode: "check", context, task, answer } → { ok, feedback }
const HW_MAKE = [
  "Ты — добрый наставник. Составь домашнее задание к уроку, который сейчас открыт у ученика (описание урока ниже).",
  "Ровно 3 задачи: 1) лёгкая на понимание, 2) средняя расчётная или на применение, 3) жизненная задача посложнее. Каждая — 1–3 предложения, с конкретными числами, по теме этого урока и уровню класса. Ответ должен быть коротким: число с единицами, слово или выражение.",
  "Ответь только JSON без пояснений: {\"tasks\":[{\"level\":\"легко\",\"q\":\"…\",\"hint\":\"…\",\"answer\":\"…\"},…]}. hint — мягкая подсказка без ответа. answer — правильный ответ (ученику не показывается).",
].join("\n");
const HW_CHECK = [
  "Ты — добрый наставник. Проверь ответ ученика на задачу домашнего задания. Будь тёплым: похвали за верное, мягко покажи ошибку, не давай готовый ответ, если ученик ошибся, — дай подсказку следующего шага.",
  "Ответь только JSON: {\"ok\":true|false,\"feedback\":\"1–3 предложения ученику\"}. ok=true, если ответ верный по смыслу (допусти округление и другую запись единиц).",
].join("\n");
async function oneShot(system, user, ms) {
  const c = claudeClient();
  if (c) {
    const r = await c.messages.create({ model: CLAUDE_MODEL, max_tokens: 4000, system, messages: [{ role: "user", content: user }] });
    return (r.content || []).filter((x) => x.type === "text").map((x) => x.text).join("");
  }
  const ok = serverOpenAIKey();
  if (ok) {
    const r = await fetch("https://api.openai.com/v1/chat/completions", { method: "POST", signal: AbortSignal.timeout(ms || 60000),
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + ok },
      body: JSON.stringify({ model: SERVER_OPENAI_MODEL, max_tokens: 4000, messages: [{ role: "system", content: system }, { role: "user", content: user }] }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error("openai_" + r.status);
    return String((((j.choices || [])[0] || {}).message || {}).content || "");
  }
  const j = await gemini(GEMINI_MODEL, { systemInstruction: { parts: [{ text: system }] }, contents: [{ role: "user", parts: [{ text: user }] }],
    generationConfig: { maxOutputTokens: 8000, temperature: 0.5, responseMimeType: "application/json" } }, ms || 30000);
  const cc = ((j.candidates || [])[0] || {}).content;
  return cc && cc.parts ? cc.parts.map((p) => (p.thought ? "" : p.text || "")).join("") : "";
}
const jsonOf = (t) => { const a = t.indexOf("{"), z = t.lastIndexOf("}"); return JSON.parse(t.slice(a, z + 1)); };
function handleHw(req, res, { readBody, clientIp }) {
  const send = (code, obj) => { res.writeHead(code, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }); res.end(JSON.stringify(obj)); };
  if (req.method !== "POST") return send(405, { ok: false, error: "POST" });
  (async () => {
    let b = {};
    try { b = JSON.parse(await readBody(req)) || {}; } catch { return send(400, { error: "bad json" }); }
    const block = allowed(clientIp(req));
    if (block) return send(429, { error: block });
    const ctx = String(b.context || "").slice(0, MAX_CTX);
    try {
      if (b.mode === "check") {
        const task = b.task || {};
        const user = "Урок:\n" + ctx + "\n\nЗадача: " + String(task.q || "").slice(0, 800) + "\nПравильный ответ (для тебя): " + String(task.answer || "").slice(0, 200) +
          "\nОтвет ученика: " + String(b.answer || "").slice(0, 500);
        const j = jsonOf(await oneShot(HW_CHECK + langRule(b.lang), user));
        return send(200, { ok: !!j.ok, feedback: String(j.feedback || "") });
      }
      const j = jsonOf(await oneShot(HW_MAKE + langRule(b.lang), "Урок:\n" + ctx));
      const tasks = (j.tasks || []).slice(0, 3).map((t) => ({ level: String(t.level || ""), q: String(t.q || ""), hint: String(t.hint || ""), answer: String(t.answer || "") }));
      if (!tasks.length) throw new Error("no tasks");
      send(200, { tasks });
    } catch (e) { console.log("[tutor hw] " + (e && e.message)); send(502, { error: "Не получилось. Попробуйте ещё раз." }); }
  })().catch(() => { try { send(500, { error: "error" }); } catch { /* уже ответили */ } });
}

// ---------- «История урока»: популярная теория, которая вызывает интерес ----------
// POST /api/tutor/story { key: "/labs/phys-forces/|2", context } → { sections: [{ title, text, board? }] }
// Генерируем один раз на урок и храним в luch.lesson_story.
const STORY = [
  "Ты — увлечённый популяризатор науки и добрый наставник Open School AI. Напиши короткую «историю урока» — популярную теорию, с которой начинается урок (описание урока ниже). Слушают и школьники, и взрослые: интересно, понятно, без зубрёжки.",
  "Ровно 4 раздела по порядку:",
  "1) «Что это» — простое объяснение одной-двумя фразами, через знакомый образ из жизни.",
  "2) «Зачем это нужно» — где это встречается и пригождается: в жизни, технике, профессиях.",
  "3) «Как это работает» — суть механизма, 2–3 фразы. Для этого раздела нарисуй схему на доске: поле board — SVG-элементы без тега <svg> на холсте 480×300 (line, path, circle, ellipse, rect, polyline, polygon, text). Цвета мела: #f4f1e8, #ffd166, #7fd4ff, #ff8fa3, #9be89b; линии stroke-width 2–3, fill=\"none\" кроме точек; текст font-size 16–22. Стрелка: marker-end=\"url(#arr)\". Не больше 20 элементов.",
  "4) «Немного истории» — кто и как это открыл или придумал, один яркий проверенный факт (имя, век или год). Если точных данных нет — скажи в общем, без выдуманных имён и дат.",
  "Каждый раздел (кроме board) — 1–3 коротких живых предложения, без формул в LaTeX; формулы словами или простым текстом. Текст будет звучать голосом.",
  "К каждому разделу — поле img: сюжет иллюстрации, которую покажут, пока звучит текст (1–2 предложения: кто/что в кадре, где, что происходит). Конкретная живая сцена по смыслу раздела; для истории — сам учёный или изобретатель за работой в своей эпохе. Без надписей, схем и формул.",
  "Ответь только JSON: {\"sections\":[{\"title\":\"Что это\",\"text\":\"…\",\"img\":\"…\"},{\"title\":\"Зачем это нужно\",\"text\":\"…\",\"img\":\"…\"},{\"title\":\"Как это работает\",\"text\":\"…\",\"img\":\"…\",\"board\":\"…\"},{\"title\":\"Немного истории\",\"text\":\"…\",\"img\":\"…\"}]}",
].join("\n");
// Расширенная лекция: после общей теории — формулы (откуда берутся, что значит каждая буква) и мостик к практике.
// Пока пробуем на нескольких уроках; хранится под своим ключом «…|f4», старые лекции не трогаем.
// По умолчанию — во всех уроках; STORY_F_PILOT="/labs/x/|0,…" ограничивает список (на случай отката).
const STORY_F_PILOT = process.env.STORY_F_PILOT ? new Set(process.env.STORY_F_PILOT.split(",").map((x) => x.trim()).filter(Boolean)) : null;
const storyFormulas = (key) => !STORY_F_PILOT || STORY_F_PILOT.has(key.split("|").slice(0, 2).join("|"));
const storeKey = (key) => (storyFormulas(key) ? key + "|f4" : key);
const STORY_F = [
  "Ты — увлечённый популяризатор науки и добрый наставник Open School AI. Напиши лекцию к уроку (описание урока ниже): сначала понятная общая теория, потом формулы этой темы, потом что предстоит на практике. Слушают и школьники, и взрослые: интересно, понятно, без зубрёжки. Текст будет звучать голосом.",
  "Разделы по порядку:",
  "1) «Что это» — простое объяснение через знакомый образ из жизни, 2–3 предложения.",
  "2) «Зачем это нужно» — 3–4 предложения с горизонтом лет в десять, когда ИИ берёт на себя всё больше работы: где это знание нужно в современных технологиях и профессиях (роботы и беспилотники, энергетика и дата-центры для ИИ, чипы и электроника, космос, медицина, новые материалы — что подходит к теме), и почему человек, который понимает эту физику, будет востребован: ИИ считает и пишет, а понимать, проектировать, ставить задачи и проверять результат в реальном мире — дело человека. Примеры — мировые, без привязки к стране; можно называть известные компании и продукты, но только устойчивые факты, без дат и прогнозов, которые быстро устареют.",
  "3) «Как это работает» — суть механизма, 2–4 предложения, без формул.",
  "4) «Немного истории» — кто и как это открыл, один яркий проверенный факт. Если точных данных нет — скажи в общем, без выдуманных имён и дат.",
  "5) Разделы «Формула: …» (после двоеточия — что по ней находят, 1–3 слова): два, если в материале урока есть две формулы, один — если одна; если в уроке нет формул (биология, история, язык, программирование без расчётов), этих разделов нет совсем — не придумывай формулы. Порядок: сначала закон, который объясняет само явление, потом формула, по которой считают в опыте и задании. Только формулы из материала урока, не выдумывай. Для каждого такого раздела:",
  "   text — 4–6 предложений: откуда берётся формула и почему она именно такая (физический смысл, простое рассуждение или наглядный образ), что означает каждая буква и в чём измеряется, что будет, если одну величину увеличить. Формулу в text читай словами, как учитель вслух: «эн равно синус и делённое на синус гамма». Никаких символов формул в text.",
  "   formulas — формулы для доски (1–2 штуки): f — запись юникодом (², ³, ·, /, √, Δ, λ, φ, γ, δ, индексы ₀₁₂, дроби через «/»), без LaTeX; vars — расшифровка каждой буквы: [буква, что это, единица или «—»].",
  "   У разделов с формулами поля img нет.",
  "6) «Что будем делать на практике» — 4–6 предложений. Начни дословно: «А теперь давай попробуем выполнить практическое задание.» Пока звучит этот раздел, ученик видит на экране схему опыта из урока. Веди его за руку, простыми словами: что сейчас перед ним на схеме (какие приборы и где стоят — по описанию приборов и задания в материале урока), что именно нужно сделать — что подвинуть, переключить или поменять, что увидеть или измерить, и какую формулу применить к результату. Обращайся на «ты», тепло и с азартом. Закончи поддержкой, своими словами по смыслу: «Если что-то осталось непонятным — ничего страшного, спроси меня о чём угодно, я отвечу. Не переживай.» У этого раздела поле scheme: true.",
  "Кроме формульных разделов, у каждого раздела есть поле img: сюжет иллюстрации (1–2 предложения: кто/что в кадре, где, что происходит). Конкретная живая сцена по смыслу раздела; для истории — сам учёный за работой в своей эпохе; для практики — ученик за похожим опытом. Без надписей, схем и формул.",
  "Имена, названия и места пиши по-русски, без латинских букв (кроме букв в формулах); названия компаний и продуктов — как их принято писать по-русски (SpaceX можно латиницей). Примеры по всему уроку — мировые, не привязанные к одной стране.",
  "Ответь только JSON: {\"sections\":[{\"title\":\"Что это\",\"text\":\"…\",\"img\":\"…\"},…,{\"title\":\"Формула: угол отклонения\",\"text\":\"…\",\"formulas\":[{\"f\":\"δ = i + β − A\",\"vars\":[[\"δ\",\"угол отклонения\",\"°\"]]}]},{\"title\":\"Что будем делать на практике\",\"text\":\"…\",\"img\":\"…\",\"scheme\":true}]}",
].join("\n");
// раздел «на практике» всегда начинается одной фразой — чтобы было слышно, что это уже практическое задание
const PRACTICE_START = "А теперь давай попробуем выполнить практическое задание.";
// …а лекция — с объявления темы (17.11.2026): «Тема лекции — «Тень и полутень». Давай
// разберёмся.» Название урока берём из контекста, который присылает страница.
const lessonTopic = (ctx) => String((String(ctx || "").match(/Урок \d+:\s*([^\n]+)/) || [])[1] || "").replace(/[«»"]/g, "").trim().slice(0, 90);
function practiceFix(v, topic) {
  if (!v || !Array.isArray(v.sections)) return v;
  return { ...v, sections: v.sections.map((x, i) => {
    if (i === 0 && topic && x && !/^\s*Тема/i.test(String(x.text || ""))) {
      return { ...x, text: "Тема лекции — «" + topic + "». Давай разберёмся. " + String(x.text || "").trim() };
    }
    if (!x || !x.scheme) return x;
    let t = String(x.text || "").replace(/\s*Ну что,?\s*давай(?:те)? попробуем!?\s*/i, " ").replace(/\s+/g, " ").trim();
    if (!/^А теперь давай(?:те)? попробуем выполнить практическое задание/i.test(t)) t = PRACTICE_START + " " + t;
    return { ...x, text: t };
  }) };
}
const storyMem = new Map();
async function storyGet(key) {
  if (storyMem.has(key)) return storyMem.get(key);
  try {
    const sql = require("mssql"), pool = await db().getPool();
    const r = await pool.request().input("k", sql.NVarChar(300), key).query("SELECT body_json FROM luch.lesson_story WHERE story_key = @k");
    if (r.recordset[0]) { const v = JSON.parse(r.recordset[0].body_json); storyMem.set(key, v); return v; }
  } catch (e) { console.log("[story db] " + (e && e.message)); }
  return null;
}
async function storyPut(key, v) {
  storyMem.set(key, v);
  try {
    const sql = require("mssql"), pool = await db().getPool();
    await pool.request().input("k", sql.NVarChar(300), key).input("j", sql.NVarChar(sql.MAX), JSON.stringify(v))
      .query("IF NOT EXISTS (SELECT 1 FROM luch.lesson_story WHERE story_key = @k) INSERT luch.lesson_story (story_key, body_json) VALUES (@k, @j)");
  } catch (e) { console.log("[story db write] " + (e && e.message)); }
}
const storyPending = new Map();
function handleStory(req, res, { readBody, clientIp }) {
  const send = (code, obj) => { res.writeHead(code, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }); res.end(JSON.stringify(obj)); };
  if (req.method !== "POST") return send(405, { error: "POST" });
  (async () => {
    let b = {};
    try { b = JSON.parse(await readBody(req)) || {}; } catch { return send(400, { error: "bad json" }); }
    const key = String(b.key || "").slice(0, 280) + "|" + (LANG_NAMES[b.lang] ? b.lang : "ru");
    if (!/^\/[\w\-/]*\|\d+\|\w+$/.test(key)) return send(400, { error: "key" });
    const withF = storyFormulas(key), sk = storeKey(key);
    const have = await storyGet(sk);
    const isRu = !b.lang || b.lang === "ru", topic = isRu ? lessonTopic(b.context) : ""; // вставки «Тема лекции…» и «А теперь давай…» — только в русской лекции
    if (have) return send(200, isRu ? practiceFix(have, topic) : have);
    const block = allowed(clientIp(req));
    if (block) return send(429, { error: block });
    try {
      let p = storyPending.get(sk);
      if (!p) {
        p = (async () => {
          const j = jsonOf(await oneShot((withF ? STORY_F : STORY) + langRule(b.lang), "Урок:\n" + String(b.context || "").slice(0, MAX_CTX), withF ? 85000 : undefined));
          const sections = (j.sections || []).slice(0, withF ? 7 : 4).map((s) => {
            const formulas = (Array.isArray(s.formulas) ? s.formulas : []).slice(0, 2).filter((x) => x && x.f && String(x.f).length < 80).map((x) => ({
              f: String(x.f), vars: (Array.isArray(x.vars) ? x.vars : []).slice(0, 8).map((v) => (Array.isArray(v) ? v : []).slice(0, 3).map((t) => String(t || "").slice(0, 50))),
            }));
            return { title: String(s.title || ""), text: String(s.text || ""), img: s.img && !formulas.length ? String(s.img).slice(0, 600) : undefined, formulas: formulas.length ? formulas : undefined, scheme: s.scheme ? true : undefined, board: s.board ? String(s.board).slice(0, 6000) : undefined };
          });
          if (sections.length < 3) throw new Error("story: few sections");
          const v = { sections };
          await storyPut(sk, v);
          return v;
        })();
        storyPending.set(sk, p); p.finally(() => storyPending.delete(sk)).catch(() => {});
      }
      send(200, isRu ? practiceFix(await p, topic) : await p);
    } catch (e) { console.log("[story] " + (e && e.message)); send(502, { error: "Не получилось подготовить историю. Попробуйте ещё раз." }); }
  })().catch(() => { try { send(500, { error: "error" }); } catch { /* уже ответили */ } });
}

// ---------- главные формулы урока ----------
// POST /api/tutor/formulas { key, lang, context } → { formulas: [{ f, name, vars: [[буква, что это, единица]] }] }
// Один раз на урок, хранится в luch.lesson_story с ключом «…|f».
const FORMULAS = [
  'Ты — учитель. По материалам урока ниже выпиши главные формулы этого урока: те, по которым считают в задании и в разделе «Расчёты». От 0 до 4 штук, самые важные первыми.',
  'Пиши формулы простым текстом с юникодом: ², ³, ·, /, √, Δ, ρ, λ, η, индексы ₀₁₂, дроби через «/». Без LaTeX и без кода.',
  'Для каждой формулы: f — сама формула; name — что по ней находят (2–4 слова); vars — расшифровка каждой буквы: [буква, что это, единица измерения в СИ или «—» если безразмерная].',
  'Не выдумывай формул, которых нет в материале урока. Если урок описательный и формул в нём нет (например, биология или история) — верни пустой список.',
  'Ответь только JSON: {"formulas":[{"f":"I = q / t","name":"сила тока","vars":[["I","сила тока","А"],["q","заряд","Кл"],["t","время","с"]]}]}',
].join("\n");
function handleFormulas(req, res, { readBody, clientIp }) {
  const send = (code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); };
  if (req.method !== 'POST') return send(405, { error: 'POST' });
  (async () => {
    let b = {};
    try { b = JSON.parse(await readBody(req)) || {}; } catch { return send(400, { error: 'bad json' }); }
    const base = String(b.key || '').slice(0, 280) + '|' + (LANG_NAMES[b.lang] ? b.lang : 'ru');
    if (!/^\/[\w\-/]*\|\d+\|\w+$/.test(base)) return send(400, { error: 'key' });
    const key = base + '|f';
    const have = await storyGet(key);
    if (have) return send(200, have);
    const block = allowed(clientIp(req));
    if (block) return send(429, { error: block });
    try {
      let p = storyPending.get(key);
      if (!p) {
        p = (async () => {
          const j = jsonOf(await oneShot(FORMULAS + langRule(b.lang), "Урок:\n" + String(b.context || '').slice(0, MAX_CTX)));
          const formulas = (j.formulas || []).slice(0, 4).filter(x => x && x.f && String(x.f).length < 80).map(x => ({
            f: String(x.f), name: String(x.name || '').slice(0, 60),
            vars: (Array.isArray(x.vars) ? x.vars : []).slice(0, 8).map(v => (Array.isArray(v) ? v : []).slice(0, 3).map(t => String(t || '').slice(0, 50))),
          }));
          const v = { formulas };
          await storyPut(key, v);
          return v;
        })();
        storyPending.set(key, p); p.finally(() => storyPending.delete(key)).catch(() => {});
      }
      send(200, await p);
    } catch (e) { console.log('[formulas] ' + (e && e.message)); send(502, { error: 'Не получилось.' }); }
  })().catch(() => { try { send(500, { error: 'error' }); } catch { /* уже ответили */ } });
}

// ---------- «Закрепим?» — 4 вопроса с вариантами ответа по уроку ----------
// POST /api/tutor/quiz { key, lang, context } → { questions: [{ q, options: [..], correct, why }] }
// Один раз на урок, хранится в luch.lesson_story с ключом «…|q».
const QUIZ = [
  "Ты — добрый репетитор. Ученик только что прошёл урок (материалы ниже): послушал объяснение и сделал опыт. Составь короткий тест, чтобы закрепить знания: ровно 4 вопроса.",
  "Вопросы на понимание, а не на зубрёжку: 1) главная идея урока; 2) что произойдёт, если изменить величину (как в опыте); 3) простой расчёт по формуле урока с круглыми числами (если в уроке есть формулы; иначе — ещё вопрос на понимание); 4) где это встречается в жизни.",
  "У каждого вопроса 3–4 коротких варианта, верный ровно один, неверные — правдоподобные типичные ошибки. Верный вариант ставь на разные позиции. Вопрос не длиннее 160 символов, вариант — 60.",
  "why — одно предложение: почему верный ответ верный (объясни, а не повторяй ответ).",
  "Формулы — простым текстом с юникодом (², ·, /, Δ), без LaTeX. Только то, что есть в материале урока, без выдуманных фактов.",
  "Ответь только JSON: {\"questions\":[{\"q\":\"…\",\"options\":[\"…\",\"…\",\"…\"],\"correct\":0,\"why\":\"…\"}]}",
].join("\n");
function handleQuiz(req, res, { readBody, clientIp }) {
  const send = (code, obj) => { res.writeHead(code, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }); res.end(JSON.stringify(obj)); };
  if (req.method !== "POST") return send(405, { error: "POST" });
  (async () => {
    let b = {};
    try { b = JSON.parse(await readBody(req)) || {}; } catch { return send(400, { error: "bad json" }); }
    const base = String(b.key || "").slice(0, 280) + "|" + (LANG_NAMES[b.lang] ? b.lang : "ru");
    if (!/^\/[\w\-/]*\|\d+\|\w+$/.test(base)) return send(400, { error: "key" });
    const key = base + "|q";
    const have = await storyGet(key);
    if (have) return send(200, have);
    const block = allowed(clientIp(req));
    if (block) return send(429, { error: block });
    try {
      let p = storyPending.get(key);
      if (!p) {
        p = (async () => {
          const j = jsonOf(await oneShot(QUIZ + langRule(b.lang), "Урок:\n" + String(b.context || "").slice(0, MAX_CTX)));
          const questions = (j.questions || []).slice(0, 5).map((x) => {
            const options = (Array.isArray(x.options) ? x.options : []).slice(0, 4).map((o) => String(o || "").slice(0, 90)).filter(Boolean);
            const correct = Number.isInteger(x.correct) ? x.correct : parseInt(x.correct, 10);
            return { q: String(x.q || "").slice(0, 220), options, correct, why: String(x.why || "").slice(0, 260) };
          }).filter((x) => x.q && x.options.length >= 2 && x.correct >= 0 && x.correct < x.options.length);
          if (questions.length < 2) throw new Error("quiz: few questions");
          const v = { questions };
          await storyPut(key, v);
          return v;
        })();
        storyPending.set(key, p); p.finally(() => storyPending.delete(key)).catch(() => {});
      }
      send(200, await p);
    } catch (e) { console.log("[quiz] " + (e && e.message)); send(502, { error: "Не получилось составить вопросы." }); }
  })().catch(() => { try { send(500, { error: "error" }); } catch { /* уже ответили */ } });
}

// ---------- картинки к «Истории урока» ----------
// GET /api/tutor/story/img?k=<ключ истории с языком>&i=<раздел> → JPEG ~960px.
// Рисует Gemini один раз, сжимаем ffmpeg и храним в luch.story_image; дальше отдаём из кэша.
const STORY_IMAGE_MODEL = process.env.LUCH_IMAGE_MODEL || process.env.GEMINI_IMAGE_MODEL || "gemini-3.1-flash-image";
const IMG_STYLE = "Яркая познавательная иллюстрация к уроку. Цифровая живопись в стиле современной иллюстрированной энциклопедии: мягкий свет, тёплые сочные цвета, понятные формы, широкий кадр. Никаких надписей, букв, цифр и подписей на картинке.";
const imgMem = new Map(), imgPending = new Map();
// одинаковая громкость у всех кусков лекции и гида (EBU R128, -16 LUFS)
function evenLoudness(buf) {
  let ff; try { ff = require("ffmpeg-static"); } catch { ff = "ffmpeg"; }
  return new Promise((resolve) => {
    const p = require("child_process").spawn(ff, ["-hide_banner", "-loglevel", "error", "-i", "pipe:0", "-af", "loudnorm=I=-16:TP=-1.5:LRA=7", "-ar", "44100", "-ac", "1", "-b:a", "64k", "-f", "mp3", "pipe:1"]);
    const out = []; p.stdout.on("data", (d) => out.push(d));
    p.on("error", () => resolve(buf)); p.stdin.on("error", () => {});
    p.on("close", (code) => { const o = Buffer.concat(out); resolve(code === 0 && o.length > 500 ? o : buf); });
    p.stdin.end(buf);
  });
}
function shrinkJpeg(buf) {
  let ff; try { ff = require("ffmpeg-static"); } catch { ff = "ffmpeg"; }
  return new Promise((resolve) => {
    const p = require("child_process").spawn(ff, ["-hide_banner", "-loglevel", "error", "-i", "pipe:0", "-vf", "scale='min(960,iw)':-2", "-q:v", "6", "-f", "mjpeg", "pipe:1"]);
    const out = []; p.stdout.on("data", (d) => out.push(d));
    p.on("error", () => resolve(buf)); p.stdin.on("error", () => {});
    p.on("close", (code) => { const o = Buffer.concat(out); resolve(code === 0 && o.length > 1000 ? o : buf); });
    p.stdin.end(buf);
  });
}
async function imgGet(key, i) {
  const ck = key + "#" + i;
  if (imgMem.has(ck)) return imgMem.get(ck);
  const b = await blobGet(imgBlobName(key, i));
  if (b && b.length > 500) { const v = { mime: "image/jpeg", data: b }; imgRemember(ck, v); return v; }
  try {
    const sql = require("mssql"), pool = await db().getPool();
    const r = await pool.request().input("k", sql.NVarChar(300), key).input("i", sql.TinyInt, i).query("SELECT mime, data FROM luch.story_image WHERE story_key = @k AND idx = @i");
    if (r.recordset[0] && r.recordset[0].data && r.recordset[0].data.length > 500) { const v = { mime: r.recordset[0].mime, data: r.recordset[0].data }; imgRemember(ck, v); return v; }
  } catch (e) { console.log("[story img db] " + (e && e.message)); }
  return null;
}
function imgRemember(ck, v) { imgMem.set(ck, v); if (imgMem.size > 80) imgMem.delete(imgMem.keys().next().value); }
async function imgMake(key, i, sec) {
  const scene = sec.img || (sec.title + ". " + sec.text);
  let raw;
  const ok = serverOpenAIKey();
  if (ok) { // как scripts/luch-fill-images.js: OpenAI gpt-image-1.5 low (у Gemini кончился баланс)
    const r = await fetch("https://api.openai.com/v1/images/generations", { method: "POST", signal: AbortSignal.timeout(120000),
      headers: { Authorization: "Bearer " + ok, "Content-Type": "application/json" },
      body: JSON.stringify({ model: process.env.LUCH_OPENAI_IMAGE_MODEL || "gpt-image-1.5", prompt: IMG_STYLE + "\nСюжет: " + scene, size: "1536x1024", quality: "low", n: 1 }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.data || !j.data[0]) throw new Error("openai image " + r.status);
    raw = Buffer.from(j.data[0].b64_json, "base64");
  } else {
    const j = await gemini(STORY_IMAGE_MODEL, {
      contents: [{ role: "user", parts: [{ text: IMG_STYLE + "\nСюжет: " + scene }] }],
      generationConfig: { responseModalities: ["IMAGE"], imageConfig: { aspectRatio: "16:9" } },
    }, 120000);
    const parts = (((j.candidates || [])[0] || {}).content || {}).parts || [];
    const im = parts.find((p) => p.inline_data || p.inlineData);
    if (!im) throw new Error("no image");
    raw = Buffer.from((im.inline_data || im.inlineData).data, "base64");
  }
  const v = { mime: "image/jpeg", data: await shrinkJpeg(raw) };
  imgRemember(key + "#" + i, v);
  try {
    const sql = require("mssql"), pool = await db().getPool();
    const stored = blobOn() ? await blob().put(imgBlobName(key, i), v.data, v.mime).then(() => true).catch((e) => { console.log("[story img blob] " + (e && e.message)); return false; }) : false;
    await pool.request().input("k", sql.NVarChar(300), key).input("i", sql.TinyInt, i).input("m", sql.VarChar(40), v.mime).input("d", sql.VarBinary(sql.MAX), stored ? Buffer.alloc(0) : v.data)
      .query("IF NOT EXISTS (SELECT 1 FROM luch.story_image WHERE story_key = @k AND idx = @i) INSERT luch.story_image (story_key, idx, mime, data) VALUES (@k, @i, @m, @d)");
  } catch (e) { console.log("[story img db write] " + (e && e.message)); }
  return v;
}
function handleStoryImg(req, res, { clientIp }) {
  const u = new URL(req.url, "http://x"), key = String(u.searchParams.get("k") || "").slice(0, 300), i = parseInt(u.searchParams.get("i"), 10);
  const fail = (code, msg) => { res.writeHead(code, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" }); res.end(msg); };
  if (!/^\/[\w\-/]*\|\d+\|\w+$/.test(key) || !(i >= 0 && i < 8)) return fail(400, "bad");
  // картинки общие для всех языков: казахская/английская лекция показывает картинки русской (сюжеты те же)
  const sk = storeKey(key.replace(/\|\w+$/, "|ru"));
  (async () => {
    if (blobOn() && !imgMem.has(sk + "#" + i)) {
      const sql = require("mssql"), pool = await db().getPool();
      const has = await pool.request().input("k", sql.NVarChar(300), sk).input("i", sql.TinyInt, i).query("SELECT DATALENGTH(data) n FROM luch.story_image WHERE story_key = @k AND idx = @i").then((x) => x.recordset[0]).catch(() => null);
      if (has && !Number(has.n)) { res.writeHead(302, { Location: blob().publicUrl(imgBlobName(sk, i)), "Cache-Control": "public, max-age=86400" }); return res.end(); }
    }
    let v = await imgGet(sk, i);
    if (!v && u.searchParams.get("cached")) return fail(404, "not cached"); // превью на панели «Теория»: только готовые, не рисуем заново
    if (!v) {
      // русской лекции ещё нет (открывали только на казахском) — рисуем по тексту той, что есть; храним под общим ключом
      const story = (await storyGet(sk)) || (await storyGet(storeKey(key)));
      if (!story || !story.sections[i] || story.sections[i].formulas) return fail(404, "no story");
      const ck = sk + "#" + i;
      let p = imgPending.get(ck);
      if (!p) {
        const block = allowed(clientIp(req));
        if (block) return fail(429, block);
        p = imgMake(sk, i, story.sections[i]); imgPending.set(ck, p); p.finally(() => imgPending.delete(ck)).catch(() => {});
      }
      v = await p;
    }
    res.writeHead(200, { "Content-Type": v.mime, "Content-Length": v.data.length, "Cache-Control": "public, max-age=31536000, immutable" });
    res.end(v.data);
  })().catch((e) => { console.log("[story img] " + (e && e.message)); try { fail(502, "error"); } catch { /* уже ответили */ } });
}

// ---------- перевод интерфейса страниц «Луча» ----------
// POST /api/luch/i18n { lang: "en"|"kk"|"es", texts: ["русская строка", …] } → { tr: ["перевод", …] }
// Кэш: память процесса + таблица luch.i18n; модель вызывается только для новых строк.
const I18N_LANGS = { en: "English", kk: "Kazakh (Қазақ тілі, Cyrillic script)", es: "Spanish (Español)" };
const i18nMem = new Map(); // `${lang}:${hash}` → перевод
const sha1 = (s) => require("crypto").createHash("sha1").update(s).digest("hex");
const i18nHits = new Map();
function i18nAllowed(ip) {
  const now = Date.now(), h = (i18nHits.get(ip) || []).filter((t) => now - t < 3600e3);
  if (h.length >= 1500) return false;
  h.push(now); i18nHits.set(ip, h);
  if (i18nHits.size > 5000) for (const [k, v] of i18nHits) if (!v.some((t) => now - t < 3600e3)) i18nHits.delete(k);
  return true;
}
let dbMod = null;
const db = () => { if (!dbMod) dbMod = require("./db.js"); return dbMod; };
async function i18nFromDb(lang, hashes) {
  const sql = require("mssql"), pool = await db().getPool();
  const r = await pool.request().input("lang", sql.NVarChar(8), lang).input("j", sql.NVarChar(sql.MAX), JSON.stringify(hashes))
    .query("SELECT i.src_hash, i.dst FROM luch.i18n i JOIN OPENJSON(@j) j ON j.value = i.src_hash WHERE i.lang = @lang");
  return r.recordset;
}
async function i18nToDb(lang, rows) {
  const sql = require("mssql"), pool = await db().getPool();
  await pool.request().input("lang", sql.NVarChar(8), lang).input("j", sql.NVarChar(sql.MAX), JSON.stringify(rows)).query(`
    MERGE luch.i18n AS t USING (SELECT * FROM OPENJSON(@j) WITH (h CHAR(40), s NVARCHAR(MAX), d NVARCHAR(MAX))) AS s
      ON t.src_hash = s.h AND t.lang = @lang
    WHEN NOT MATCHED THEN INSERT (src_hash, lang, src, dst) VALUES (s.h, @lang, s.s, s.d);`);
}
async function i18nModel(lang, texts) {
  const system = [
    "You translate the interface and lesson texts of Open School AI, an interactive school learning site (physics, maths, chemistry, biology, computer science, grades 5–11), from Russian into " + I18N_LANGS[lang] + ".",
    "Rules: natural, friendly language for school students; keep numbers, units (convert unit abbreviations to the target language's standard ones: Н→N, см→cm, кг→kg, с→s), formulas, chemical formulas, symbols, emoji, punctuation at the edges and leading/trailing spaces exactly as in the source. Keep proper names of Kazakhstan places/companies. The site name is Open School AI (also written «Луч» in old texts): always write it as Open School AI. If a string is a single letter/variable or has nothing to translate, return it unchanged.",
    "Placeholders like {0}, {1} stand for numbers: keep every placeholder exactly once, unchanged (you may move it if the target grammar needs it).",
    "Input: a JSON array of strings. Output: ONLY a JSON array of the same length with translations in the same order.",
  ].join("\n");
  const user = JSON.stringify(texts);
  let out = "";
  const viaClaude = async () => {
    const c = claudeClient(); if (!c) throw new Error("no_model_key");
    const r = await c.messages.create({ model: process.env.LUCH_I18N_CLAUDE || USER_CLAUDE_MODEL, max_tokens: 16000, system, messages: [{ role: "user", content: user }] });
    return (r.content || []).filter((x) => x.type === "text").map((x) => x.text).join("");
  };
  out = await viaClaude(); // переводит только Claude (Gemini для интерфейса не используем)
  const a = out.indexOf("["), z = out.lastIndexOf("]");
  const arr = JSON.parse(out.slice(a, z + 1));
  if (!Array.isArray(arr) || arr.length !== texts.length) throw new Error("i18n: length mismatch " + (arr && arr.length) + "/" + texts.length);
  return arr.map((x, i) => (typeof x === "string" && x.trim() ? x : texts[i]));
}
let missReady = null;
async function i18nMiss(lang, rows) {
  const sql = require("mssql"), pool = await db().getPool();
  if (!missReady) missReady = pool.request().query("IF OBJECT_ID('luch.i18n_miss') IS NULL CREATE TABLE luch.i18n_miss (src_hash CHAR(40) NOT NULL, lang NVARCHAR(8) NOT NULL, src NVARCHAR(MAX) NOT NULL, hits INT NOT NULL DEFAULT 1, created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(), CONSTRAINT PK_i18n_miss PRIMARY KEY (src_hash, lang))").catch((e) => { missReady = null; throw e; });
  await missReady;
  await pool.request().input("lang", sql.NVarChar(8), lang).input("j", sql.NVarChar(sql.MAX), JSON.stringify(rows)).query(`
    MERGE luch.i18n_miss AS t USING (SELECT * FROM OPENJSON(@j) WITH (h CHAR(40), s NVARCHAR(MAX))) AS s ON t.src_hash = s.h AND t.lang = @lang
    WHEN MATCHED THEN UPDATE SET hits = t.hits + 1
    WHEN NOT MATCHED THEN INSERT (src_hash, lang, src) VALUES (s.h, @lang, s.s);`);
}
const i18nPending = new Map(); // одна и та же строка, запрошенная разными посетителями одновременно, переводится один раз
async function translate(lang, texts) {
  const res = new Array(texts.length), need = [], hashes = texts.map(sha1);
  texts.forEach((t, i) => { const v = i18nMem.get(lang + ":" + hashes[i]); if (v !== undefined) res[i] = v; });
  let miss = [...new Set(hashes.filter((h, i) => res[i] === undefined))];
  if (miss.length) {
    try { for (const r of await i18nFromDb(lang, miss)) i18nMem.set(lang + ":" + r.src_hash, r.dst); } catch (e) { console.log("[i18n db] " + (e && e.message)); }
    texts.forEach((t, i) => { const v = i18nMem.get(lang + ":" + hashes[i]); if (v !== undefined) res[i] = v; else if (!need.some((n) => n.h === hashes[i])) need.push({ h: hashes[i], s: t }); });
  }
  if (need.length && !claudeClient()) { i18nMiss(lang, need.map((x) => ({ h: x.h, s: x.s }))).catch((e) => console.log("[i18n miss] " + (e && e.message))); need.length = 0; }
  const parts = [];
  for (let k = 0; k < need.length; k += 30) parts.push(need.slice(k, k + 30));
  const one = async (part) => {
    const key = lang + ":" + part.map((p) => p.h).join(",");
    let p = i18nPending.get(key);
    if (!p) { p = i18nModel(lang, part.map((x) => x.s)); i18nPending.set(key, p); p.finally(() => i18nPending.delete(key)).catch(() => {}); }
    let tr;
    try { tr = await p; } catch (e) { console.log("[i18n] " + (e && e.message)); return; }
    const rows = part.map((x, i) => ({ h: x.h, s: x.s, d: tr[i] }));
    rows.forEach((r) => i18nMem.set(lang + ":" + r.h, r.d));
    i18nToDb(lang, rows).catch((e) => console.log("[i18n db write] " + (e && e.message)));
  };
  for (let k = 0; k < parts.length; k += 4) await Promise.all(parts.slice(k, k + 4).map(one));
  return texts.map((t, i) => (res[i] !== undefined ? res[i] : i18nMem.get(lang + ":" + hashes[i]) ?? null)); // null — не перевелось (модель недоступна): клиент не кэширует и спросит снова
}
function handleI18n(req, res, { readBody, clientIp }) {
  const send = (code, obj) => { res.writeHead(code, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }); res.end(JSON.stringify(obj)); };
  if (req.method !== "POST") return send(405, { error: "POST" });
  (async () => {
    let b = {};
    try { b = JSON.parse(await readBody(req)) || {}; } catch { return send(400, { error: "bad json" }); }
    const lang = String(b.lang || "");
    if (!I18N_LANGS[lang]) return send(400, { error: "lang" });
    const texts = (Array.isArray(b.texts) ? b.texts : []).slice(0, 200).map((t) => String(t).slice(0, 1500));
    if (!texts.length) return send(200, { tr: [] });
    if (!i18nAllowed(clientIp(req))) return send(429, { error: "too many" });
    try { send(200, { tr: await translate(lang, texts) }); }
    catch (e) { console.log("[i18n] " + (e && e.message)); send(502, { error: "translate failed" }); }
  })().catch(() => { try { send(500, { error: "error" }); } catch { /* уже ответили */ } });
}

module.exports = { handle, handleI18n, oneShot, jsonOf };

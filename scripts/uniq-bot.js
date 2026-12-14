// Many Reels — бот уникализации рилсов (свой вместо @oh_reels_bot).
//
// Два режима:
//  • обычный — как у конкурента: зум 3–6 % со сдвигом кадра, темп ±1.5–3 %,
//    цвет, зерно, звук 48 кГц, чистые метаданные, HDR → SDR;
//  • усиленный — то, что сильнее меняет «слепок» ролика для сравнения кадров
//    (Meta сравнивает картинку целиком и по времени, метаданные и лёгкий
//    цвет почти ничего не дают): срез начала 0.3–0.8 с, другая раскладка
//    кадра (уменьшение на размытом фоне со сдвигом или кроп с наклоном),
//    другая частота кадров, сдвиг тона голоса отдельно от темпа.
// Плюс «3 копии для пробных Reels» — три разные усиленные копии сразу.
//
// Облачный Bot API: скачать можно файл до 20 МБ, отправить до 50 МБ — битрейт
// подстраиваем под длину. Обработка по одной за раз, чтобы ffmpeg не съел
// процессор остального сервера.
const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawn } = require("child_process");

const MAX_IN = 20 * 1024 * 1024;
const MAX_OUT_MB = 45;
const MAX_SEC = 180;
let FF;
try { FF = require("ffmpeg-static"); } catch { FF = "ffmpeg"; }

function webhookSecret(token) {
  return crypto.createHash("sha256").update("uniq-webhook:" + String(token)).digest("hex").slice(0, 32);
}

function api(token, method, body) {
  return fetch("https://api.telegram.org/bot" + token + "/" + method, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(20000),
  }).then((r) => r.json()).catch((e) => ({ ok: false, description: e.message }));
}

const COMMANDS = [{ command: "start", description: "Как пользоваться" }];
const PROFILE = {
  description: "Пришли свой рилс файлом — верну уникальные копии для повторной публикации и пробных Reels: другой кадр, темп, цвет, звук и чистые метаданные.",
  short_description: "Уникальные копии твоих рилсов для пробных Reels",
};
const HELLO =
  "Пришли рилс <b>файлом</b> (скрепка → «Файл»), чтобы Telegram не сжал качество. MP4 или MOV, до 20 МБ и 3 минут.\n\n" +
  "Потом выбери режим:\n" +
  "• <b>Обычная</b> — чуть другой кадр, темп, цвет и звук. Выглядит как оригинал.\n" +
  "• <b>Усиленная</b> — заметнее: срезано начало, другая раскладка кадра, частота кадров и тон звука.\n" +
  "• <b>3 копии</b> — три разные усиленные копии сразу, под серию пробных Reels.\n\n" +
  "Работает для <b>своих</b> роликов: снимает пометку «уже публиковалось». Чужое видео оригинальным для Instagram это не сделает — для этого нужна своя озвучка или новый смысл.";

// file_id длинный, в callback_data (64 байта) не влезает — держим по короткому ключу.
const sources = new Map();
function remember(fileId, name, size) {
  const k = crypto.randomBytes(5).toString("hex");
  sources.set(k, { fileId, name, size, n: 0, at: Date.now() });
  for (const [kk, v] of sources) if (Date.now() - v.at > 2 * 864e5) sources.delete(kk);
  return k;
}

const modeKeyboard = (key) => ({ inline_keyboard: [
  [{ text: "✨ Обычная", callback_data: `go:${key}:n` }, { text: "💪 Усиленная", callback_data: `go:${key}:s` }],
  [{ text: "📦 3 копии для пробных Reels", callback_data: `go:${key}:b` }],
] });

// Очередь: одна обработка за раз.
let chain = Promise.resolve();
let waiting = 0;
function enqueue(fn) {
  waiting++;
  const p = chain.then(fn).finally(() => { waiting--; });
  chain = p.catch(() => {});
  return p;
}

function run(args) {
  return new Promise((resolve, reject) => {
    const p = spawn(FF, args, { stdio: ["ignore", "ignore", "pipe"] });
    let err = "";
    p.stderr.on("data", (d) => { err = (err + d).slice(-4000); });
    p.on("error", reject);
    p.on("close", (code) => resolve({ code, err }));
  });
}

async function probe(src) {
  const r = await run(["-hide_banner", "-i", src]);
  const m = /Duration: (\d+):(\d+):([\d.]+)/.exec(r.err);
  return {
    hdr: /arib-std-b67|smpte2084/.test(r.err),
    audio: /Audio:/.test(r.err),
    video: /Video:/.test(r.err),
    sec: m ? (+m[1]) * 3600 + (+m[2]) * 60 + parseFloat(m[3]) : 0,
  };
}

const U = (a, b) => a + Math.random() * (b - a);
const sign = () => (Math.random() < 0.5 ? -1 : 1);
const f = (x, d = 3) => x.toFixed(d);
const TONE = "zscale=t=linear:npl=100,format=gbrpf32le,zscale=p=bt709,tonemap=hable:desat=0,zscale=t=bt709:m=bt709:r=tv,format=yuv420p";

// Собирает аргументы ffmpeg. strong=false — обычная копия, true — усиленная.
function plan(src, dst, info, strong) {
  const speed = 1 + sign() * U(0.015, 0.03);
  const skip = strong && info.sec > 4 ? U(0.3, 0.8) : 0;
  const fps = strong ? (Math.random() < 0.5 ? 25 : 30) : 30;
  const grade = [
    `eq=brightness=${f(U(0.01, 0.04))}:contrast=${f(U(1.02, 1.06))}:saturation=${f(U(1.05, 1.15))}:gamma=${f(U(0.96, 1.04))}`,
    `hue=h=${f(U(-4, 4), 2)}`,
    `noise=alls=${2 + Math.floor(Math.random() * 3)}:allf=t`,
    `setpts=PTS/${f(speed, 4)}`,
    `fps=${fps}`,
  ].join(",");
  const pre = info.hdr ? TONE + "," : "";
  let fc;
  if (!strong) {
    const z = f(U(1.03, 1.06), 4), ox = f(U(0.2, 0.8)), oy = f(U(0.2, 0.8));
    fc = `[0:v]${pre}scale=iw*${z}:ih*${z},crop=iw/${z}:ih/${z}:(iw-iw/${z})*${ox}:(ih-ih/${z})*${oy},` +
         `scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,setsar=1,${grade}[v]`;
  } else if (Math.random() < 0.5) {
    // Уменьшенный кадр на размытом фоне из того же ролика, сдвинут по вертикали.
    const k = U(0.86, 0.92), w = 2 * Math.round(1080 * k / 2), h = 2 * Math.round(1920 * k / 2);
    const x = Math.round((1080 - w) / 2 + sign() * U(0, 0.3) * (1080 - w) / 2);
    const y = Math.round((1920 - h) / 2 + sign() * U(0.3, 1) * (1920 - h) / 2);
    fc = `[0:v]${pre}scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,setsar=1,split[a][b];` +
         `[a]scale=270:480,boxblur=12:2,scale=1080:1920,eq=brightness=-0.08[bg];[b]scale=${w}:${h}[fg];` +
         `[bg][fg]overlay=${x}:${y},${grade}[v]`;
  } else {
    // Кроп 9–12 % с наклоном 0.6–1.5°: углы без чёрного (запас зума покрывает поворот).
    const ang = sign() * U(0.6, 1.5) * Math.PI / 180;
    const z = 1 / U(0.88, 0.91), ox = f(U(0.25, 0.75)), oy = f(U(0.25, 0.75));
    fc = `[0:v]${pre}scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,setsar=1,` +
         `rotate=${f(ang, 5)}:fillcolor=black,` +
         `crop=iw/${f(z, 4)}:ih/${f(z, 4)}:(iw-iw/${f(z, 4)})*${ox}:(ih-ih/${f(z, 4)})*${oy},scale=1080:1920,${grade}[v]`;
  }
  const out = Math.max(info.sec - skip, 1) / speed;
  const vMbit = Math.max(2, Math.min(10, (MAX_OUT_MB * 8) / out - 0.25));
  const a = ["-hide_banner", "-loglevel", "error", "-y"];
  if (skip) a.push("-ss", f(skip));
  a.push("-i", src, "-map_metadata", "-1", "-map_chapters", "-1", "-filter_complex", fc, "-map", "[v]");
  if (info.audio) {
    let af = `atempo=${f(speed, 4)}`;
    if (strong) { // тон ±0.3–0.6 полутона отдельно от темпа
      const p = Math.pow(2, sign() * U(0.3, 0.6) / 12);
      af = `asetrate=48000*${f(p, 5)},aresample=48000,atempo=${f(speed / p, 4)}`;
    }
    a.push("-map", "0:a:0?", "-af", `aresample=48000,${af},volume=${f(U(0.95, 1.05))}`, "-c:a", "aac", "-b:a", "192k", "-ar", "48000");
  }
  a.push("-c:v", "libx264", "-preset", "veryfast", "-crf", String(18 + Math.floor(Math.random() * 3)),
    "-maxrate", f(vMbit, 1) + "M", "-bufsize", f(vMbit * 2, 1) + "M",
    "-pix_fmt", "yuv420p", "-movflags", "+faststart", dst);
  return a;
}

async function uniqualize(src, dst, info, strong) {
  let r = await run(plan(src, dst, info, strong));
  if (r.code && info.hdr) r = await run(plan(src, dst, { ...info, hdr: false }, strong)); // сборка без zscale
  if (r.code) throw new Error("ffmpeg: " + r.err.slice(-300));
}

async function sendFile(token, chatId, file, name, caption, replyMarkup) {
  const fd = new FormData();
  fd.append("chat_id", String(chatId));
  fd.append("caption", caption);
  fd.append("parse_mode", "HTML");
  if (replyMarkup) fd.append("reply_markup", JSON.stringify(replyMarkup));
  fd.append("document", new Blob([fs.readFileSync(file)], { type: "video/mp4" }), name);
  return fetch("https://api.telegram.org/bot" + token + "/sendDocument", { method: "POST", body: fd, signal: AbortSignal.timeout(180000) })
    .then((r) => r.json()).catch((e) => ({ ok: false, description: e.message }));
}

// Одно сообщение-статус, которое мы правим по ходу работы.
function status(token, chatId) {
  let id = null, last = "";
  return {
    async set(text) {
      if (text === last) return;
      last = text;
      if (id) return api(token, "editMessageText", { chat_id: chatId, message_id: id, text });
      const r = await api(token, "sendMessage", { chat_id: chatId, text });
      id = r.result && r.result.message_id;
    },
    done() { if (id) api(token, "deleteMessage", { chat_id: chatId, message_id: id }); },
  };
}

async function job(token, chatId, key, src, mode, st) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "uniq-"));
  const inp = path.join(dir, "in");
  try {
    await st.set("📥 Скачиваю ролик…");
    const g = await api(token, "getFile", { file_id: src.fileId });
    if (!g.ok) throw new Error("getFile: " + g.description);
    const r = await fetch("https://api.telegram.org/file/bot" + token + "/" + g.result.file_path, { signal: AbortSignal.timeout(120000) });
    fs.writeFileSync(inp, Buffer.from(await r.arrayBuffer()));
    const info = await probe(inp);
    if (!info.video) { st.done(); return api(token, "sendMessage", { chat_id: chatId, text: "Это не похоже на видео. Пришли MP4 или MOV." }); }
    if (info.sec > MAX_SEC + 1) { st.done(); return api(token, "sendMessage", { chat_id: chatId, text: "Ролик длиннее 3 минут — пока беру только до 180 секунд." }); }
    const count = mode === "b" ? 3 : 1, strong = mode !== "n";
    const base = (src.name || "reel").replace(/\.[^.]+$/, "").replace(/[^\wЀ-ӿ-]+/g, "_").slice(0, 40) || "reel";
    const perCopy = Math.max(20, Math.round(info.sec * 4));
    for (let i = 1; i <= count; i++) {
      src.n += 1;
      const out = path.join(dir, `out${i}.mp4`);
      await st.set(`⚙️ Делаю ${strong ? "усиленную " : ""}копию${count > 1 ? ` ${i} из ${count}` : ""}… обычно до ${Math.ceil(perCopy / 60 * 1.2)} мин`);
      const t0 = Date.now();
      await uniqualize(inp, out, info, strong);
      await st.set(`📤 Отправляю${count > 1 ? ` копию ${i} из ${count}` : ""}…`);
      const mb = (fs.statSync(out).size / 1048576).toFixed(1);
      const sec = Math.round((Date.now() - t0) / 1000);
      const last = i === count;
      await sendFile(token, chatId, out, `${base}_${strong ? "s" : "n"}${src.n}.mp4`,
        `${strong ? "💪 Усиленная" : "✨ Обычная"} копия №${src.n} · ${mb} МБ · ${sec} с` + (info.hdr && i === 1 ? "\nHDR переведён в обычный цвет." : ""),
        last ? { inline_keyboard: [
          [{ text: "🔁 Ещё обычная", callback_data: `go:${key}:n` }, { text: "💪 Ещё усиленная", callback_data: `go:${key}:s` }],
          [{ text: "📦 Ещё 3 копии", callback_data: `go:${key}:b` }],
        ] } : null);
      fs.rmSync(out, { force: true });
    }
    st.done();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function start(token, chatId, key, src, mode) {
  const st = status(token, chatId);
  if (waiting) st.set(`⏳ В очереди, перед тобой ${waiting}. Пришлю, как будет готово.`);
  enqueue(() => job(token, chatId, key, src, mode, st)).catch((e) => {
    console.error("[uniq-bot]", e.message);
    st.done();
    api(token, "sendMessage", { chat_id: chatId, text: "Не получилось обработать ролик. Попробуй ещё раз или пришли другой файл." });
  });
}

// allowed — список id, кому можно пользоваться (null — всем).
async function handleUpdate(token, u, allowed) {
  const who = String((u.message && u.message.from && u.message.from.id) || (u.callback_query && u.callback_query.from.id) || "");
  const closed = allowed && allowed.length && !allowed.includes(who);
  if (u.callback_query) {
    const q = u.callback_query, chatId = q.message && q.message.chat.id;
    const [kind, key, mode] = String(q.data || "").split(":");
    if (kind !== "go" || closed) return api(token, "answerCallbackQuery", { callback_query_id: q.id });
    const src = sources.get(key);
    if (!src) return api(token, "answerCallbackQuery", { callback_query_id: q.id, text: "Исходник забыт — пришли ролик ещё раз", show_alert: true });
    api(token, "answerCallbackQuery", { callback_query_id: q.id, text: "Принято" });
    // Убираем кнопки выбора режима у сообщения, чтобы не нажать дважды.
    if (q.message && !q.message.document) api(token, "editMessageReplyMarkup", { chat_id: chatId, message_id: q.message.message_id, reply_markup: { inline_keyboard: [] } });
    src.at = Date.now();
    return start(token, chatId, key, src, ["n", "s", "b"].includes(mode) ? mode : "n");
  }
  const m = u.message;
  if (!m) return;
  const chatId = m.chat.id;
  if (closed) return api(token, "sendMessage", { chat_id: chatId, text: "Бот пока в закрытом тесте. Скоро откроем." });
  const file = m.document || m.video;
  if (!file) return api(token, "sendMessage", { chat_id: chatId, text: HELLO, parse_mode: "HTML" });
  if (m.document && !/^video\//.test(m.document.mime_type || "") && !/\.(mp4|mov|m4v)$/i.test(m.document.file_name || "")) {
    return api(token, "sendMessage", { chat_id: chatId, text: "Нужен видеофайл MP4 или MOV." });
  }
  if ((file.file_size || 0) > MAX_IN) {
    return api(token, "sendMessage", { chat_id: chatId, text: `Файл ${(file.file_size / 1048576).toFixed(0)} МБ, а беру до 20 МБ. Сожми ролик или пришли версию для телефона.` });
  }
  const key = remember(file.file_id, file.file_name || "reel.mp4", file.file_size);
  const note = m.video ? "\n\n⚠️ Ролик пришёл как видео, Telegram мог его сжать. Для лучшего качества шли файлом." : "";
  return api(token, "sendMessage", { chat_id: chatId, text: "Как обработать?" + note, reply_markup: modeKeyboard(key) });
}

module.exports = { api, webhookSecret, handleUpdate, probe, uniqualize, COMMANDS, PROFILE };

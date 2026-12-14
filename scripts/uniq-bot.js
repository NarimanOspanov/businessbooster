// Бот уникализации рилсов (свой вместо @oh_reels_bot). Принимает видео файлом,
// возвращает копию: другой зум и кадр, темп ±1.5–3 %, цвет, зерно, звук 48 кГц,
// чистые метаданные, HDR → SDR. Та же логика, что blog/reels/uniq.py.
//
// Облачный Bot API: скачать можно файл до 20 МБ. Обработка по одной за раз,
// чтобы ffmpeg не съел процессор остального сервера.
const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawn } = require("child_process");

const MAX_IN = 20 * 1024 * 1024;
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
  description: "Пришли рилс файлом — верну уникальную копию для повторной публикации: другой кадр, темп, цвет и чистые метаданные.",
  short_description: "Уникальные копии рилсов для повторной публикации",
};
const HELLO =
  "Пришли рилс <b>файлом</b> (скрепка → «Файл»), чтобы Telegram не сжал качество. MP4 или MOV, до 20 МБ и 3 минут.\n\n" +
  "Верну копию: чуть другой кадр и темп, подправленный цвет, звук и чистые метаданные. Каждая копия отличается от предыдущей.\n\n" +
  "Тяжелее 20 МБ — сожми или пришли версию для телефона.";

// file_id длинный, в callback_data (64 байта) не влезает — держим по короткому ключу.
const sources = new Map();
function remember(fileId, name) {
  const k = crypto.randomBytes(5).toString("hex");
  sources.set(k, { fileId, name, n: 1, at: Date.now() });
  for (const [kk, v] of sources) if (Date.now() - v.at > 2 * 864e5) sources.delete(kk);
  return k;
}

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

async function uniqualize(src, dst, info) {
  const zoom = U(1.03, 1.06), ox = U(0.2, 0.8), oy = U(0.2, 0.8);
  const speed = 1 + (Math.random() < 0.5 ? -1 : 1) * U(0.015, 0.03);
  const z = zoom.toFixed(4);
  const v = [
    `scale=iw*${z}:ih*${z}`,
    `crop=iw/${z}:ih/${z}:(iw-iw/${z})*${ox.toFixed(3)}:(ih-ih/${z})*${oy.toFixed(3)}`,
    "scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,setsar=1",
    `eq=brightness=${U(0.01, 0.04).toFixed(3)}:contrast=${U(1.02, 1.06).toFixed(3)}:saturation=${U(1.05, 1.15).toFixed(3)}:gamma=${U(0.96, 1.04).toFixed(3)}`,
    `hue=h=${U(-4, 4).toFixed(2)}`,
    `noise=alls=${2 + Math.floor(Math.random() * 3)}:allf=t`,
    `setpts=PTS/${speed.toFixed(4)}`,
    "fps=30",
  ];
  const tone = "zscale=t=linear:npl=100,format=gbrpf32le,zscale=p=bt709,tonemap=hable:desat=0,zscale=t=bt709:m=bt709:r=tv,format=yuv420p";
  const build = (vf) => {
    const a = ["-hide_banner", "-loglevel", "error", "-y", "-i", src, "-map_metadata", "-1", "-map_chapters", "-1", "-vf", vf];
    if (info.audio) a.push("-af", `atempo=${speed.toFixed(4)},aresample=48000,volume=${U(0.95, 1.05).toFixed(3)}`, "-c:a", "aac", "-b:a", "192k", "-ar", "48000");
    a.push("-c:v", "libx264", "-preset", "veryfast", "-crf", String(19 + Math.floor(Math.random() * 3)), "-maxrate", "10M", "-bufsize", "20M",
      "-pix_fmt", "yuv420p", "-movflags", "+faststart", dst);
    return a;
  };
  let r = await run(build((info.hdr ? tone + "," : "") + v.join(",")));
  if (r.code && info.hdr) r = await run(build(v.join(","))); // сборка без zscale
  if (r.code) throw new Error("ffmpeg: " + r.err.slice(-300));
}

async function sendFile(token, chatId, file, name, caption, replyMarkup) {
  const fd = new FormData();
  fd.append("chat_id", String(chatId));
  fd.append("caption", caption);
  fd.append("parse_mode", "HTML");
  if (replyMarkup) fd.append("reply_markup", JSON.stringify(replyMarkup));
  fd.append("document", new Blob([fs.readFileSync(file)], { type: "video/mp4" }), name);
  return fetch("https://api.telegram.org/bot" + token + "/sendDocument", { method: "POST", body: fd, signal: AbortSignal.timeout(120000) })
    .then((r) => r.json()).catch((e) => ({ ok: false, description: e.message }));
}

async function process1(token, chatId, src) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "uniq-"));
  const inp = path.join(dir, "in"), out = path.join(dir, "out.mp4");
  try {
    const f = await api(token, "getFile", { file_id: src.fileId });
    if (!f.ok) throw new Error("getFile: " + f.description);
    const r = await fetch("https://api.telegram.org/file/bot" + token + "/" + f.result.file_path, { signal: AbortSignal.timeout(120000) });
    fs.writeFileSync(inp, Buffer.from(await r.arrayBuffer()));
    const info = await probe(inp);
    if (!info.video) return api(token, "sendMessage", { chat_id: chatId, text: "Это не похоже на видео. Пришли MP4 или MOV." });
    if (info.sec > MAX_SEC + 1) return api(token, "sendMessage", { chat_id: chatId, text: "Ролик длиннее 3 минут — пока беру только до 180 секунд." });
    const t0 = Date.now();
    await uniqualize(inp, out, info);
    const base = (src.name || "reel").replace(/\.[^.]+$/, "").replace(/[^\wЀ-ӿ-]+/g, "_").slice(0, 40) || "reel";
    const sec = Math.round((Date.now() - t0) / 1000);
    const mb = (fs.statSync(out).size / 1048576).toFixed(1);
    return sendFile(token, chatId, out, `${base}_copy${src.n}.mp4`,
      `✨ Копия №${src.n} готова · ${mb} МБ · ${sec} с` + (info.hdr ? "\nHDR переведён в обычный цвет." : ""),
      { inline_keyboard: [[{ text: "🔁 Ещё одна копия", callback_data: "again:" + src.key }]] });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function start(token, chatId, src) {
  const ahead = waiting;
  if (ahead) api(token, "sendMessage", { chat_id: chatId, text: `⏳ В очереди, перед тобой ${ahead}. Пришлю, как будет готово.` });
  else api(token, "sendMessage", { chat_id: chatId, text: "⚙️ Обрабатываю, обычно 20–60 секунд…" });
  enqueue(() => process1(token, chatId, src)).catch((e) => {
    console.error("[uniq-bot]", e.message);
    api(token, "sendMessage", { chat_id: chatId, text: "Не получилось обработать ролик. Попробуй ещё раз или пришли другой файл." });
  });
}

// allowed — список id, кому можно пользоваться (пока только админы).
async function handleUpdate(token, u, allowed) {
  if (u.callback_query) {
    const q = u.callback_query, chatId = q.message && q.message.chat.id;
    const [kind, key] = String(q.data || "").split(":");
    if (kind !== "again") return api(token, "answerCallbackQuery", { callback_query_id: q.id });
    const src = sources.get(key);
    if (!src) return api(token, "answerCallbackQuery", { callback_query_id: q.id, text: "Исходник забыт, пришли ролик ещё раз", show_alert: true });
    api(token, "answerCallbackQuery", { callback_query_id: q.id });
    src.n += 1; src.at = Date.now();
    return start(token, chatId, { ...src, key });
  }
  const m = u.message;
  if (!m) return;
  const chatId = m.chat.id;
  if (allowed && allowed.length && !allowed.includes(String(m.from && m.from.id))) {
    return api(token, "sendMessage", { chat_id: chatId, text: "Бот пока в закрытом тесте. Скоро откроем." });
  }
  const file = m.document || m.video;
  if (!file) return api(token, "sendMessage", { chat_id: chatId, text: HELLO, parse_mode: "HTML" });
  if (m.document && !/^video\//.test(m.document.mime_type || "") && !/\.(mp4|mov|m4v)$/i.test(m.document.file_name || "")) {
    return api(token, "sendMessage", { chat_id: chatId, text: "Нужен видеофайл MP4 или MOV." });
  }
  if ((file.file_size || 0) > MAX_IN) {
    return api(token, "sendMessage", { chat_id: chatId, text: `Файл ${(file.file_size / 1048576).toFixed(0)} МБ, а беру до 20 МБ. Сожми ролик или пришли версию для телефона.` });
  }
  const name = file.file_name || "reel.mp4";
  const key = remember(file.file_id, name);
  return start(token, chatId, { fileId: file.file_id, name, n: 1, key });
}

module.exports = { api, webhookSecret, handleUpdate, probe, uniqualize, COMMANDS, PROFILE };

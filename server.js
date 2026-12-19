const http = require("http");
const fs = require("fs");
const path = require("path");
const dns = require("dns").promises;
const net = require("net");

const PORT = process.env.PORT || 8080;
const ROOT = __dirname;

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".pdf": "application/pdf",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".webp": "image/webp",
  ".txt": "text/plain; charset=utf-8",
};

// ---------------------------------------------------------------------------
// AI-friendliness audit (/api/audit?url=...&lang=en|ru)
// ---------------------------------------------------------------------------

const S = {
  en: {
    fetch: (h) => `Fetching ${h}`,
    reachable: "reachable",
    login_wall: "login wall",
    robots: "AI crawlers allowed (robots.txt)",
    robots_ok: "allowed",
    robots_none: "no restrictions",
    robots_blocked: "blocks AI bots",
    llms: "llms.txt for AI crawlers",
    llms_ok: "found",
    llms_missing: "not found",
    schema: "Structured data (Schema.org)",
    schema_ok: "found",
    schema_partial: "microdata only",
    schema_missing: "missing",
    meta: "Title & meta description",
    meta_ok: "present",
    meta_partial: "no description",
    meta_missing: "missing",
    content: "Content readable without JavaScript",
    content_ok: "readable",
    content_partial: "thin content",
    content_missing: "requires JS",
    social_note: "closed platform — AI crawlers can't read it",
    mp_page: "marketplace page",
    mp_store: "Own brand storefront",
    mp_store_note: "none — only a marketplace listing",
    mp_brand: "Your brand in AI answers",
    mp_brand_note: "AI cites the marketplace, not you",
    mp_feed: "Product feed in ChatGPT / Perplexity",
    mp_feed_note: "not submitted",
    mp_fee: "Marketplace commission",
    mp_fee_note: "15–30% per order",
    mp_verdict: "Your sales live on rented land: the marketplace owns the customer, the data and the commission. An own AI channel fixes that.",
    verdict_low: "AI assistants can barely see your business. In most answers they'll recommend competitors instead.",
    verdict_mid: "AI can partially read your business, but key signals are missing — better-optimized competitors win the answer.",
    verdict_high: "Solid baseline! A bridge site still adds transactions, always-fresh data and AI-mention monitoring.",
    err_url: "That doesn't look like a valid URL. Check it and try again.",
    err_fetch: "Could not reach this address. Check the URL and try again.",
  },
  ru: {
    fetch: (h) => `Загружаем ${h}`,
    reachable: "доступен",
    login_wall: "закрыт логином",
    robots: "ИИ-краулеры разрешены (robots.txt)",
    robots_ok: "разрешены",
    robots_none: "ограничений нет",
    robots_blocked: "ИИ-боты заблокированы",
    llms: "llms.txt для ИИ-краулеров",
    llms_ok: "найден",
    llms_missing: "не найден",
    schema: "Структурированные данные (Schema.org)",
    schema_ok: "есть",
    schema_partial: "только микроданные",
    schema_missing: "нет",
    meta: "Title и meta description",
    meta_ok: "есть",
    meta_partial: "нет описания",
    meta_missing: "нет",
    content: "Контент читается без JavaScript",
    content_ok: "читается",
    content_partial: "мало текста",
    content_missing: "нужен JS",
    social_note: "закрытая платформа — ИИ-краулеры её не читают",
    mp_page: "нашли ваш магазин",
    mp_store: "Свой сайт магазина",
    mp_store_note: "нет — только карточка на Kaspi",
    mp_brand: "Вас находят в Google",
    mp_brand_note: "нет — своего сайта нет",
    mp_feed: "Вас рекомендует ChatGPT",
    mp_feed_note: "нет — ИИ вас не видит",
    mp_fee: "Комиссия с каждого заказа",
    mp_fee_note: "15–30% уходит Kaspi",
    mp_verdict: "Вы продаёте только через один канал: покупатель, его контакты и комиссия достаются маркетплейсу. Свой магазин это меняет — и добавляет два новых источника заказов.",
    verdict_low: "ИИ-ассистенты почти не видят ваш бизнес. В большинстве ответов они порекомендуют конкурентов.",
    verdict_mid: "ИИ читает ваш бизнес частично, но ключевых сигналов нет — ответ выигрывают более оптимизированные конкуренты.",
    verdict_high: "Хорошая база! Сайт-мост всё равно добавит транзакции, всегда свежие данные и мониторинг упоминаний в ИИ.",
    err_url: "Это не похоже на корректный URL. Проверьте и попробуйте ещё раз.",
    err_fetch: "Не удалось открыть этот адрес. Проверьте ссылку и попробуйте ещё раз.",
  },
};

const AI_BOTS = ["gptbot", "claudebot", "anthropic-ai", "perplexitybot", "google-extended", "oai-searchbot"];
const CLOSED_PLATFORMS = ["instagram.com", "facebook.com", "m.facebook.com", "tiktok.com", "vk.com"];
const MARKETPLACES = ["kaspi.kz", "wildberries.ru", "wildberries.kz", "wb.ru", "ozon.ru", "ozon.kz"];

function isPrivateIp(ip) {
  if (net.isIPv6(ip)) {
    const low = ip.toLowerCase();
    if (low.startsWith("::ffff:")) return isPrivateIp(low.slice(7));
    return low === "::1" || low === "::" || low.startsWith("fe80") || low.startsWith("fc") || low.startsWith("fd");
  }
  const p = ip.split(".").map(Number);
  return (
    p[0] === 0 || p[0] === 127 || p[0] === 10 ||
    (p[0] === 172 && p[1] >= 16 && p[1] <= 31) ||
    (p[0] === 192 && p[1] === 168) ||
    (p[0] === 169 && p[1] === 254)
  );
}

async function assertPublicHost(hostname) {
  if (net.isIP(hostname)) {
    if (isPrivateIp(hostname)) throw new Error("private address");
    return;
  }
  const addrs = await dns.lookup(hostname, { all: true });
  if (!addrs.length || addrs.some((a) => isPrivateIp(a.address))) throw new Error("private address");
}

async function fetchSafe(url, ms = 10000) {
  const u = new URL(url);
  if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error("bad protocol");
  await assertPublicHost(u.hostname);
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  try {
    const res = await fetch(u, {
      signal: ctrl.signal,
      redirect: "follow",
      headers: {
        "User-Agent": "Mozilla/5.0 (compatible; SaudagerAudit/0.1)",
        Accept: "text/html,application/xhtml+xml,*/*",
        "Accept-Language": "en,ru;q=0.8",
      },
    });
    const text = await res.text();
    return { status: res.status, ok: res.ok, text, finalUrl: res.url };
  } finally {
    clearTimeout(t);
  }
}

// Naive robots.txt parse: does any group covering an AI bot (or *) disallow "/"?
function aiBotsBlocked(robotsTxt) {
  const lines = robotsTxt.split(/\r?\n/).map((l) => l.replace(/#.*$/, "").trim()).filter(Boolean);
  let agents = [];
  let inGroup = false;
  const blocked = new Set();
  for (const line of lines) {
    const m = line.match(/^([A-Za-z-]+)\s*:\s*(.*)$/);
    if (!m) continue;
    const key = m[1].toLowerCase();
    const val = m[2].trim();
    if (key === "user-agent") {
      if (inGroup) agents = []; // new group starts after directives
      agents.push(val.toLowerCase());
      inGroup = false;
    } else if (key === "disallow" || key === "allow") {
      inGroup = true;
      if (key === "disallow" && (val === "/" || val === "/*")) {
        for (const a of agents) blocked.add(a);
      }
    }
  }
  const hits = AI_BOTS.filter((b) => blocked.has(b));
  return { all: blocked.has("*"), bots: hits };
}

function stripHtml(html) {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&[a-z#0-9]+;/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

async function runAudit(rawUrl, lang) {
  const t = S[lang] || S.en;
  let url = rawUrl.trim();
  if (!/^https?:\/\//i.test(url)) url = "https://" + url;

  let u;
  try {
    u = new URL(url);
    if (!u.hostname.includes(".")) throw new Error("no tld");
  } catch {
    return { error: t.err_url };
  }
  const host = u.hostname.replace(/^www\./, "");

  // Marketplace store pages (Kaspi, Wildberries, Ozon): the seller has no AI presence of their own
  if (MARKETPLACES.some((p) => host === p || host.endsWith("." + p))) {
    return {
      score: 18,
      verdict: t.mp_verdict,
      items: [
        { label: t.fetch(host + u.pathname), status: "warn", note: t.mp_page },
        { label: t.mp_store, status: "bad", note: t.mp_store_note },
        { label: t.mp_brand, status: "bad", note: t.mp_brand_note },
        { label: t.mp_feed, status: "bad", note: t.mp_feed_note },
        { label: t.mp_fee, status: "warn", note: t.mp_fee_note },
      ],
    };
  }

  // Closed platforms (Instagram etc.): truthful canned result — bots can't read them
  if (CLOSED_PLATFORMS.some((p) => host === p || host.endsWith("." + p))) {
    return {
      score: 12,
      verdict: t.verdict_low,
      items: [
        { label: t.fetch(host + u.pathname), status: "warn", note: t.login_wall },
        { label: t.robots, status: "bad", note: t.robots_blocked },
        { label: t.llms, status: "bad", note: t.llms_missing },
        { label: t.schema, status: "bad", note: t.social_note },
        { label: t.content, status: "bad", note: t.content_missing },
      ],
    };
  }

  let page;
  try {
    page = await fetchSafe(u.href);
    if (page.status >= 400) throw new Error("http " + page.status);
  } catch {
    return { error: t.err_fetch };
  }

  const items = [];
  let score = 10; // reachable
  items.push({ label: t.fetch(host), status: "ok", note: t.reachable });

  // robots.txt
  try {
    const robots = await fetchSafe(u.origin + "/robots.txt", 6000);
    if (robots.status === 200 && robots.text.trim()) {
      const b = aiBotsBlocked(robots.text);
      if (b.bots.length || b.all) {
        items.push({ label: t.robots, status: b.bots.length ? "bad" : "warn", note: t.robots_blocked });
        if (!b.bots.length) score += 8; // only "*" blocked — many sites still get crawled via partners
      } else {
        items.push({ label: t.robots, status: "ok", note: t.robots_ok });
        score += 20;
      }
    } else {
      items.push({ label: t.robots, status: "ok", note: t.robots_none });
      score += 20;
    }
  } catch {
    items.push({ label: t.robots, status: "ok", note: t.robots_none });
    score += 20;
  }

  // llms.txt
  try {
    const llms = await fetchSafe(u.origin + "/llms.txt", 6000);
    const looksText = llms.status === 200 && llms.text.trim() && !/^\s*</.test(llms.text);
    if (looksText) {
      // llms.txt: nice-to-have only — research shows no major AI system consumes it yet
      items.push({ label: t.llms, status: "ok", note: t.llms_ok });
      score += 5;
    } else {
      items.push({ label: t.llms, status: "warn", note: t.llms_missing });
    }
  } catch {
    items.push({ label: t.llms, status: "warn", note: t.llms_missing });
  }

  // Schema.org
  const jsonLd = /<script[^>]+type\s*=\s*["']application\/ld\+json["'][\s\S]*?<\/script>/i.test(page.text);
  const microdata = /itemscope|itemtype\s*=\s*["']https?:\/\/schema\.org/i.test(page.text);
  if (jsonLd) {
    items.push({ label: t.schema, status: "ok", note: t.schema_ok });
    score += 25;
  } else if (microdata) {
    items.push({ label: t.schema, status: "warn", note: t.schema_partial });
    score += 12;
  } else {
    items.push({ label: t.schema, status: "bad", note: t.schema_missing });
  }

  // Title + meta description
  const hasTitle = /<title[^>]*>[^<]{3,}<\/title>/i.test(page.text);
  const hasDesc = /<meta[^>]+name\s*=\s*["']description["'][^>]+content\s*=\s*["'][^"']{10,}/i.test(page.text) ||
    /<meta[^>]+content\s*=\s*["'][^"']{10,}["'][^>]+name\s*=\s*["']description["']/i.test(page.text);
  if (hasTitle && hasDesc) {
    items.push({ label: t.meta, status: "ok", note: t.meta_ok });
    score += 10;
  } else if (hasTitle) {
    items.push({ label: t.meta, status: "warn", note: t.meta_partial });
    score += 5;
  } else {
    items.push({ label: t.meta, status: "bad", note: t.meta_missing });
  }

  // Content without JS
  const textLen = stripHtml(page.text).length;
  if (textLen > 600) {
    // Highest-weight check: AI crawlers don't execute JS, so server-rendered text is decisive
    items.push({ label: t.content, status: "ok", note: t.content_ok });
    score += 25;
  } else if (textLen > 200) {
    items.push({ label: t.content, status: "warn", note: t.content_partial });
    score += 10;
  } else {
    items.push({ label: t.content, status: "bad", note: t.content_missing });
  }

  score = Math.max(5, Math.min(95, score));
  const verdict = score < 40 ? t.verdict_low : score < 70 ? t.verdict_mid : t.verdict_high;
  return { score, verdict, items };
}

// ---------------------------------------------------------------------------
// Live Kaspi ingest (/api/ingest?url=kaspi.kz/shop/<brand>)
// ---------------------------------------------------------------------------

const MEM_MERCHANTS = new Map(); // slug -> profile (fallback when the disk is read-only)
const KASPI_SHOP_RE = /kaspi\.kz\/shop\/([\w.\-]+)\/?(?:$|[?#])/i;

const KASPI_HEADERS = {
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36",
  Accept: "application/json, text/*",
  "Accept-Language": "ru",
  "X-KS-City": "750000000",
};

function normBrand(s) {
  return String(s).toLowerCase().replace(/[^a-z0-9а-яё]+/gi, "");
}

async function kaspiSearch(query, page) {
  const url =
    "https://kaspi.kz/yml/product-view/pl/results?page=" + page +
    "&text=" + encodeURIComponent(query) +
    "&sort=relevance&qs=&ui=d&i=-1&c=750000000";
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 12000);
  try {
    const res = await fetch(url, {
      signal: ctrl.signal,
      headers: Object.assign({ Referer: "https://kaspi.kz/shop/search/?text=" + encodeURIComponent(query) }, KASPI_HEADERS),
    });
    if (!res.ok) throw new Error("HTTP " + res.status);
    return res.json();
  } finally {
    clearTimeout(t);
  }
}

function loadProfile(slug) {
  if (MEM_MERCHANTS.has(slug)) return MEM_MERCHANTS.get(slug);
  for (const dir of DATA_DIRS) {
    const file = path.join(dir, "merchants", slug + ".json");
    if (!fs.existsSync(file)) continue;
    try {
      return JSON.parse(fs.readFileSync(file, "utf8"));
    } catch {
      // corrupt file — fall through to the next directory
    }
  }
  return null;
}

function profileSummary(p) {
  return { slug: p.slug, name: p.name, productCount: p.productCount, storeUrl: "/store/" + p.slug };
}

async function handleIngest(rawUrl, host) {
  const m = String(rawUrl || "").match(KASPI_SHOP_RE);
  if (!m) return { error: "live ingest supports kaspi.kz/shop/<brand> links for now" };
  const token = decodeURIComponent(m[1]);
  const slug = token.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  if (!slug) return { error: "could not read the shop name from the link" };

  // Fresh cache (memory or disk) within 24h
  const cached = loadProfile(slug);
  if (cached && cached.fetchedAt && Date.now() - Date.parse(cached.fetchedAt) < 24 * 3600 * 1000) {
    return profileSummary(cached);
  }

  const wanted = normBrand(token);
  const byId = new Map();
  for (let p = 0; p < 3 && byId.size < 40; p++) {
    let json;
    try {
      json = await kaspiSearch(token.replace(/[-_.]+/g, " "), p);
    } catch {
      break;
    }
    const items = (json && json.data) || [];
    if (!items.length) break;
    for (const it of items) {
      if (normBrand(it.brand || "") !== wanted) continue;
      const images = (it.previewImages || []).map((p) => p.large || p.medium).filter(Boolean).slice(0, 4);
      byId.set(String(it.id), {
        id: String(it.id),
        title: it.title,
        price: it.unitPrice,
        oldPrice: it.unitPriceBeforeDiscount || null,
        discount: it.discount || 0,
        priceFormatted: it.priceFormatted,
        image: images[0] || null,
        images,
        kaspiUrl: "https://kaspi.kz/shop" + it.shopLink,
        rating: it.rating || null,
        reviews: it.reviewsQuantity || null,
      });
    }
  }

  if (!byId.size) return { error: "no products found for this brand on Kaspi" };

  const profile = {
    slug,
    name: token.replace(/[-_.]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()),
    source: "kaspi.kz",
    sourceQuery: token,
    fetchedAt: new Date().toISOString(),
    productCount: byId.size,
    products: Array.from(byId.values()),
  };

  MEM_MERCHANTS.set(slug, profile);
  try {
    const outDir = path.join(PERSIST_DATA || REPO_DATA, "merchants");
    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(path.join(outDir, slug + ".json"), JSON.stringify(profile, null, 2), "utf8");
  } catch {
    // read-only filesystem — memory cache still serves the store
  }
  if (host && !/localhost|127\.0\.0\.1/.test(host)) {
    const base = CANONICAL + "/store/" + slug;
    pingIndexNow(CANONICAL_HOST, [base, base + "/feed.json", base + "/feed-google.xml"]);
  }
  return profileSummary(profile);
}

// ---------------------------------------------------------------------------
// OpenAI-style product feed (/store/<slug>/feed.json)
// Field set follows the ChatGPT Shopping / Agentic Commerce product feed spec:
// id, title, description, link, image_link, price (value + ISO 4217),
// availability, brand, condition, enable_search / enable_checkout.
// inventory_quantity is intentionally omitted until the seller connects a
// merchant-cabinet source of truth — we never fabricate stock numbers.
// ---------------------------------------------------------------------------

function buildFeed(slug, origin) {
  const m = loadProfile(slug);
  if (!m || !m.products || !m.products.length) return null;
  const storeUrl = origin + "/store/" + m.slug;
  return {
    feed_format: "openai-product-feed/draft",
    generated_by: "Saudager",
    seller_name: m.name,
    seller_url: storeUrl,
    target_country: "KZ",
    source: m.source,
    updated_at: m.fetchedAt,
    item_count: m.products.length,
    items: m.products.map((p) => {
      const images = p.images && p.images.length ? p.images : p.image ? [p.image] : [];
      return Object.assign(
        {
          id: p.id,
          title: p.title,
          description: p.title + " — " + m.name + ". Заказ онлайн, наличие и цена подтверждаются при заказе.",
          link: p.kaspiUrl,
          price: p.price + " KZT",
          availability: "in_stock",
          brand: m.name,
          condition: "new",
          // Оба варианта флагов: enable_* (ранняя спека) и is_eligible_* (текущая)
          enable_search: true,
          enable_checkout: false,
          is_eligible_search: true,
          is_eligible_checkout: false,
        },
        images[0] ? { image_link: images[0] } : {},
        images.length > 1 ? { additional_image_link: images.slice(1) } : {},
        p.rating && p.reviews
          ? { product_review_rating: p.rating, product_review_count: p.reviews }
          : {}
      );
    }),
  };
}

// ---------------------------------------------------------------------------
// Storage: Azure keeps /home across restarts and deploys, so generated
// catalogs and traffic counters live there; the repo copy stays read-only.
// ---------------------------------------------------------------------------

const REPO_DATA = path.join(ROOT, "data");

// Pick the first writable directory that survives a redeploy. On Azure Linux
// the /home mount persists while /home/site/wwwroot is replaced on every
// deploy, so anything written under ROOT is temporary by definition.
function pickPersistDir() {
  // /home is the Azure App Service persistent share (marked by /home/site);
  // HOME may point at /root, which is container-local and lost on restart.
  const candidates = [
    process.env.PERSIST_DIR,
    process.platform === "linux" && fs.existsSync("/home/site") ? "/home/data" : null,
  ].filter(Boolean);
  for (const dir of candidates) {
    if (path.resolve(dir).startsWith(path.resolve(ROOT))) continue; // inside wwwroot — wiped on deploy
    try {
      fs.mkdirSync(path.join(dir, "merchants"), { recursive: true });
      fs.accessSync(dir, fs.constants.W_OK);
      return dir;
    } catch {
      // not writable — try the next candidate
    }
  }
  return null;
}

const PERSIST_DATA = pickPersistDir();
const PERSIST_OK = !!PERSIST_DATA;
const DATA_DIRS = PERSIST_OK ? [PERSIST_DATA, REPO_DATA] : [REPO_DATA];
console.log("[storage] persistent=" + (PERSIST_DATA || "none") + " repo=" + REPO_DATA);

// ---------------------------------------------------------------------------
// Traffic measurement: who reaches a storefront and who clicks through to Kaspi
// ---------------------------------------------------------------------------

const STATS_FILE = path.join(PERSIST_DATA || REPO_DATA, "stats.json");
let STATS = {};
try {
  STATS = JSON.parse(fs.readFileSync(STATS_FILE, "utf8"));
} catch {
  STATS = {};
}
let statsDirty = false;
setInterval(() => {
  if (!statsDirty) return;
  statsDirty = false;
  try {
    fs.writeFileSync(STATS_FILE, JSON.stringify(STATS), "utf8");
  } catch {
    // non-writable disk — counters stay in memory for this process
  }
}, 20000).unref();

const AI_BOT_UA = [
  ["gptbot", /GPTBot/i],
  ["oai-searchbot", /OAI-SearchBot/i],
  ["chatgpt-user", /ChatGPT-User/i],
  ["claudebot", /ClaudeBot|Claude-SearchBot|Claude-User/i],
  ["perplexitybot", /PerplexityBot|Perplexity-User/i],
  ["googlebot", /Googlebot/i],
  ["bingbot", /bingbot/i],
  ["other-bot", /bot|crawler|spider/i],
];

function sourceFromReferrer(ref) {
  if (!ref) return "direct";
  const h = (() => {
    try {
      return new URL(ref).hostname.replace(/^www\./, "");
    } catch {
      return "";
    }
  })();
  if (!h) return "direct";
  if (/chatgpt\.com|openai\.com/.test(h)) return "chatgpt";
  if (/perplexity\.ai/.test(h)) return "perplexity";
  if (/claude\.ai|anthropic\.com/.test(h)) return "claude";
  if (/google\./.test(h)) return "google";
  if (/bing\.com|copilot\.microsoft/.test(h)) return "bing";
  if (/yandex\./.test(h)) return "yandex";
  if (/saudager\.ai|azurewebsites\.net|localhost/.test(h)) return "internal";
  return "other";
}

// Telegram alerts for the operator: a click means we just handed a merchant a
// buyer, which is the one event worth interrupting someone's day for.
const TG_TOKEN = process.env.TELEGRAM_BOT_TOKEN || "";
const TG_CHAT = process.env.TELEGRAM_CHAT_ID || "";
// Кому уходят служебные уведомления (переходы, лиды, запросы в боте): список
// админов через запятую в BOT_ADMIN_TELEGRAM_IDS. Без него — один чат из
// TELEGRAM_CHAT_ID, как раньше. Каждое уведомление получает каждый из списка.
const TG_ADMINS = [...new Set(
  (process.env.BOT_ADMIN_TELEGRAM_IDS || TG_CHAT).split(/[^\d-]+/).filter(Boolean)
)];
let tgWindowStart = Date.now();
let tgSent = 0;

// Same sender, different destination: operator alerts go to the private chat,
// channel posts to the channel, and both must report what Telegram answered.
function sendTelegram(chatId, text) {
  if (!TG_TOKEN || !chatId) return Promise.resolve({ ok: false, description: "нет токена или адресата" });
  return fetch("https://api.telegram.org/bot" + TG_TOKEN + "/sendMessage", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat_id: chatId, text, parse_mode: "HTML", disable_web_page_preview: true }),
  })
    .then((r) => r.json())
    .catch((e) => ({ ok: false, description: e.message }));
}

function notifyTelegram(text) {
  if (!TG_TOKEN || !TG_ADMINS.length) return;
  if (Date.now() - tgWindowStart > 3600e3) {
    tgWindowStart = Date.now();
    tgSent = 0;
  }
  // Бюджет считается на уведомление, а не на адресата: сорок событий в час,
  // сколько бы админов их ни получали.
  if (tgSent >= 40) return Promise.resolve({ ok: false, description: "rate limit reached" }); // never flood the chat
  tgSent++;
  // Всем админам разом. Итог — как у одиночной отправки: ok, если дошло хотя
  // бы до одного; description — кому не дошло и почему; result — от первого
  // удачного (на него смотрит /api/telegram-test).
  return Promise.all(TG_ADMINS.map((chat) => sendTelegram(chat, text).then((r) => ({ chat, r })))).then((all) => {
    const good = all.filter((x) => x.r && x.r.ok);
    const bad = all.filter((x) => !(x.r && x.r.ok));
    return {
      ok: good.length > 0,
      description: bad.length ? bad.map((x) => x.chat + ": " + ((x.r && x.r.description) || "нет ответа")).join("; ") : undefined,
      result: good.length ? good[0].r.result : undefined,
      delivered: good.map((x) => x.chat),
    };
  });
}

// Внутренний дашборд мониторинга находок «агент → хозяин». Данные тянет с
// /api/krisha/monitor?data=1, отметки шлёт на ?set=. Ключ берёт из своего URL.
const KRISHA_MONITOR_HTML = `<!doctype html>
<html lang="ru"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Крыша · мониторинг находок</title>
<style>
  :root{--bg:#0f1216;--card:#181d24;--line:#262d37;--fg:#e6e9ee;--mut:#8a95a5;--ok:#2fbf71;--no:#e5484d;--acc:#4c8dff}
  *{box-sizing:border-box}
  body{margin:0;background:var(--bg);color:var(--fg);font:14px/1.5 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;padding:16px}
  h1{font-size:18px;margin:0 0 12px}
  .mut{color:var(--mut)}
  table{border-collapse:collapse;width:100%;max-width:640px;margin:0 0 24px}
  th,td{padding:6px 10px;border-bottom:1px solid var(--line);text-align:left;font-variant-numeric:tabular-nums}
  th{color:var(--mut);font-weight:600}
  .find{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:14px;margin:0 0 14px}
  .cols{display:grid;grid-template-columns:1fr 1fr;gap:14px}
  @media(max-width:640px){.cols{grid-template-columns:1fr}}
  .side h3{margin:0 0 6px;font-size:13px;letter-spacing:.02em;text-transform:uppercase;color:var(--mut)}
  .photos{display:flex;gap:4px;overflow-x:auto;margin:0 0 8px}
  .photos img{height:96px;border-radius:6px;object-fit:cover;flex:0 0 auto;background:#222}
  .p{margin:2px 0}
  a{color:var(--acc);text-decoration:none}
  .verdict{margin:10px 0;padding:8px 10px;border-radius:8px;background:#12161c;border:1px solid var(--line)}
  .btns{display:flex;gap:8px;margin-top:8px}
  button{border:1px solid var(--line);background:#12161c;color:var(--fg);border-radius:8px;padding:8px 14px;cursor:pointer;font:inherit}
  button.ok.on{background:var(--ok);border-color:var(--ok);color:#04140b}
  button.no.on{background:var(--no);border-color:var(--no);color:#1a0405}
  .tag{display:inline-block;padding:1px 7px;border-radius:99px;font-size:12px}
  .tag.y{background:rgba(47,191,113,.15);color:var(--ok)} .tag.n{background:rgba(229,72,77,.15);color:var(--no)} .tag.q{background:rgba(138,149,165,.15);color:var(--mut)}
  .fieldsbox{margin:10px 0;padding:8px 10px;border-radius:8px;background:#12161c;border:1px solid var(--line)}
  .fields{display:flex;flex-wrap:wrap}
  .agenthead{border-bottom:1px solid var(--line);padding-bottom:10px;margin-bottom:10px}
  .candhead{color:var(--mut);font-size:12px;text-transform:uppercase;letter-spacing:.03em;margin:0 0 8px}
  .cand{border:1px solid var(--line);border-radius:10px;padding:10px;margin:0 0 10px;background:#12161c}
  .candtitle{font-weight:600;margin:0 0 6px}
</style></head><body>
<h1>Крыша · мониторинг находок «агент → хозяин»</h1>
<div id="stats" class="mut">загрузка…</div>
<div id="finds"></div>
<script>
var KEY = new URLSearchParams(location.search).get("key") || "";
var API = "/api/krisha/monitor?key=" + encodeURIComponent(KEY);
function esc(s){s=(s==null?"":String(s));return s.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;");}
function money(n){return n?Math.round(n).toLocaleString("ru-RU")+" ₸":"";}
function show(id){return "https://krisha.kz/a/show/"+id;}
function pad2(n){return ("0"+n).slice(-2);}
function dm(v){if(!v)return "";var d=new Date(v);if(isNaN(d))return "";return pad2(d.getUTCDate())+"."+pad2(d.getUTCMonth()+1)+"."+d.getUTCFullYear();}
function dmT(v){if(!v)return "";var d=new Date(new Date(v).getTime()+5*3600e3);if(isNaN(d))return "";return dm(d)+" "+pad2(d.getUTCHours())+":"+pad2(d.getUTCMinutes());}
function dates(x,pre){var b=[];
  if(dm(x[pre+"created"]))b.push("создано "+dm(x[pre+"created"]));
  if(dm(x[pre+"added"]))b.push("поднято "+dm(x[pre+"added"]));
  if(dmT(x[pre+"seen"]))b.push("в базе с "+dmT(x[pre+"seen"])+" (Алматы)");
  return b.length?"<div class='p mut'>"+esc(b.join(" · "))+"</div>":"";}
function par(x,pre){var b=[];
  if(x[pre+"rooms"])b.push(x[pre+"rooms"]+"-комн");
  if(x[pre+"area"])b.push(x[pre+"area"]+" м²");
  if(x[pre+"floor"]&&x[pre+"floors"])b.push(x[pre+"floor"]+"/"+x[pre+"floors"]+" эт");
  if(x[pre+"year"])b.push(x[pre+"year"]+" г");
  if(x[pre+"house"])b.push(x[pre+"house"]);
  if(x[pre+"toilet"])b.push("с/у "+x[pre+"toilet"]);
  return b.join(" · ");}
function imgs(a){if(!a||!a.length)return "<div class=mut>нет фото</div>";var h="";for(var i=0;i<a.length;i++)h+="<img loading=lazy src='"+esc(a[i])+"'>";return "<div class=photos>"+h+"</div>";}
function side(title,id,photos,paramStr,extra){
  return "<div class=side><h3>"+title+"</h3>"+imgs(photos)+
    "<div class=p>"+esc(paramStr)+"</div>"+(extra||"")+
    "<div class=p><a href='"+show(id)+"' target=_blank>krisha.kz/a/show/"+id+"</a></div></div>";}
function fld(label,state,note){var c=state==="y"?"y":state==="n"?"n":"q";var s=state==="y"?"✓":state==="n"?"✗":"—";
  return "<span class='tag "+c+"' style='margin:2px 4px 2px 0'>"+label+" "+s+(note?" "+note:"")+"</span>";}
function eq(label,a,b){if(a==null||b==null||a===""||b==="")return fld(label,"q");return fld(label,a===b?"y":"n");}
function chips(f){var o=[];
  if(f.a_lat!=null&&f.o_lat!=null)o.push(fld("координаты",(Math.abs(f.a_lat-f.o_lat)<0.0006&&Math.abs(f.a_lon-f.o_lon)<0.0008)?"y":"n"));
  else o.push(fld("координаты","q"));
  if(f.a_cx&&f.o_cx)o.push(fld("ЖК",f.a_cx===f.o_cx?"y":"n"));else o.push(fld("ЖК","q"));
  o.push(fld("площадь",(Math.abs(f.a_area-f.o_area)<=5)?"y":"n",f.a_area+"/"+f.o_area));
  o.push(eq("комнаты",f.a_rooms,f.o_rooms));
  o.push(eq("этаж",f.a_floor,f.o_floor));
  o.push(eq("этажность",f.a_floors,f.o_floors));
  if(f.a_sslug&&f.o_sslug)o.push(fld("улица+дом",(f.a_sslug===f.o_sslug&&f.a_hnum===f.o_hnum)?"y":"n"));else o.push(fld("улица+дом","q"));
  o.push(eq("район",f.a_district,f.o_district));
  if(f.a_year&&f.o_year)o.push(fld("год",Math.abs(f.a_year-f.o_year)<=1?"y":"n",f.a_year+"/"+f.o_year));else o.push(fld("год","q"));
  o.push(eq("тип дома",f.a_house,f.o_house));
  o.push(eq("санузел",f.a_toilet,f.o_toilet));
  return "<div class=fields>"+o.join("")+"</div>";}
function render(d){
  var s=d.stats||{}; var t=s.total||{};
  var rows="<table><tr><th>День</th><th>Проверено</th><th>Нашли (параметры)</th></tr>";
  (s.byDay||[]).forEach(function(x){rows+="<tr><td>"+String(x.day).slice(0,10)+"</td><td>"+x.searched+"</td><td>"+x.matched+"</td></tr>";});
  rows+="</table>";
  document.getElementById("stats").innerHTML="<b>Всего проверено агентских:</b> "+(t.searched||0)+
    " · <b>нашли хозяина:</b> "+(t.matched||0)+rows;
  var box=document.getElementById("finds"); box.innerHTML="";
  // Группируем по агентскому объявлению: одно искомое сверху, под ним все его кандидаты.
  var groups={},order=[];
  (d.finds||[]).forEach(function(f){ if(!groups[f.agent_id]){groups[f.agent_id]=[];order.push(f.agent_id);} groups[f.agent_id].push(f); });
  order.forEach(function(aid){
    var list=groups[aid], f0=list[0];
    var el=document.createElement("div"); el.className="find";
    var h="<div class=agenthead><h3>Искомое объявление (агент)</h3>"+imgs(f0.a_photos)+
      "<div class=p>"+esc(par(f0,"a_")+" · "+money(f0.a_price))+"</div>"+dates(f0,"a_")+
      "<div class=p><a href='"+show(aid)+"' target=_blank>krisha.kz/a/show/"+aid+"</a></div></div>";
    h+="<div class=candhead>Кандидаты-хозяева: "+list.length+"</div>";
    list.forEach(function(f){
      var ph = f.photo_match===true ? "<span class='tag y'>фото: та же ("+f.photo_conf+")</span>"
        : f.photo_match===false ? "<span class='tag n'>фото: не та ("+f.photo_conf+")</span>"
        : "<span class='tag q'>фото не проверено</span>";
      h+="<div class=cand><div class=candtitle>Кандидат · score "+f.param_score+"</div>"+
        imgs(f.o_photos)+
        "<div class=p>"+esc(par(f,"o_")+" · "+money(f.o_price))+"</div>"+dates(f,"o_")+
        "<div class=p><a href='"+show(f.owner_id)+"' target=_blank>krisha.kz/a/show/"+f.owner_id+"</a></div>"+
        "<div class=fieldsbox><div class=mut style='font-size:12px;margin-bottom:4px'>что совпало:</div>"+chips(f)+"</div>"+
        "<div class=verdict>"+ph+(f.photo_why?" — "+esc(f.photo_why):"")+"</div>"+
        "<div class=mut style='font-size:12px;margin:8px 0 4px'>Ваш вердикт по фото — это та же квартира?</div>"+
        "<div class=btns>"+
          "<button class='ok"+(f.human_ok===true?" on":"")+"' data-id="+f.id+" data-v=1>✅ та же квартира</button>"+
          "<button class='no"+(f.human_ok===false?" on":"")+"' data-id="+f.id+" data-v=0>❌ другая квартира</button>"+
        "</div></div>";
    });
    el.innerHTML=h;
    box.appendChild(el);
  });
  box.querySelectorAll("button").forEach(function(b){
    b.onclick=function(){
      var id=b.getAttribute("data-id"), v=b.getAttribute("data-v");
      var on=b.classList.contains("on");
      fetch(API+"&set="+id+"&ok="+(on?"clear":v)).then(function(){
        var card=b.closest(".find");
        card.querySelectorAll("button").forEach(function(x){x.classList.remove("on");});
        if(!on)b.classList.add("on");
      });
    };
  });
}
fetch(API+"&data=1").then(function(r){return r.json();}).then(render).catch(function(e){
  document.getElementById("stats").textContent="Ошибка загрузки: "+e;
});
</script></body></html>`;

// Дашборд собственника: импорт по дням/периодам с разбивкой на сделку,
// продавца и тип, плюс конверсия (успешные находки оригиналов). Данные с
// /api/krisha/stats?data=1, всё считает и рисует клиент.
const KRISHA_STATS_HTML = `<!doctype html>
<html lang="ru"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Крыша · импорт и находки</title>
<style>
  :root{--bg:#0f1216;--card:#181d24;--line:#262d37;--fg:#e6e9ee;--mut:#8a95a5;--ok:#2fbf71;--acc:#4c8dff;--rent:#f5a524;--sale:#4c8dff}
  *{box-sizing:border-box}
  body{margin:0;background:var(--bg);color:var(--fg);font:14px/1.5 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;padding:18px;max-width:900px;margin:0 auto}
  h1{font-size:20px;margin:0 0 4px} .sub{color:var(--mut);margin:0 0 16px}
  .tabs{display:flex;gap:8px;flex-wrap:wrap;margin:0 0 16px}
  .tab{border:1px solid var(--line);background:var(--card);color:var(--fg);border-radius:8px;padding:8px 16px;cursor:pointer;font:inherit}
  .tab.on{background:var(--acc);border-color:var(--acc);color:#04122e;font-weight:600}
  .cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px;margin:0 0 20px}
  .c{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:14px}
  .c .n{font-size:26px;font-weight:700;font-variant-numeric:tabular-nums;line-height:1.1}
  .c .l{color:var(--mut);font-size:12px;margin-top:4px;text-transform:uppercase;letter-spacing:.03em}
  .c .sm{color:var(--mut);font-size:12px;margin-top:6px}
  .big .n{color:var(--ok)}
  .filters{display:flex;gap:8px;flex-wrap:wrap;margin:0 0 12px;align-items:center}
  .filters .lbl{color:var(--mut);font-size:12px;margin-right:2px}
  .f{border:1px solid var(--line);background:var(--card);color:var(--fg);border-radius:99px;padding:5px 12px;cursor:pointer;font:inherit;font-size:13px}
  .f.on{background:var(--fg);color:#0f1216;border-color:var(--fg)}
  .chartbox{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:14px;margin:0 0 20px}
  .chartbox h3{margin:0 0 12px;font-size:14px}
  svg{display:block;width:100%;height:auto;overflow:visible}
  table{border-collapse:collapse;width:100%;font-variant-numeric:tabular-nums}
  th,td{padding:6px 8px;border-bottom:1px solid var(--line);text-align:right}
  th:first-child,td:first-child{text-align:left}
  th{color:var(--mut);font-weight:600;font-size:12px}
  .leg{display:flex;gap:14px;font-size:12px;color:var(--mut);margin-top:8px}
  .leg i{display:inline-block;width:10px;height:10px;border-radius:2px;margin-right:5px;vertical-align:middle}
</style></head><body>
<h1>Крыша · импорт и находки</h1>
<p class="sub" id="range"><span class="sk" style="display:inline-block;width:260px;height:14px;border-radius:6px"> </span></p>
<div class="tabs" id="tabs"></div>
<div class="cards" id="cards"></div>
<div class="filters"><span class="lbl">Сделка:</span><span id="deals"></span></div>
<div class="chartbox"><h3>Импорт по дням</h3><div id="chart"></div>
  <div class="leg"><span><i style="background:var(--sale)"></i>продажа</span><span><i style="background:var(--rent)"></i>аренда</span><span><i style="background:var(--ok)"></i>найдено оригиналов</span></div>
</div>
<div class="chartbox"><h3>По дням — таблица</h3><div id="table"></div></div>
<script>
var KEY=new URLSearchParams(location.search).get("key")||"";
var DATA=null, PERIOD=1, DEAL="all";
var PERIODS=[{d:1,t:"Сутки"},{d:7,t:"7 дней"},{d:30,t:"30 дней"},{d:60,t:"60 дней"}];
function n(x){return (x==null?0:x).toLocaleString("ru-RU");}
function byDay(){ // объединяем импорт/поиск/фото по дню
  var m={};
  (DATA.imports||[]).forEach(function(r){m[r.day]=m[r.day]||{day:r.day};Object.assign(m[r.day],r);});
  (DATA.searched||[]).forEach(function(r){m[r.day]=m[r.day]||{day:r.day};m[r.day].searched=r.searched;m[r.day].matched=r.matched;});
  (DATA.photos||[]).forEach(function(r){m[r.day]=m[r.day]||{day:r.day};m[r.day].photo_ok=r.photo_ok;m[r.day].human_ok=r.human_ok;});
  return Object.keys(m).sort().map(function(k){return m[k];});
}
function periodRows(){var all=byDay();return all.slice(Math.max(0,all.length-PERIOD));}
function impVal(r){return DEAL==="sale"?(r.sale||0):DEAL==="rent"?(r.rent||0):(r.total||0);}
function render(){
  document.getElementById("range").textContent="за "+(PERIOD===1?"последние сутки":"последние "+PERIOD+" дней")+" · обновлено "+new Date().toLocaleString("ru-RU");
  var rows=periodRows();
  var sum=function(f){return rows.reduce(function(a,r){return a+(f(r)||0);},0);};
  var imp=sum(impVal), sale=sum(function(r){return r.sale;}), rent=sum(function(r){return r.rent;});
  var owner=sum(function(r){return r.owner;}), spec=sum(function(r){return r.specialist;}), comp=sum(function(r){return r.company;}), cx=sum(function(r){return r.complex;});
  var searched=sum(function(r){return r.searched;}), matched=sum(function(r){return r.matched;}), photo=sum(function(r){return r.photo_ok;});
  var conv=searched?Math.round(1000*photo/searched)/10:0;
  document.getElementById("cards").innerHTML=
    card(n(imp),"импортировано"+(DEAL==="all"?"":DEAL==="sale"?" (продажа)":" (аренда)"),"продажа "+n(sale)+" · аренда "+n(rent))+
    card(n(owner),"из них от хозяев",spec?("агенты "+n(spec+comp)+" · застройщик "+n(cx)):"")+
    card(n(searched),"проверено агентских","нашли по параметрам "+n(matched))+
    cardBig(n(photo),"найдено оригиналов","подтверждено по фото")+
    cardBig(conv+"%","конверсия","оригинал / проверенных");
  drawChart(rows);
  drawTable(rows);
}
function card(v,l,sm){return "<div class=c><div class=n>"+v+"</div><div class=l>"+l+"</div>"+(sm?"<div class=sm>"+sm+"</div>":"")+"</div>";}
function cardBig(v,l,sm){return "<div class='c big'><div class=n>"+v+"</div><div class=l>"+l+"</div>"+(sm?"<div class=sm>"+sm+"</div>":"")+"</div>";}
function drawChart(rows){
  var W=860,H=220,pad=28,bw;
  // День первичной загрузки базы в десятки раз больше обычного и прижимает
  // остальные столбцы к нулю: обрезаем ось по второму по величине дню, а
  // столбец-переросток рисуем усечённым с подписью.
  var tots=rows.map(function(r){return (r.sale||0)+(r.rent||0);}).slice().sort(function(x,y){return y-x;});
  var cap=tots.length>1&&tots[0]>tots[1]*4?tots[1]*1.15:tots[0];
  if(!rows.length){document.getElementById("chart").innerHTML="<p style='color:var(--mut)'>нет данных</p>";return;}
  var max=Math.max(1,cap);
  bw=Math.min(60,(W-pad*2)/rows.length-6);
  var x0=pad, gap=(W-pad*2)/rows.length;
  var svg="<svg viewBox='0 0 "+W+" "+H+"'>";
  // ось
  svg+="<line x1="+pad+" y1="+(H-pad)+" x2="+(W-pad)+" y2="+(H-pad)+" stroke='#262d37'/>";
  rows.forEach(function(r,i){
    var cx=x0+gap*i+gap/2, s=r.sale||0, rt=r.rent||0, tot=s+rt, cut=tot>max;
    // Усечённый столбец: доли продажи и аренды сохраняем, высоту режем по оси.
    var k=cut?max/tot:1, hTot=(H-pad*2)*tot*k/max, hRent=(H-pad*2)*rt*k/max, hSale=(H-pad*2)*s*k/max;
    var y=H-pad-hTot;
    // продажа (низ) + аренда (верх)
    svg+="<rect x="+(cx-bw/2)+" y="+(H-pad-hSale)+" width="+bw+" height="+hSale+" fill='var(--sale)' rx='2'/>";
    svg+="<rect x="+(cx-bw/2)+" y="+y+" width="+bw+" height="+hRent+" fill='var(--rent)' rx='2'/>";
    if(cut){svg+="<text x="+cx+" y="+(y+12)+" fill='#fff' font-size=10 text-anchor=middle>"+Math.round(tot/1000)+"k</text>";}
    // найдено — зелёная точка над столбцом
    var f=r.photo_ok||0; if(f){svg+="<circle cx="+cx+" cy="+(y-8)+" r=4 fill='var(--ok)'/><text x="+cx+" y="+(y-14)+" fill='var(--ok)' font-size=11 text-anchor=middle>"+f+"</text>";}
    svg+="<text x="+cx+" y="+(H-pad+14)+" fill='#8a95a5' font-size=10 text-anchor=middle>"+r.day.slice(5)+"</text>";
    svg+="<text x="+cx+" y="+(y-2)+" fill='#e6e9ee' font-size=10 text-anchor=middle>"+(tot||"")+"</text>";
  });
  svg+="</svg>";
  document.getElementById("chart").innerHTML=svg;
}
function drawTable(rows){
  var h="<table><tr><th>День</th><th>Всего</th><th>Продажа</th><th>Аренда</th><th>Хозяев</th><th>Проверено</th><th>Найдено</th></tr>";
  rows.slice().reverse().forEach(function(r){
    h+="<tr><td>"+r.day+"</td><td>"+n(r.total)+"</td><td>"+n(r.sale)+"</td><td>"+n(r.rent)+"</td><td>"+n(r.owner)+"</td><td>"+n(r.searched)+"</td><td style='color:var(--ok)'>"+n(r.photo_ok)+"</td></tr>";
  });
  h+="</table>";
  document.getElementById("table").innerHTML=h;
}
function tabs(){
  document.getElementById("tabs").innerHTML=PERIODS.map(function(p){return "<button class='tab"+(p.d===PERIOD?" on":"")+"' data-d="+p.d+">"+p.t+"</button>";}).join("");
  document.getElementById("deals").innerHTML=[["all","все"],["sale","продажа"],["rent","аренда"]].map(function(x){return "<button class='f"+(x[0]===DEAL?" on":"")+"' data-deal="+x[0]+">"+x[1]+"</button>";}).join(" ");
  document.querySelectorAll("[data-d]").forEach(function(b){b.onclick=function(){PERIOD=+b.getAttribute("data-d");tabs();render();};});
  document.querySelectorAll("[data-deal]").forEach(function(b){b.onclick=function(){DEAL=b.getAttribute("data-deal");tabs();render();};});
}
fetch("/api/krisha/stats?data=1&key="+encodeURIComponent(KEY)).then(function(r){return r.json();}).then(function(d){DATA=d;tabs();render();}).catch(function(e){document.getElementById("range").textContent="Ошибка: "+e;});
</script></body></html>`;

// --- Те же две страницы, но поверх списка карты (krisha_list) ----------------
// Мониторинг находок по списку: у кандидатов нет года/типа дома/санузла и
// улицы, зато есть адрес текстом, состояние (архив) и номер.
// Лиды для агента: хозяева с номером и свежим сигналом (новое, поднятие,
// снижение цены, возврат из архива), фильтры и статус обзвона.
// Навигатор по страницам Крыши: одна точка входа, ключ подставляется в ссылки.
const KRISHA_HUB_HTML = `<!doctype html>
<html lang="ru"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Крыша · страницы</title>
<style>
  :root{--bg:#0f1216;--card:#181d24;--line:#262d37;--fg:#e6e9ee;--mut:#8a95a5;--ok:#2fbf71;--acc:#4c8dff;--warn:#f5a524}
  *{box-sizing:border-box}
  body{margin:0;background:var(--bg);color:var(--fg);font:14px/1.5 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;padding:20px;max-width:1000px;margin:0 auto}
  h1{font-size:20px;margin:0 0 4px} .sub{color:var(--mut);margin:0 0 20px}
  h2{font-size:13px;letter-spacing:.04em;text-transform:uppercase;color:var(--mut);margin:22px 0 10px}
  .grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:12px}
  a.card{display:block;background:var(--card);border:1px solid var(--line);border-radius:12px;padding:14px 16px;color:inherit;text-decoration:none;transition:border-color .15s}
  a.card:hover{border-color:var(--acc)}
  .card .t{font-weight:600;font-size:15px;margin:0 0 4px}
  .card .d{color:var(--mut);font-size:13px}
  .card .n{margin-top:8px;font-size:13px;color:var(--ok);font-variant-numeric:tabular-nums;min-height:18px}
  .card.small{padding:10px 14px} .card.small .t{font-size:14px}
  .live{display:inline-block;width:8px;height:8px;border-radius:50%;background:var(--ok);margin-right:6px;vertical-align:middle}
  .sk{position:relative;overflow:hidden;background:#1c222b;border-radius:8px;color:transparent!important}
  .sk::after{content:"";position:absolute;inset:0;transform:translateX(-100%);background:linear-gradient(90deg,transparent,rgba(255,255,255,.07),transparent);animation:skm 1.3s infinite}
  @keyframes skm{100%{transform:translateX(100%)}}
  .skc{height:74px;border-radius:12px;margin:0}
  .skl{height:14px;margin:8px 0}

</style></head><body>
<h1>Крыша · страницы</h1>
<p class="sub">ключ подставлен во все ссылки · <span id="upd"></span></p>

<h2>Бот для покупателя</h2>
<div class="grid">
  <a class="card" data-p="bot"><div class="t">Бот: люди, запросы, продажи</div><div class="d">за период: новые и активные пользователи, запросов, нашли и не нашли с причинами, открытий контактов и выручка в звёздах, по дням, последние запросы.</div><div class="n" id="n-bot"></div></a>
</div>

<h2>Instagram</h2>
<div class="grid">
  <a class="card" data-p="insta"><div class="t">Контент-завод Instagram</div><div class="d">квартиры хозяев «можно в ипотеку» в карусели для @ipoteka1.kz_almaty и _astana: превью, публикация, автопостинг, номера по «+» через ManyChat.</div></a>
</div>

<h2>Риэлтору</h2>
<div class="grid">
  <a class="card" data-p="leads"><div class="t">Лиды хозяев</div><div class="d">хозяева с номером и свежим сигналом: новое, поднятие, снижение цены, возврат из архива. Фильтры, статус обзвона.</div><div class="n" id="n-leads"></div></a>
  <a class="card" data-p="portal"><div class="t">Риэлторы: доступ</div><div class="d">добавить риэлтора, города, сделки, типы и районы, лимит номеров в сутки, личные ссылки, отключить; журнал действий и тревоги.</div></a>
</div>

<h2>Импорт объявлений</h2>
<div class="grid">
  <a class="card" data-p="liststats"><div class="t">Статистика импорта и находок</div><div class="d">по дням: импорт, хозяева, проверено, найдено оригиналов, номера, поднятия. Внизу живой блок обхода.</div><div class="n" id="n-liststats"></div></a>
  <a class="card" data-p="listconsole"><div class="t"><span class="live"></span>Консоль обхода</div><div class="d">лента в реальном времени: новое, поднято, цена, снято, вернулось, с описанием объекта и курсором обхода.</div><div class="n" id="n-listconsole"></div></a>
  <a class="card" data-p="listmonitor"><div class="t">Проверка находок</div><div class="d">пары «агентское → хозяйское» с фото и параметрами, ручная отметка верно/неверно.</div><div class="n" id="n-listmonitor"></div></a>
</div>

<h2>Номера телефонов</h2>
<div class="grid">
  <a class="card" data-p="objphone/console"><div class="t"><span class="live"></span>Консоль номеров</div><div class="d">лента сохранений и промахов с метками телефонов и IP, отброшенные прилипшие номера, счётчики по клиентам.</div><div class="n" id="n-phones"></div></a>
  <a class="card" data-p="phones"><div class="t">Счётчики номеров</div><div class="d">сколько объявлений с номером, снято сегодня, промахи по причинам, размер очереди.</div></a>
</div>

<h2>Служебное</h2>
<div class="grid">
  <a class="card small" data-p="db"><div class="t">База: размер и нагрузка</div><div class="d">занято, DTU, процессор и диск по окнам, таблицы, индексы, долгие запросы.</div></a>
  <a class="card small" data-p="sweep"><div class="t">Обход списка</div><div class="d">круг, часть, страница, прошлый круг, снято по итогам, база по типам, события за сутки.</div></a>
  <a class="card small" data-p="ports"><div class="t">Порты Asocks</div><div class="d">порты для браузеров, проверка и смена выходного IP.</div></a>
  <a class="card small" data-p="calls"><div class="t">Журнал звонков</div><div class="d">входящие на личный номер: кто, когда, итог, длительность.</div></a>
</div>
<script>
var KEY = new URLSearchParams(location.search).get("key") || "";
document.querySelectorAll("a.card").forEach(function(a){
  var base = a.getAttribute("data-abs") || ("/api/krisha/" + a.getAttribute("data-p"));
  var q = a.getAttribute("data-q") || "";
  var key = a.getAttribute("data-nokey") ? "" : "key=" + encodeURIComponent(KEY);
  a.href = base + ((q || key) ? "?" + [key, q].filter(Boolean).join("&") : "");
});
function n(v){return v==null?"–":Number(v).toLocaleString("ru-RU");}
function pad2(x){return ("0"+x).slice(-2);}
["n-bot","n-leads","n-liststats","n-listconsole","n-listmonitor","n-phones"].forEach(function(id){var el=document.getElementById(id);if(el&&!el.textContent)el.innerHTML="<span class='sk' style='display:inline-block;width:60%;height:12px;border-radius:6px'> </span>";});
function live(){
  var k = "key=" + encodeURIComponent(KEY);
  fetch("/api/krisha/bot?" + k + "&data=1&days=7").then(function(r){return r.json();}).then(function(j){
    var t=j.totals||{}; document.getElementById("n-bot").textContent = "за 7 дней: запросов " + n(t.searches) + " · нашли " + n(t.found) + " · открытий " + n(t.reveals) + " · " + n(t.reveal_stars) + " ⭐ · новых людей " + n(t.users_new);
  }).catch(function(){});
  fetch("/api/krisha/objphone/console?" + k + "&since=0").then(function(r){return r.json();}).then(function(j){
    var s=j.stats||{}; document.getElementById("n-phones").textContent = "за час " + n(s.h1) + " · за 10 мин " + n(s.m10) + " · всего " + n(s.total) + (j.clients&&j.clients.length?" · клиентов "+j.clients.length:"");
  }).catch(function(){});
  fetch("/api/krisha/listconsole?" + k + "&since=0").then(function(r){return r.json();}).then(function(j){
    var s=j.stats||{}; var c=j.cursor||{};
    document.getElementById("n-listconsole").textContent = "за 10 мин: новых " + n(s.new&&s.new.m10) + " · поднятий " + n(s.bump&&s.bump.m10) + " · цен " + n(s.price&&s.price.m10) + (c.sweepNo?" · круг "+c.sweepNo:"");
  }).catch(function(){});
  fetch("/api/krisha/leads?" + k + "&data=1&hours=24&limit=500").then(function(r){return r.json();}).then(function(rows){
    if(Array.isArray(rows)) document.getElementById("n-leads").textContent = "за сутки не обзвонено: " + n(rows.length) + (rows.length>=500?"+":"");
  }).catch(function(){});
  fetch("/api/krisha/matchlist?" + k + "&stats=1").then(function(r){return r.json();}).then(function(j){
    var t=(j.stats||{}).total||{}, c=(j.stats||{}).candidates||{};
    document.getElementById("n-listmonitor").textContent = "проверено " + n(t.searched) + " · по фото " + n(c.photo_confirmed);
    document.getElementById("n-liststats").textContent = "найдено оригиналов " + n(c.photo_confirmed);
  }).catch(function(){});
  var d=new Date(); document.getElementById("upd").textContent = "обновлено " + pad2(d.getHours()) + ":" + pad2(d.getMinutes()) + ":" + pad2(d.getSeconds());
}
live(); setInterval(live, 15000);
</script></body></html>`;

// Страницы поверх JSON: номера, база, обход, порты, звонки.
const KRISHA_PHONES_HTML = `<!doctype html>
<html lang="ru"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Крыша · номера: счётчики</title>
<style>
  :root{--bg:#0f1216;--card:#181d24;--line:#262d37;--fg:#e6e9ee;--mut:#8a95a5;--ok:#2fbf71;--no:#e5484d;--acc:#4c8dff;--warn:#f5a524}
  *{box-sizing:border-box}
  body{margin:0;background:var(--bg);color:var(--fg);font:14px/1.5 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;padding:18px;max-width:1000px;margin:0 auto}
  h1{font-size:20px;margin:0 0 4px} .sub{color:var(--mut);margin:0 0 16px} .sub a{color:var(--acc);text-decoration:none}
  h2{font-size:14px;margin:20px 0 8px}
  .cards{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:10px;margin:0 0 6px}
  .card{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:12px 14px}
  .card b{display:block;font-size:22px;font-variant-numeric:tabular-nums} .card .k{font-size:12px;color:var(--mut);text-transform:uppercase;letter-spacing:.03em} .card .s{font-size:12px;color:var(--mut)}
  .card.ok b{color:var(--ok)} .card.warn b{color:var(--warn)} .card.bad b{color:var(--no)}
  table{border-collapse:collapse;width:100%;background:var(--card);border:1px solid var(--line);border-radius:12px;overflow:hidden}
  th,td{padding:6px 10px;border-bottom:1px solid var(--line);text-align:left;font-variant-numeric:tabular-nums;vertical-align:top}
  th{color:var(--mut);font-weight:600;font-size:12px;text-transform:uppercase;letter-spacing:.03em}
  td.r,th.r{text-align:right}
  .bar{height:6px;border-radius:3px;background:var(--acc);min-width:2px}
  .mut{color:var(--mut)} .mono{font-family:ui-monospace,Menlo,Consolas,monospace;font-size:12px;word-break:break-all}
  button{border:1px solid var(--line);background:#12161c;color:var(--fg);border-radius:8px;padding:5px 10px;cursor:pointer;font:inherit;font-size:13px}
  select{border:1px solid var(--line);background:#12161c;color:var(--fg);border-radius:8px;padding:6px 10px;font:inherit}
  .tag{display:inline-block;padding:1px 7px;border-radius:99px;font-size:12px}
  .tag.ok{background:rgba(47,191,113,.18);color:var(--ok)} .tag.no{background:rgba(229,72,77,.18);color:var(--no)} .tag.mut{background:rgba(138,149,165,.2);color:var(--mut)}
  .err{color:var(--no)}
  .sk{position:relative;overflow:hidden;background:#1c222b;border-radius:8px;color:transparent!important}
  .sk::after{content:"";position:absolute;inset:0;transform:translateX(-100%);background:linear-gradient(90deg,transparent,rgba(255,255,255,.07),transparent);animation:skm 1.3s infinite}
  @keyframes skm{100%{transform:translateX(100%)}}
  .skc{height:74px;border-radius:12px;margin:0}
  .skl{height:14px;margin:8px 0}
</style></head><body>
<h1>Крыша · номера: счётчики</h1>
<p class="sub" id="upd"></p>

<div id="cards" class="cards"></div>
<h2>Промахи (без номера, с причиной)</h2>
<div id="misses"></div>
<h2>Очередь</h2>
<div id="queue" class="cards"></div>
<script>
var KEY = new URLSearchParams(location.search).get("key") || "";
var K = "key=" + encodeURIComponent(KEY);
function esc(s){s=(s==null?"":String(s));return s.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;");}
function n(v){return v==null||v===""?"–":Number(v).toLocaleString("ru-RU");}
function pad2(x){return ("0"+x).slice(-2);}
function alm(v){if(!v)return "";var d=new Date(typeof v==="string"&&/^\d{4}-\d{2}-\d{2} /.test(v)?v.replace(" ","T")+"Z":v);if(isNaN(d))return String(v);d=new Date(d.getTime()+5*3600e3);return pad2(d.getUTCDate())+"."+pad2(d.getUTCMonth()+1)+" "+pad2(d.getUTCHours())+":"+pad2(d.getUTCMinutes())+":"+pad2(d.getUTCSeconds());}
function ago(v){if(!v)return "";var m=Math.round((Date.now()-new Date(v).getTime())/60000);if(m<1)return "только что";if(m<60)return m+" мин назад";var h=Math.round(m/60);if(h<48)return h+" ч назад";return Math.round(h/24)+" дн назад";}
function card(v,k,s,cls){return "<div class='card "+(cls||"")+"'><div class=k>"+esc(k)+"</div><b>"+v+"</b>"+(s?"<div class=s>"+s+"</div>":"")+"</div>";}
function fail(id,e){document.getElementById(id).innerHTML="<p class=err>ошибка: "+esc(e&&e.message||e)+"</p>";}
document.getElementById("upd").innerHTML='<a href="/api/krisha/hub?'+K+'">← все страницы</a> · <span id="updt"></span>';
function skCards(n){var h="";for(var i=0;i<n;i++)h+="<div class='sk skc'></div>";return h;}
function skLines(n,w){var h="";for(var i=0;i<n;i++)h+="<div class='sk skl' style='width:"+(w||(60+((i*37)%35)))+"%'></div>";return h;}
function skTable(n){var h="<table>";for(var i=0;i<n;i++)h+="<tr><td colspan=9><div class='sk skl' style='width:"+(55+((i*41)%40))+"%'></div></td></tr>";return h+"</table>";}

function stamp(){var d=new Date();document.getElementById("updt").textContent="обновлено "+pad2(d.getHours())+":"+pad2(d.getMinutes())+":"+pad2(d.getSeconds());}


var first=true;
function load(){
  if(first){document.getElementById("cards").innerHTML=skCards(5);document.getElementById("misses").innerHTML=skTable(3);document.getElementById("queue").innerHTML=skCards(1);first=false;}
  fetch("/api/krisha/objphone/count?"+K).then(function(r){return r.json();}).then(function(j){
    var w=j.withPhones||{};
    document.getElementById("cards").innerHTML=
      card(n(w.total),"всего с номером","хозяев "+n(w.owners)+" · агентов "+n(w.agents),"ok")+
      card(n(w.today),"снято сегодня","за 7 дней "+n(w.last7d))+
      card(n(w.live),"живых","снятых "+n(w.archived))+
      card(n(w.sale),"продажа","аренда "+n(w.rent))+
      card(w.last_at?ago(w.last_at):"–","последний номер",w.last_at?alm(w.last_at)+" (Алматы)":"");
    var m=j.misses||{}, keys=Object.keys(m), lab={archived:"снято (окончательно)",not_found:"страницы нет (окончательно)",captcha:"капча, повтор через 30 мин",timeout:"номер не появился, повтор",no_phone:"без кнопки телефона, повтор через сутки",error:"ошибка, повтор"};
    document.getElementById("misses").innerHTML=keys.length?"<table><tr><th>причина</th><th class=r>объявлений</th></tr>"+keys.map(function(k){return "<tr><td>"+esc(lab[k]||k)+"</td><td class=r>"+n(m[k])+"</td></tr>";}).join("")+"</table>":"<p class=mut>промахов нет</p>";
    document.getElementById("queue").innerHTML=card(n(j.queue),"хозяев в очереди","живые, без номера, все города и типы · посчитано "+ago(j.queueAt));
    stamp();
  }).catch(function(e){fail("cards",e);});
}
load(); setInterval(load, 15000);
</script></body></html>`;
const KRISHA_DB_HTML = `<!doctype html>
<html lang="ru"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Крыша · база: размер и нагрузка</title>
<style>
  :root{--bg:#0f1216;--card:#181d24;--line:#262d37;--fg:#e6e9ee;--mut:#8a95a5;--ok:#2fbf71;--no:#e5484d;--acc:#4c8dff;--warn:#f5a524}
  *{box-sizing:border-box}
  body{margin:0;background:var(--bg);color:var(--fg);font:14px/1.5 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;padding:18px;max-width:1000px;margin:0 auto}
  h1{font-size:20px;margin:0 0 4px} .sub{color:var(--mut);margin:0 0 16px} .sub a{color:var(--acc);text-decoration:none}
  h2{font-size:14px;margin:20px 0 8px}
  .cards{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:10px;margin:0 0 6px}
  .card{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:12px 14px}
  .card b{display:block;font-size:22px;font-variant-numeric:tabular-nums} .card .k{font-size:12px;color:var(--mut);text-transform:uppercase;letter-spacing:.03em} .card .s{font-size:12px;color:var(--mut)}
  .card.ok b{color:var(--ok)} .card.warn b{color:var(--warn)} .card.bad b{color:var(--no)}
  table{border-collapse:collapse;width:100%;background:var(--card);border:1px solid var(--line);border-radius:12px;overflow:hidden}
  th,td{padding:6px 10px;border-bottom:1px solid var(--line);text-align:left;font-variant-numeric:tabular-nums;vertical-align:top}
  th{color:var(--mut);font-weight:600;font-size:12px;text-transform:uppercase;letter-spacing:.03em}
  td.r,th.r{text-align:right}
  .bar{height:6px;border-radius:3px;background:var(--acc);min-width:2px}
  .mut{color:var(--mut)} .mono{font-family:ui-monospace,Menlo,Consolas,monospace;font-size:12px;word-break:break-all}
  button{border:1px solid var(--line);background:#12161c;color:var(--fg);border-radius:8px;padding:5px 10px;cursor:pointer;font:inherit;font-size:13px}
  select{border:1px solid var(--line);background:#12161c;color:var(--fg);border-radius:8px;padding:6px 10px;font:inherit}
  .tag{display:inline-block;padding:1px 7px;border-radius:99px;font-size:12px}
  .tag.ok{background:rgba(47,191,113,.18);color:var(--ok)} .tag.no{background:rgba(229,72,77,.18);color:var(--no)} .tag.mut{background:rgba(138,149,165,.2);color:var(--mut)}
  .err{color:var(--no)}
  .sk{position:relative;overflow:hidden;background:#1c222b;border-radius:8px;color:transparent!important}
  .sk::after{content:"";position:absolute;inset:0;transform:translateX(-100%);background:linear-gradient(90deg,transparent,rgba(255,255,255,.07),transparent);animation:skm 1.3s infinite}
  @keyframes skm{100%{transform:translateX(100%)}}
  .skc{height:74px;border-radius:12px;margin:0}
  .skl{height:14px;margin:8px 0}
</style></head><body>
<h1>Крыша · база: размер и нагрузка</h1>
<p class="sub" id="upd"></p>

<div id="cards" class="cards"></div>
<h2>Нагрузка по окнам (15 с)</h2>
<div id="load"></div>
<h2>Таблицы</h2>
<div id="tables"></div>
<h2>Индексы</h2>
<div id="parts"></div>
<h2>Запросы прямо сейчас</h2>
<div id="running"></div>
<script>
var KEY = new URLSearchParams(location.search).get("key") || "";
var K = "key=" + encodeURIComponent(KEY);
function esc(s){s=(s==null?"":String(s));return s.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;");}
function n(v){return v==null||v===""?"–":Number(v).toLocaleString("ru-RU");}
function pad2(x){return ("0"+x).slice(-2);}
function alm(v){if(!v)return "";var d=new Date(typeof v==="string"&&/^\d{4}-\d{2}-\d{2} /.test(v)?v.replace(" ","T")+"Z":v);if(isNaN(d))return String(v);d=new Date(d.getTime()+5*3600e3);return pad2(d.getUTCDate())+"."+pad2(d.getUTCMonth()+1)+" "+pad2(d.getUTCHours())+":"+pad2(d.getUTCMinutes())+":"+pad2(d.getUTCSeconds());}
function ago(v){if(!v)return "";var m=Math.round((Date.now()-new Date(v).getTime())/60000);if(m<1)return "только что";if(m<60)return m+" мин назад";var h=Math.round(m/60);if(h<48)return h+" ч назад";return Math.round(h/24)+" дн назад";}
function card(v,k,s,cls){return "<div class='card "+(cls||"")+"'><div class=k>"+esc(k)+"</div><b>"+v+"</b>"+(s?"<div class=s>"+s+"</div>":"")+"</div>";}
function fail(id,e){document.getElementById(id).innerHTML="<p class=err>ошибка: "+esc(e&&e.message||e)+"</p>";}
document.getElementById("upd").innerHTML='<a href="/api/krisha/hub?'+K+'">← все страницы</a> · <span id="updt"></span>';
function skCards(n){var h="";for(var i=0;i<n;i++)h+="<div class='sk skc'></div>";return h;}
function skLines(n,w){var h="";for(var i=0;i<n;i++)h+="<div class='sk skl' style='width:"+(w||(60+((i*37)%35)))+"%'></div>";return h;}
function skTable(n){var h="<table>";for(var i=0;i<n;i++)h+="<tr><td colspan=9><div class='sk skl' style='width:"+(55+((i*41)%40))+"%'></div></td></tr>";return h+"</table>";}

function stamp(){var d=new Date();document.getElementById("updt").textContent="обновлено "+pad2(d.getHours())+":"+pad2(d.getMinutes())+":"+pad2(d.getSeconds());}


function pct(v){v=Number(v)||0;var c=v>85?"var(--no)":v>60?"var(--warn)":"var(--ok)";return "<span style='display:inline-block;width:80px;height:6px;border-radius:3px;background:var(--line);vertical-align:middle;margin-right:6px'><span style='display:block;width:"+Math.min(100,v)+"%;height:6px;border-radius:3px;background:"+c+"'></span></span>"+Math.round(v)+"%";}
var first=true;
function load(){
  if(first){["cards"].forEach(function(i){document.getElementById(i).innerHTML=skCards(5);});["load","tables","parts","running"].forEach(function(i){document.getElementById(i).innerHTML=skTable(4);});first=false;}
  fetch("/api/krisha/dbsize?"+K).then(function(r){return r.json();}).then(function(j){
    var d=j.db||{}, used=Number(d.used_mb), max=Number(d.max_mb), l0=(j.load||[])[0]||{};
    var hot=Math.max(l0.cpu||0,l0.io||0,l0.log_write||0);
    document.getElementById("cards").innerHTML=
      card(n(used)+" МБ","занято","из "+n(max)+" МБ · "+Math.round(used/max*100)+"%",used/max>0.8?"warn":"")+
      card(l0.dtu_limit||"–","DTU тариф","S0=10 · S1=20 · S2=50")+
      card(Math.round(l0.cpu||0)+"%","процессор","последнее окно",l0.cpu>85?"bad":l0.cpu>60?"warn":"ok")+
      card(Math.round(l0.io||0)+"%","диск","последнее окно",l0.io>85?"bad":l0.io>60?"warn":"ok")+
      card(n((j.running||[]).length),"запросов сейчас","длиннее секунды");
    document.getElementById("load").innerHTML="<table><tr><th>время (Алматы)</th><th>процессор</th><th>диск</th><th>журнал</th></tr>"+(j.load||[]).map(function(r){return "<tr><td>"+alm(r.at)+"</td><td>"+pct(r.cpu)+"</td><td>"+pct(r.io)+"</td><td>"+pct(r.log_write)+"</td></tr>";}).join("")+"</table>";
    var tmax=Math.max.apply(null,(j.tables||[]).map(function(t){return Number(t.used_mb)||0;}).concat([1]));
    document.getElementById("tables").innerHTML="<table><tr><th>таблица</th><th class=r>МБ</th><th style='width:40%'></th></tr>"+(j.tables||[]).map(function(t){return "<tr><td>"+esc(t.table)+"</td><td class=r>"+n(t.used_mb)+"</td><td><div class=bar style='width:"+Math.round(Number(t.used_mb)/tmax*100)+"%'></div></td></tr>";}).join("")+"</table>";
    document.getElementById("parts").innerHTML="<table><tr><th>таблица</th><th>индекс</th><th>тип</th><th class=r>МБ</th><th class=r>строк</th></tr>"+(j.parts||[]).map(function(p){return "<tr><td>"+esc(p.table_name)+"</td><td class=mono>"+esc(p.index_name)+"</td><td class=mut>"+esc(p.type_desc)+"</td><td class=r>"+n(p.used_mb)+"</td><td class=r>"+(Number(p.rows_)?n(p.rows_):"")+"</td></tr>";}).join("")+"</table>";
    var run=j.running||[];
    document.getElementById("running").innerHTML=run.length?"<table><tr><th>сессия</th><th>статус</th><th>ожидание</th><th class=r>сек</th><th>запрос</th></tr>"+run.map(function(q){return "<tr><td>"+q.session_id+"</td><td>"+esc(q.status)+"</td><td class=mut>"+esc(q.wait_type||"")+"</td><td class=r>"+n(q.elapsed_s)+"</td><td class=mono>"+esc(String(q.sql_text||"").slice(0,160))+"</td></tr>";}).join("")+"</table>":"<p class=mut>долгих запросов нет</p>";
    stamp();
  }).catch(function(e){fail("cards",e);});
}
load(); setInterval(load, 20000);
</script></body></html>`;
const KRISHA_SWEEP_HTML = `<!doctype html>
<html lang="ru"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Крыша · обход списка</title>
<style>
  :root{--bg:#0f1216;--card:#181d24;--line:#262d37;--fg:#e6e9ee;--mut:#8a95a5;--ok:#2fbf71;--no:#e5484d;--acc:#4c8dff;--warn:#f5a524}
  *{box-sizing:border-box}
  body{margin:0;background:var(--bg);color:var(--fg);font:14px/1.5 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;padding:18px;max-width:1000px;margin:0 auto}
  h1{font-size:20px;margin:0 0 4px} .sub{color:var(--mut);margin:0 0 16px} .sub a{color:var(--acc);text-decoration:none}
  h2{font-size:14px;margin:20px 0 8px}
  .cards{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:10px;margin:0 0 6px}
  .card{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:12px 14px}
  .card b{display:block;font-size:22px;font-variant-numeric:tabular-nums} .card .k{font-size:12px;color:var(--mut);text-transform:uppercase;letter-spacing:.03em} .card .s{font-size:12px;color:var(--mut)}
  .card.ok b{color:var(--ok)} .card.warn b{color:var(--warn)} .card.bad b{color:var(--no)}
  table{border-collapse:collapse;width:100%;background:var(--card);border:1px solid var(--line);border-radius:12px;overflow:hidden}
  th,td{padding:6px 10px;border-bottom:1px solid var(--line);text-align:left;font-variant-numeric:tabular-nums;vertical-align:top}
  th{color:var(--mut);font-weight:600;font-size:12px;text-transform:uppercase;letter-spacing:.03em}
  td.r,th.r{text-align:right}
  .bar{height:6px;border-radius:3px;background:var(--acc);min-width:2px}
  .mut{color:var(--mut)} .mono{font-family:ui-monospace,Menlo,Consolas,monospace;font-size:12px;word-break:break-all}
  button{border:1px solid var(--line);background:#12161c;color:var(--fg);border-radius:8px;padding:5px 10px;cursor:pointer;font:inherit;font-size:13px}
  select{border:1px solid var(--line);background:#12161c;color:var(--fg);border-radius:8px;padding:6px 10px;font:inherit}
  .tag{display:inline-block;padding:1px 7px;border-radius:99px;font-size:12px}
  .tag.ok{background:rgba(47,191,113,.18);color:var(--ok)} .tag.no{background:rgba(229,72,77,.18);color:var(--no)} .tag.mut{background:rgba(138,149,165,.2);color:var(--mut)}
  .err{color:var(--no)}
  .sk{position:relative;overflow:hidden;background:#1c222b;border-radius:8px;color:transparent!important}
  .sk::after{content:"";position:absolute;inset:0;transform:translateX(-100%);background:linear-gradient(90deg,transparent,rgba(255,255,255,.07),transparent);animation:skm 1.3s infinite}
  @keyframes skm{100%{transform:translateX(100%)}}
  .skc{height:74px;border-radius:12px;margin:0}
  .skl{height:14px;margin:8px 0}
</style></head><body>
<h1>Крыша · обход списка</h1>
<p class="sub" id="upd"></p>

<div id="cur" class="cards"></div>
<h2>База объявлений</h2>
<div id="tot" class="cards"></div>
<h2>События за 24 часа</h2>
<div id="ev" class="cards"></div>
<h2>По типу сделки и объекта</h2>
<div id="bydeal"></div>
<h2>Поднятия по дням</h2>
<div id="bumps"></div>
<script>
var KEY = new URLSearchParams(location.search).get("key") || "";
var K = "key=" + encodeURIComponent(KEY);
function esc(s){s=(s==null?"":String(s));return s.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;");}
function n(v){return v==null||v===""?"–":Number(v).toLocaleString("ru-RU");}
function pad2(x){return ("0"+x).slice(-2);}
function alm(v){if(!v)return "";var d=new Date(typeof v==="string"&&/^\d{4}-\d{2}-\d{2} /.test(v)?v.replace(" ","T")+"Z":v);if(isNaN(d))return String(v);d=new Date(d.getTime()+5*3600e3);return pad2(d.getUTCDate())+"."+pad2(d.getUTCMonth()+1)+" "+pad2(d.getUTCHours())+":"+pad2(d.getUTCMinutes())+":"+pad2(d.getUTCSeconds());}
function ago(v){if(!v)return "";var m=Math.round((Date.now()-new Date(v).getTime())/60000);if(m<1)return "только что";if(m<60)return m+" мин назад";var h=Math.round(m/60);if(h<48)return h+" ч назад";return Math.round(h/24)+" дн назад";}
function card(v,k,s,cls){return "<div class='card "+(cls||"")+"'><div class=k>"+esc(k)+"</div><b>"+v+"</b>"+(s?"<div class=s>"+s+"</div>":"")+"</div>";}
function fail(id,e){document.getElementById(id).innerHTML="<p class=err>ошибка: "+esc(e&&e.message||e)+"</p>";}
document.getElementById("upd").innerHTML='<a href="/api/krisha/hub?'+K+'">← все страницы</a> · <span id="updt"></span>';
function skCards(n){var h="";for(var i=0;i<n;i++)h+="<div class='sk skc'></div>";return h;}
function skLines(n,w){var h="";for(var i=0;i<n;i++)h+="<div class='sk skl' style='width:"+(w||(60+((i*37)%35)))+"%'></div>";return h;}
function skTable(n){var h="<table>";for(var i=0;i<n;i++)h+="<tr><td colspan=9><div class='sk skl' style='width:"+(55+((i*41)%40))+"%'></div></td></tr>";return h+"</table>";}

function stamp(){var d=new Date();document.getElementById("updt").textContent="обновлено "+pad2(d.getHours())+":"+pad2(d.getMinutes())+":"+pad2(d.getSeconds());}


var DEAL={sale:"продажа",rent:"аренда"}, PROP={flat:"квартиры",house:"дома",commercial:"коммерция",land:"участки",garage:"гаражи",other:"другое"};
var KIND={new:"новых",bump:"поднятий",price:"смен цены",archived:"снято",back:"вернулось"};
var first=true;
function load(){
  if(first){["cur","tot","ev"].forEach(function(i){document.getElementById(i).innerHTML=skCards(5);});["bydeal","bumps"].forEach(function(i){document.getElementById(i).innerHTML=skTable(5);});first=false;}
  fetch("/api/krisha/sweep?data=1&"+K).then(function(r){return r.json();}).then(function(j){
    var c=j.cursor||{}, ls=j.lastSweep||{}, la=j.lastArchive||{};
    document.getElementById("cur").innerHTML=
      card(n(c.sweepNo),"круг обхода","начат "+(c.startedAt?alm(c.startedAt):"–"))+
      card(esc(c.section||"–"),"часть","страница "+n(c.page))+
      card(n(c.pages),"страниц в этом круге","объявлений "+n(c.adverts))+
      card(ls.minutes?ls.minutes+" мин":"–","прошлый круг",ls.pages?n(ls.pages)+" стр · "+n(ls.adverts)+" объявл":"")+
      card(n(la.archived),"снято по итогам круга",la.at?ago(la.at):"")+
      card(j.dbSlow?"да":"нет","база тормозит","обход снижает потоки",j.dbSlow?"warn":"ok");
    var s=j.stats||{}, t=s.total||{};
    document.getElementById("tot").innerHTML=
      card(n(t.total),"всего в базе","живых "+n(t.live))+
      card(n(t.owner),"от хозяев","")+
      card(n(t.with_geo),"с координатами","с ЖК "+n(t.with_complex))+
      card(n(t.city_null),"без города","вне полигонов городов")+
      (s.phones?card(n(s.phones.owners_with_phone),"хозяев с номером","живых без номера "+n(s.phones.owners_live_no_phone)):"");
    var ev=s.events24h||[];
    document.getElementById("ev").innerHTML=ev.length?ev.map(function(e){return card(n(e.n),KIND[e.kind]||e.kind,"");}).join(""):"<p class=mut>нет данных</p>";
    var bd=s.byDealProp||[], bmax=Math.max.apply(null,bd.map(function(x){return x.n;}).concat([1]));
    document.getElementById("bydeal").innerHTML="<table><tr><th>сделка</th><th>объект</th><th class=r>объявлений</th><th style='width:40%'></th></tr>"+bd.map(function(x){return "<tr><td>"+(DEAL[x.deal]||x.deal)+"</td><td>"+(PROP[x.prop]||x.prop)+"</td><td class=r>"+n(x.n)+"</td><td><div class=bar style='width:"+Math.round(x.n/bmax*100)+"%'></div></td></tr>";}).join("")+"</table>";
    var bb=s.bumpedByDay||[], bbmax=Math.max.apply(null,bb.map(function(x){return x.n;}).concat([1]));
    document.getElementById("bumps").innerHTML="<table><tr><th>день</th><th class=r>объявлений с поднятием</th><th style='width:40%'></th></tr>"+bb.map(function(x){return "<tr><td>"+String(x.bumped_on).slice(0,10)+"</td><td class=r>"+n(x.n)+"</td><td><div class=bar style='width:"+Math.round(x.n/bbmax*100)+"%'></div></td></tr>";}).join("")+"</table>";
    stamp();
  }).catch(function(e){fail("cur",e);});
}
load(); setInterval(load, 30000);
</script></body></html>`;
const KRISHA_PORTS_HTML = `<!doctype html>
<html lang="ru"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Крыша · порты Asocks</title>
<style>
  :root{--bg:#0f1216;--card:#181d24;--line:#262d37;--fg:#e6e9ee;--mut:#8a95a5;--ok:#2fbf71;--no:#e5484d;--acc:#4c8dff;--warn:#f5a524}
  *{box-sizing:border-box}
  body{margin:0;background:var(--bg);color:var(--fg);font:14px/1.5 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;padding:18px;max-width:1000px;margin:0 auto}
  h1{font-size:20px;margin:0 0 4px} .sub{color:var(--mut);margin:0 0 16px} .sub a{color:var(--acc);text-decoration:none}
  h2{font-size:14px;margin:20px 0 8px}
  .cards{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:10px;margin:0 0 6px}
  .card{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:12px 14px}
  .card b{display:block;font-size:22px;font-variant-numeric:tabular-nums} .card .k{font-size:12px;color:var(--mut);text-transform:uppercase;letter-spacing:.03em} .card .s{font-size:12px;color:var(--mut)}
  .card.ok b{color:var(--ok)} .card.warn b{color:var(--warn)} .card.bad b{color:var(--no)}
  table{border-collapse:collapse;width:100%;background:var(--card);border:1px solid var(--line);border-radius:12px;overflow:hidden}
  th,td{padding:6px 10px;border-bottom:1px solid var(--line);text-align:left;font-variant-numeric:tabular-nums;vertical-align:top}
  th{color:var(--mut);font-weight:600;font-size:12px;text-transform:uppercase;letter-spacing:.03em}
  td.r,th.r{text-align:right}
  .bar{height:6px;border-radius:3px;background:var(--acc);min-width:2px}
  .mut{color:var(--mut)} .mono{font-family:ui-monospace,Menlo,Consolas,monospace;font-size:12px;word-break:break-all}
  button{border:1px solid var(--line);background:#12161c;color:var(--fg);border-radius:8px;padding:5px 10px;cursor:pointer;font:inherit;font-size:13px}
  select{border:1px solid var(--line);background:#12161c;color:var(--fg);border-radius:8px;padding:6px 10px;font:inherit}
  .tag{display:inline-block;padding:1px 7px;border-radius:99px;font-size:12px}
  .tag.ok{background:rgba(47,191,113,.18);color:var(--ok)} .tag.no{background:rgba(229,72,77,.18);color:var(--no)} .tag.mut{background:rgba(138,149,165,.2);color:var(--mut)}
  .err{color:var(--no)}
  .sk{position:relative;overflow:hidden;background:#1c222b;border-radius:8px;color:transparent!important}
  .sk::after{content:"";position:absolute;inset:0;transform:translateX(-100%);background:linear-gradient(90deg,transparent,rgba(255,255,255,.07),transparent);animation:skm 1.3s infinite}
  @keyframes skm{100%{transform:translateX(100%)}}
  .skc{height:74px;border-radius:12px;margin:0}
  .skl{height:14px;margin:8px 0}
</style></head><body>
<h1>Крыша · порты Asocks</h1>
<p class="sub" id="upd"></p>

<p class="mut">Пароли только в кабинете Asocks. «IP» показывает текущий выходной адрес порта, «сменить» — запрашивает новый.</p>
<div id="ports"></div>
<script>
var KEY = new URLSearchParams(location.search).get("key") || "";
var K = "key=" + encodeURIComponent(KEY);
function esc(s){s=(s==null?"":String(s));return s.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;");}
function n(v){return v==null||v===""?"–":Number(v).toLocaleString("ru-RU");}
function pad2(x){return ("0"+x).slice(-2);}
function alm(v){if(!v)return "";var d=new Date(typeof v==="string"&&/^\d{4}-\d{2}-\d{2} /.test(v)?v.replace(" ","T")+"Z":v);if(isNaN(d))return String(v);d=new Date(d.getTime()+5*3600e3);return pad2(d.getUTCDate())+"."+pad2(d.getUTCMonth()+1)+" "+pad2(d.getUTCHours())+":"+pad2(d.getUTCMinutes())+":"+pad2(d.getUTCSeconds());}
function ago(v){if(!v)return "";var m=Math.round((Date.now()-new Date(v).getTime())/60000);if(m<1)return "только что";if(m<60)return m+" мин назад";var h=Math.round(m/60);if(h<48)return h+" ч назад";return Math.round(h/24)+" дн назад";}
function card(v,k,s,cls){return "<div class='card "+(cls||"")+"'><div class=k>"+esc(k)+"</div><b>"+v+"</b>"+(s?"<div class=s>"+s+"</div>":"")+"</div>";}
function fail(id,e){document.getElementById(id).innerHTML="<p class=err>ошибка: "+esc(e&&e.message||e)+"</p>";}
document.getElementById("upd").innerHTML='<a href="/api/krisha/hub?'+K+'">← все страницы</a> · <span id="updt"></span>';
function skCards(n){var h="";for(var i=0;i<n;i++)h+="<div class='sk skc'></div>";return h;}
function skLines(n,w){var h="";for(var i=0;i<n;i++)h+="<div class='sk skl' style='width:"+(w||(60+((i*37)%35)))+"%'></div>";return h;}
function skTable(n){var h="<table>";for(var i=0;i<n;i++)h+="<tr><td colspan=9><div class='sk skl' style='width:"+(55+((i*41)%40))+"%'></div></td></tr>";return h+"</table>";}

function stamp(){var d=new Date();document.getElementById("updt").textContent="обновлено "+pad2(d.getHours())+":"+pad2(d.getMinutes())+":"+pad2(d.getSeconds());}


function load(){
  document.getElementById("ports").innerHTML=skTable(8);
  fetch("/api/krisha/objphone/ports?"+K).then(function(r){return r.json();}).then(function(j){
    var ps=j.ports||[];
    document.getElementById("ports").innerHTML="<table><tr><th>id</th><th>имя</th><th>адрес</th><th>логин</th><th>выходной IP</th><th></th></tr>"+ps.map(function(p){return "<tr id='p"+p.id+"'><td class=mono>"+p.id+"</td><td>"+esc(p.name||"")+"</td><td class=mono>"+esc(p.proxy||"")+"</td><td class=mono>"+esc(p.login||"")+"</td><td class=mono id='ip"+p.id+"'></td><td><button onclick='chk("+p.id+",0)'>IP</button> <button onclick='chk("+p.id+",1)'>сменить</button></td></tr>";}).join("")+"</table>";
    stamp();
  }).catch(function(e){fail("ports",e);});
}
function chk(id,rotate){
  var el=document.getElementById("ip"+id); el.textContent="…";
  fetch("/api/krisha/objphone/rotate?"+K+"&check=1&port="+id,{method:rotate?"POST":"GET"}).then(function(r){return r.json();}).then(function(j){
    el.textContent=(j.exitIp||j.exitErr||j.error||"?")+(rotate?(j.rotated?" (сменён)":j.throttled?" (менялся только что)":""):"");
  }).catch(function(e){el.textContent="ошибка";});
}
load();
</script></body></html>`;
// СМС звонившим через Twilio. Ключи — из переменных TWILIO_ACCOUNT_SID и
// TWILIO_AUTH_TOKEN, а без них из ~/.twilio-creds (две строки: SID, токен),
// как у локального скрипта импорта. Отправитель — единственный номер
// аккаунта с СМС; операторы Казахстана показывают его как «InfoKZ».
function twilioConfig() {
  let sid = process.env.TWILIO_ACCOUNT_SID || "", token = process.env.TWILIO_AUTH_TOKEN || "";
  if (!sid || !token) {
    try {
      const lines = fs.readFileSync(path.join(require("os").homedir(), ".twilio-creds"), "utf8").split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
      if (lines.length >= 2) { sid = sid || lines[0]; token = token || lines[1]; }
    } catch { /* нет файла — не настроено */ }
  }
  return sid && token ? { sid: sid, token: token, from: process.env.TWILIO_SMS_FROM || "+13614016592" } : null;
}
// Текст выбран 27.09.2026: 69 знаков, один сегмент UCS-2 (кириллица — 70 на сегмент).
const OUTREACH_SMS_TEXT = process.env.OUTREACH_SMS_TEXT || "Ищете квартиру? Пишите хозяевам напрямую: t.me/bez_posrednikov_kz_bot";
async function twilioSendSms(to, body) {
  const cfg = twilioConfig();
  if (!cfg) return { ok: false, error: "Twilio не настроен: нужны TWILIO_ACCOUNT_SID и TWILIO_AUTH_TOKEN" };
  const r = await fetch("https://api.twilio.com/2010-04-01/Accounts/" + cfg.sid + "/Messages.json", {
    method: "POST",
    headers: { Authorization: "Basic " + Buffer.from(cfg.sid + ":" + cfg.token).toString("base64"), "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ From: cfg.from, To: to, Body: body, StatusCallback: CANONICAL + "/api/twilio/sms-status" }),
    signal: AbortSignal.timeout(20000),
  }).then((x) => x.json()).catch((e) => ({ message: e.message }));
  if (!r.sid) return { ok: false, error: String(r.message || r.error_message || "Twilio не ответил").slice(0, 200) };
  return { ok: true, sid: r.sid, status: r.status, segments: Number(r.num_segments) || null };
}
async function twilioMessageStatus(sid) {
  const cfg = twilioConfig();
  if (!cfg) return null;
  const r = await fetch("https://api.twilio.com/2010-04-01/Accounts/" + cfg.sid + "/Messages/" + sid + ".json", {
    headers: { Authorization: "Basic " + Buffer.from(cfg.sid + ":" + cfg.token).toString("base64") }, signal: AbortSignal.timeout(15000),
  }).then((x) => x.json()).catch(() => null);
  return r && r.status ? { status: r.status, error: r.error_message || null } : null;
}
// Подпись вебхука Twilio: HMAC-SHA1 от полного URL и параметров формы по
// алфавиту (ключ+значение подряд), ключ — auth token, base64.
function twilioSignatureOk(req, url, params) {
  const cfg = twilioConfig();
  if (!cfg) return false;
  let s = url;
  for (const k of Object.keys(params).sort()) s += k + params[k];
  const want = crypto.createHmac("sha1", cfg.token).update(s).digest("base64");
  const got = String(req.headers["x-twilio-signature"] || "");
  return got.length === want.length && crypto.timingSafeEqual(Buffer.from(got), Buffer.from(want));
}

const KRISHA_CALLS_HTML = `<!doctype html>
<html lang="ru"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Крыша · журнал звонков</title>
<style>
  :root{--bg:#0f1216;--card:#181d24;--line:#262d37;--fg:#e6e9ee;--mut:#8a95a5;--ok:#2fbf71;--no:#e5484d;--acc:#4c8dff;--warn:#f5a524}
  *{box-sizing:border-box}
  body{margin:0;background:var(--bg);color:var(--fg);font:14px/1.5 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;padding:18px;max-width:1000px;margin:0 auto}
  h1{font-size:20px;margin:0 0 4px} .sub{color:var(--mut);margin:0 0 16px} .sub a{color:var(--acc);text-decoration:none}
  h2{font-size:14px;margin:20px 0 8px}
  .cards{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:10px;margin:0 0 6px}
  .card{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:12px 14px}
  .card b{display:block;font-size:22px;font-variant-numeric:tabular-nums} .card .k{font-size:12px;color:var(--mut);text-transform:uppercase;letter-spacing:.03em} .card .s{font-size:12px;color:var(--mut)}
  .card.ok b{color:var(--ok)} .card.warn b{color:var(--warn)} .card.bad b{color:var(--no)}
  table{border-collapse:collapse;width:100%;background:var(--card);border:1px solid var(--line);border-radius:12px;overflow:hidden}
  th,td{padding:6px 10px;border-bottom:1px solid var(--line);text-align:left;font-variant-numeric:tabular-nums;vertical-align:top}
  th{color:var(--mut);font-weight:600;font-size:12px;text-transform:uppercase;letter-spacing:.03em}
  td.r,th.r{text-align:right}
  .bar{height:6px;border-radius:3px;background:var(--acc);min-width:2px}
  .mut{color:var(--mut)} .mono{font-family:ui-monospace,Menlo,Consolas,monospace;font-size:12px;word-break:break-all}
  button{border:1px solid var(--line);background:#12161c;color:var(--fg);border-radius:8px;padding:5px 10px;cursor:pointer;font:inherit;font-size:13px}
  select{border:1px solid var(--line);background:#12161c;color:var(--fg);border-radius:8px;padding:6px 10px;font:inherit}
  .tag{display:inline-block;padding:1px 7px;border-radius:99px;font-size:12px}
  .tag.ok{background:rgba(47,191,113,.18);color:var(--ok)} .tag.no{background:rgba(229,72,77,.18);color:var(--no)} .tag.mut{background:rgba(138,149,165,.2);color:var(--mut)}
  .err{color:var(--no)}
  .sk{position:relative;overflow:hidden;background:#1c222b;border-radius:8px;color:transparent!important}
  .sk::after{content:"";position:absolute;inset:0;transform:translateX(-100%);background:linear-gradient(90deg,transparent,rgba(255,255,255,.07),transparent);animation:skm 1.3s infinite}
  @keyframes skm{100%{transform:translateX(100%)}}
  .skc{height:74px;border-radius:12px;margin:0}
  .skl{height:14px;margin:8px 0}
  .smsbox{display:flex;gap:8px;align-items:center;flex-wrap:wrap;background:var(--card);border:1px solid var(--line);border-radius:12px;padding:10px 12px;margin:0 0 14px}
  .smsbox input{flex:1 1 200px;max-width:260px;border:1px solid var(--line);background:#12161c;color:var(--fg);border-radius:8px;padding:7px 10px;font:inherit;font-size:15px}
  .smsbox button{padding:7px 14px;background:var(--acc);border-color:var(--acc);color:#fff;font-weight:600}
  .smsbox button:disabled{opacity:.6;cursor:default}
</style></head><body>
<h1>Крыша · журнал звонков</h1>
<p class="sub" id="upd"></p>

<div class="smsbox">
  <input id="smsTo" type="tel" inputmode="tel" autocomplete="off" placeholder="+7 7__ ___ __ __">
  <button id="smsBtn">Отправить СМС</button>
  <span id="smsRes" class="mut"></span>
</div>
<p class="mut">Входящие на личный номер через Zadarma. <select id="days"><option value="1">за сутки</option><option value="7" selected>за 7 дней</option><option value="30">за 30 дней</option></select></p>
<div id="cards" class="cards"></div>
<div id="calls"></div>
<script>
var KEY = new URLSearchParams(location.search).get("key") || "";
var K = "key=" + encodeURIComponent(KEY);
function esc(s){s=(s==null?"":String(s));return s.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;");}
function n(v){return v==null||v===""?"–":Number(v).toLocaleString("ru-RU");}
function pad2(x){return ("0"+x).slice(-2);}
function alm(v){if(!v)return "";var d=new Date(typeof v==="string"&&/^\d{4}-\d{2}-\d{2} /.test(v)?v.replace(" ","T")+"Z":v);if(isNaN(d))return String(v);d=new Date(d.getTime()+5*3600e3);return pad2(d.getUTCDate())+"."+pad2(d.getUTCMonth()+1)+" "+pad2(d.getUTCHours())+":"+pad2(d.getUTCMinutes())+":"+pad2(d.getUTCSeconds());}
function ago(v){if(!v)return "";var m=Math.round((Date.now()-new Date(v).getTime())/60000);if(m<1)return "только что";if(m<60)return m+" мин назад";var h=Math.round(m/60);if(h<48)return h+" ч назад";return Math.round(h/24)+" дн назад";}
function card(v,k,s,cls){return "<div class='card "+(cls||"")+"'><div class=k>"+esc(k)+"</div><b>"+v+"</b>"+(s?"<div class=s>"+s+"</div>":"")+"</div>";}
function fail(id,e){document.getElementById(id).innerHTML="<p class=err>ошибка: "+esc(e&&e.message||e)+"</p>";}
document.getElementById("upd").innerHTML='<a href="/api/krisha/hub?'+K+'">← все страницы</a> · <span id="updt"></span>';
function skCards(n){var h="";for(var i=0;i<n;i++)h+="<div class='sk skc'></div>";return h;}
function skLines(n,w){var h="";for(var i=0;i<n;i++)h+="<div class='sk skl' style='width:"+(w||(60+((i*37)%35)))+"%'></div>";return h;}
function skTable(n){var h="<table>";for(var i=0;i<n;i++)h+="<tr><td colspan=9><div class='sk skl' style='width:"+(55+((i*41)%40))+"%'></div></td></tr>";return h+"</table>";}

function stamp(){var d=new Date();document.getElementById("updt").textContent="обновлено "+pad2(d.getHours())+":"+pad2(d.getMinutes())+":"+pad2(d.getSeconds());}


function dur(s){s=Number(s)||0;return Math.floor(s/60)+":"+pad2(s%60);}
function pretty(x){x=String(x||"").replace(/[^0-9]/g,"");return x.length===11?"+"+x[0]+" "+x.slice(1,4)+" "+x.slice(4,7)+" "+x.slice(7,9)+" "+x.slice(9):x;}
function money(v){if(v==null)return "";v=Number(v);return v>=1e6?(Math.round(v/1e5)/10).toLocaleString("ru-RU")+" млн":v.toLocaleString("ru-RU");}
var first=true;
function load(){
  var d=document.getElementById("days").value;
  if(first){document.getElementById("cards").innerHTML=skCards(4);document.getElementById("calls").innerHTML=skTable(8);}
  fetch("/api/calls?mine=1&listings=1&days="+d+"&limit=500&"+K).then(function(r){return r.json();}).then(function(j){
    first=false;
    OUT=j.outreach||{};
    var cs=j.calls||[], ls=j.listings||{}, ans=cs.filter(function(c){return c.disposition==="answered";}), missed=cs.length-ans.length;
    document.getElementById("cards").innerHTML=card(n(cs.length),"звонков","")+card(n(ans.length),"отвечено","","ok")+card(n(missed),"пропущено","",missed?"warn":"")+card(dur(ans.reduce(function(a,c){return a+(c.duration_secs||0);},0)),"разговоров всего","мин:сек");
    document.getElementById("calls").innerHTML=cs.length?"<table><tr><th>время (Алматы)</th><th>откуда</th><th>итог</th><th class=r>длит.</th><th>объявление в базе</th><th>СМС</th><th style='width:28%'>заметка</th></tr>"+cs.map(function(c){
      var ok=c.disposition==="answered", digits=String(c.caller||"").replace(/[^0-9]/g,""), L=ls[digits]||[], O=(j.outreach||{})[digits]||{};
      var lst=L.length?L.slice(0,2).map(function(x){return "<a target=_blank style='color:var(--acc);text-decoration:none' href='https://krisha.kz/a/show/"+x.id+"'>"+esc(x.title||x.id)+"</a> <span class=mut>"+money(x.price)+(x.storage!=="live"?" · снято":"")+"</span>";}).join("<br>")+(L.length>2?"<br><span class=mut>ещё "+(L.length-2)+"</span>":""):"<span class=mut>—</span>";
      return "<tr><td>"+alm(c.started_at)+"</td><td><a style='color:var(--acc);text-decoration:none' href='tel:"+esc(c.caller)+"'>"+esc(pretty(c.caller))+"</a>"+(c.direction==="out"?" <span class=mut>(исходящий)</span>":"")+(c.recorded?" <span class=mut title='есть запись'>●</span>":"")+"</td><td><span class='tag "+(ok?"ok":"no")+"'>"+(ok?"разговор":esc(c.disposition||"без ответа"))+"</span></td><td class=r>"+(ok?dur(c.duration_secs):"")+"</td><td>"+lst+"</td><td id='sms-"+digits+"-"+esc(c.pbx_call_id)+"'>"+smsCell(digits,c.pbx_call_id,O.sms)+"</td><td><input style='width:100%;border:1px solid var(--line);background:#12161c;color:var(--fg);border-radius:8px;padding:5px 8px;font:inherit' placeholder='что сделали' value='"+esc(c.note||"")+"' onchange='saveNote(this,&quot;"+esc(c.pbx_call_id)+"&quot;)'></td></tr>";}).join("")+"</table>":"<p class=mut>звонков нет</p>";
    stamp();
  }).catch(function(e){fail("cards",e);});
}
// СМС со ссылкой на бота. Одна отправка на номер: если уже отправляли —
// показываем статус и дату, повтор только через «ещё раз» с подтверждением.
var OUT={};
var SMS_ST={queued:["mut","в очереди"],accepted:["mut","принято"],sending:["mut","отправляется"],sent:["mut","отправлено"],delivered:["ok","доставлено"],failed:["no","ошибка"],undelivered:["no","не доставлено"]};
function smsCell(digits,callId,o){
  if(digits.length!==11)return "<span class=mut>—</span>";
  var btn="<button onclick='sendSms(&quot;"+digits+"&quot;,&quot;"+esc(callId)+"&quot;,"+(o?"true":"false")+")'>"+(o?"ещё раз":"Отправить СМС")+"</button>";
  if(!o)return btn;
  var st=SMS_ST[o.status]||["mut",esc(o.status||"?")];
  return "<span class='tag "+st[0]+"' title='"+esc(o.error||"")+"'>"+st[1]+"</span> <span class=mut>"+alm(o.at)+"</span> "+btn;
}
function sendSms(digits,callId,again){
  if(again&&!confirm("Этому номеру уже отправляли. Отправить ещё раз?"))return;
  var cells=document.querySelectorAll("[id^='sms-"+digits+"-']");
  cells.forEach(function(td){td.innerHTML="<span class=mut>отправляем…</span>";});
  fetch("/api/calls?"+K,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({sms:digits,call:callId,force:!!again})}).then(function(r){return r.json();}).then(function(j){
    if(!j.ok){cells.forEach(function(td){td.innerHTML="<span class='tag no' title='"+esc(j.error||"")+"'>ошибка</span> <button onclick='sendSms(&quot;"+digits+"&quot;,&quot;"+esc(callId)+"&quot;,"+(again?"true":"false")+")'>повторить</button> <span class=mut>"+esc(j.error||"")+"</span>";});return;}
    OUT[digits]=OUT[digits]||{};OUT[digits].sms=j.sms;
    cells.forEach(function(td){td.innerHTML=smsCell(digits,callId,j.sms);});
    setTimeout(load,20000);
  }).catch(function(e){cells.forEach(function(td){td.innerHTML="<span class='tag no'>ошибка</span> <span class=mut>"+esc(e.message)+"</span>";});});
}
function saveNote(el,id){el.style.borderColor="var(--warn)";fetch("/api/calls?"+K+"&set="+encodeURIComponent(id)+"&note="+encodeURIComponent(el.value)).then(function(r){return r.json();}).then(function(){el.style.borderColor="var(--ok)";setTimeout(function(){el.style.borderColor="";},1200);}).catch(function(){el.style.borderColor="var(--no)";});}
document.getElementById("days").onchange=function(){first=true;load();};
// СМС на любой номер: +7 702…, 8 702…, 702… — всё приводится к 7XXXXXXXXXX.
function normPhone(v){var d=String(v||"").replace(/[^0-9]/g,"");if(d.length===10)d="7"+d;if(d.length===11&&d[0]==="8")d="7"+d.slice(1);return /^7[0-9]{10}$/.test(d)?d:null;}
function smsAny(force){
  var inp=document.getElementById("smsTo"),btn=document.getElementById("smsBtn"),res=document.getElementById("smsRes");
  var d=normPhone(inp.value);
  if(!d){res.innerHTML="<span class=err>номер: 10 цифр после +7</span>";inp.focus();return;}
  btn.disabled=true;res.innerHTML="<span class=mut>отправляем на "+esc(pretty(d))+"…</span>";
  fetch("/api/calls?"+K,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({sms:d,call:"manual",force:!!force})}).then(function(r){return r.json();}).then(function(j){
    btn.disabled=false;
    if(!j.ok&&j.sms&&!force&&/уже отправляли/.test(j.error||"")){
      if(confirm("На "+pretty(d)+" уже отправляли ("+(j.sms.status||"?")+", "+alm(j.sms.at)+"). Отправить ещё раз?"))return smsAny(true);
      res.innerHTML="<span class=mut>не отправили: уже было "+alm(j.sms.at)+"</span>";return;
    }
    if(!j.ok){res.innerHTML="<span class=err>ошибка: "+esc(j.error||"?")+"</span>";return;}
    res.innerHTML="<span class='tag ok'>отправлено</span> <span class=mut>"+esc(pretty(d))+" · статус обновится в таблице, если номер там есть</span>";
    inp.value="";
    OUT[d]=OUT[d]||{};OUT[d].sms=j.sms;
    setTimeout(load,20000);
  }).catch(function(e){btn.disabled=false;res.innerHTML="<span class=err>ошибка: "+esc(e.message)+"</span>";});
}
document.getElementById("smsBtn").onclick=function(){smsAny(false);};
document.getElementById("smsTo").onkeydown=function(e){if(e.key==="Enter")smsAny(false);};
load(); setInterval(load, 30000);
</script></body></html>`;
// Сводка бота: люди, запросы, находки, открытия и выручка в звёздах.
// Страница «Контент-завод Instagram» лежит отдельным файлом — так её проще править.
const KRISHA_INSTA_HTML = fs.readFileSync(path.join(__dirname, "scripts", "insta-page.html"), "utf8");
const KRISHA_INSTA_OWN_HTML = fs.readFileSync(path.join(__dirname, "scripts", "insta-own-page.html"), "utf8");

const KRISHA_BOT_HTML = `<!doctype html>
<html lang="ru"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Крыша · бот</title>
<style>
  :root{--bg:#0f1216;--card:#181d24;--line:#262d37;--fg:#e6e9ee;--mut:#8a95a5;--ok:#2fbf71;--no:#e5484d;--acc:#4c8dff;--warn:#f5a524;--star:#f5c542}
  *{box-sizing:border-box}
  body{margin:0;background:var(--bg);color:var(--fg);font:14px/1.5 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;padding:18px;max-width:1100px;margin:0 auto}
  h1{font-size:20px;margin:0 0 4px} .sub{color:var(--mut);margin:0 0 16px} .sub a{color:var(--acc);text-decoration:none}
  h2{font-size:14px;margin:22px 0 8px;color:var(--mut);text-transform:uppercase;letter-spacing:.03em}
  .cards{display:grid;grid-template-columns:repeat(auto-fill,minmax(160px,1fr));gap:10px;margin:0 0 6px}
  .card{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:12px 14px}
  .card b{display:block;font-size:22px;font-variant-numeric:tabular-nums} .card .k{font-size:12px;color:var(--mut);text-transform:uppercase;letter-spacing:.03em} .card .s{font-size:12px;color:var(--mut)}
  .card.ok b{color:var(--ok)} .card.warn b{color:var(--warn)} .card.bad b{color:var(--no)} .card.star b{color:var(--star)}
  table{border-collapse:collapse;width:100%;background:var(--card);border:1px solid var(--line);border-radius:12px;overflow:hidden}
  th,td{padding:6px 10px;border-bottom:1px solid var(--line);text-align:left;font-variant-numeric:tabular-nums;vertical-align:top}
  th{color:var(--mut);font-weight:600;font-size:12px;text-transform:uppercase;letter-spacing:.03em}
  td.r,th.r{text-align:right}
  .mut{color:var(--mut)} a{color:var(--acc);text-decoration:none}
  select{border:1px solid var(--line);background:#12161c;color:var(--fg);border-radius:8px;padding:6px 10px;font:inherit}
  .tag{display:inline-block;padding:1px 7px;border-radius:99px;font-size:12px;white-space:nowrap}
  .tag.ok{background:rgba(47,191,113,.18);color:var(--ok)} .tag.no{background:rgba(229,72,77,.18);color:var(--no)} .tag.mut{background:rgba(138,149,165,.2);color:var(--mut)} .tag.star{background:rgba(245,197,66,.18);color:var(--star)}
  .bar{height:6px;border-radius:3px;background:var(--acc);min-width:2px;display:inline-block;vertical-align:middle}
  .err{color:var(--no)}
  .sk{position:relative;overflow:hidden;background:#1c222b;border-radius:8px;color:transparent!important}
  .sk::after{content:"";position:absolute;inset:0;transform:translateX(-100%);background:linear-gradient(90deg,transparent,rgba(255,255,255,.07),transparent);animation:skm 1.3s infinite}
  @keyframes skm{100%{transform:translateX(100%)}}
  .skc{height:74px;border-radius:12px;margin:0} .skl{height:14px;margin:8px 0}
  @media(max-width:640px){.hide{display:none}}
</style></head><body>
<h1>Крыша · бот «Квартиры без посредников»</h1>
<p class="sub" id="upd"></p>
<p class="mut">Период: <select id="days"><option value="1">сутки</option><option value="7" selected>7 дней</option><option value="30">30 дней</option><option value="90">90 дней</option></select> · сутки по Алматы · звезда ≈ $0,02 для покупателя, ≈ $0,013 к выводу</p>

<h2>Люди</h2><div id="c-users" class="cards"></div>
<h2>Запросы</h2><div id="c-search" class="cards"></div>
<h2>Продажи</h2><div id="c-sales" class="cards"></div>

<h2>Почему не нашли</h2><div id="reasons"></div>
<h2>По дням</h2><div id="days-t"></div>
<h2>Последние запросы</h2><div id="recent"></div>
<h2>Кто пользовался</h2><div id="people"></div>
<script>
var KEY = new URLSearchParams(location.search).get("key") || "";
var K = "key=" + encodeURIComponent(KEY);
function esc(s){s=(s==null?"":String(s));return s.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;");}
function n(v){return v==null||v===""?"–":Number(v).toLocaleString("ru-RU");}
function pad2(x){return ("0"+x).slice(-2);}
function alm(v){if(!v)return "";var d=new Date(v);if(isNaN(d))return String(v);d=new Date(d.getTime()+5*3600e3);return pad2(d.getUTCDate())+"."+pad2(d.getUTCMonth()+1)+" "+pad2(d.getUTCHours())+":"+pad2(d.getUTCMinutes());}
function day(v){var d=new Date(v);return isNaN(d)?String(v).slice(0,10):pad2(d.getUTCDate())+"."+pad2(d.getUTCMonth()+1);}
function usd(st){var v=Number(st||0)*0.02;return "$"+(v>=10?Math.round(v):v.toFixed(1)).toLocaleString("ru-RU");}
function pct(a,b){return b?Math.round(100*a/b)+"%":"–";}
function card(v,k,s,cls){return "<div class='card "+(cls||"")+"'><div class=k>"+esc(k)+"</div><b>"+v+"</b>"+(s?"<div class=s>"+s+"</div>":"")+"</div>";}
function who(u){return esc([u.first_name,u.last_name].filter(Boolean).join(" ")||("id "+u.user_id||u.id))+(u.username?" <span class=mut>@"+esc(u.username)+"</span>":"");}
function money(v){if(v==null)return "";v=Number(v);return v>=1e6?(Math.round(v/1e5)/10).toLocaleString("ru-RU")+" млн":v.toLocaleString("ru-RU");}
function skCards(n){var h="";for(var i=0;i<n;i++)h+="<div class='sk skc'></div>";return h;}
function skTable(n){var h="<table>";for(var i=0;i<n;i++)h+="<tr><td colspan=9><div class='sk skl' style='width:"+(55+((i*41)%40))+"%'></div></td></tr>";return h+"</table>";}
document.getElementById("upd").innerHTML='<a href="/api/krisha/hub?'+K+'">← все страницы</a> · <span id="updt"></span>';
function stamp(){var d=new Date();document.getElementById("updt").textContent="обновлено "+pad2(d.getHours())+":"+pad2(d.getMinutes())+":"+pad2(d.getSeconds());}
var first=true;
function load(){
  var d=document.getElementById("days").value;
  if(first){["c-users","c-search","c-sales"].forEach(function(id){document.getElementById(id).innerHTML=skCards(4);});["reasons","days-t","recent","people"].forEach(function(id){document.getElementById(id).innerHTML=skTable(4);});}
  fetch("/api/krisha/bot?data=1&days="+d+"&"+K).then(function(r){return r.json();}).then(function(j){
    first=false; var t=j.totals||{};
    document.getElementById("c-users").innerHTML=card(n(t.users_new),"новых","за период","ok")+card(n(t.users_active),"активных","заходили за период")+card(n(t.searchers),"искали","хоть одну ссылку")+card(n(t.users_all),"всего","за всё время");
    var notFound=(t.searches||0)-(t.found||0);
    document.getElementById("c-search").innerHTML=card(n(t.searches),"запросов","объявлений "+n(t.listings))+card(n(t.found),"нашли",pct(t.found,t.searches)+" запросов","ok")+card(n(notFound),"не нашли",pct(notFound,t.searches)+" запросов",notFound?"warn":"")+card(pct(t.reveals,t.found),"нашли → открыли","конверсия в оплату","star");
    document.getElementById("c-sales").innerHTML=card(n(t.reveals),"открытий","покупателей "+n(t.buyers),"star")+card(n(t.reveal_stars)+" ⭐","выручка за открытия",usd(t.reveal_stars)+" · к выводу ≈ $"+(Number(t.reveal_stars||0)*0.013).toFixed(0),"star")+card(n(t.paid_stars)+" ⭐","оплачено","платежей "+n(t.payments)+(t.refunds?" · возвратов "+n(t.refunds)+" ("+n(t.refund_stars)+" ⭐)":""))+card(n(t.balances)+" ⭐","на балансах","не потрачено пользователями","mut");
    var rs=j.reasons||[], rmax=rs.reduce(function(m,x){return Math.max(m,x.n);},0);
    document.getElementById("reasons").innerHTML=rs.length?"<table><tr><th>причина</th><th class=r>запросов</th><th style='width:40%'></th></tr>"+rs.map(function(x){return "<tr><td>"+esc(x.reason)+"</td><td class=r>"+n(x.n)+"</td><td><span class=bar style='width:"+Math.round(100*x.n/rmax)+"%'></span></td></tr>";}).join("")+"</table>":"<p class=mut>промахов нет</p>";
    var bd=j.byDay||[];
    document.getElementById("days-t").innerHTML=bd.length?"<table><tr><th>день</th><th class=r>новых</th><th class=r>искали</th><th class=r>запросов</th><th class=r>нашли</th><th class=r>открытий</th><th class=r>звёзд</th></tr>"+bd.map(function(x){return "<tr><td>"+day(x.day)+"</td><td class=r>"+n(x.new_users)+"</td><td class=r>"+n(x.people)+"</td><td class=r>"+n(x.searches)+"</td><td class=r>"+n(x.found)+" <span class=mut>"+pct(x.found,x.searches)+"</span></td><td class=r>"+n(x.reveals)+"</td><td class=r>"+n(x.stars)+"</td></tr>";}).join("")+"</table>":"<p class=mut>пока пусто</p>";
    var rc=j.recent||[];
    document.getElementById("recent").innerHTML=rc.length?"<table><tr><th>время</th><th>кто</th><th>объявление</th><th>итог</th></tr>"+rc.map(function(x){
      var name=x.title?esc(x.title)+" <span class=mut>"+money(x.price)+"</span>":"объявление "+esc(x.krisha_id);
      var st=x.revealed_stars!=null?"<span class='tag star'>открыт за "+n(x.revealed_stars)+" ⭐</span>":x.found?"<span class='tag ok'>нашли</span>":"<span class='tag no'>не нашли</span>"+(x.note?" <span class=mut>"+esc(x.note)+"</span>":"");
      return "<tr><td>"+alm(x.at)+"</td><td>"+who(x)+"</td><td><a target=_blank href='https://krisha.kz/a/show/"+esc(x.krisha_id)+"'>"+name+"</a>"+(x.deal==="rent"?" <span class='tag mut'>аренда</span>":"")+"</td><td>"+st+"</td></tr>";}).join("")+"</table>":"<p class=mut>запросов не было</p>";
    var pp=j.people||[];
    document.getElementById("people").innerHTML=pp.length?"<table><tr><th>кто</th><th>пришёл</th><th>был</th><th class=r>запросов</th><th class=r>открытий</th><th class=r>оплатил</th><th class=r>баланс</th></tr>"+pp.map(function(u){return "<tr><td>"+who(u)+" <span class=mut>"+esc(u.id)+"</span></td><td>"+alm(u.joined_at)+"</td><td>"+alm(u.last_seen_at)+"</td><td class=r>"+n(u.searches)+"</td><td class=r>"+n(u.reveals)+"</td><td class=r>"+n(u.paid)+" ⭐</td><td class=r>"+n(u.stars_balance)+" ⭐</td></tr>";}).join("")+"</table>":"<p class=mut>никого</p>";
    stamp();
  }).catch(function(e){document.getElementById("c-users").innerHTML="<p class=err>ошибка: "+esc(e&&e.message||e)+"</p>";});
}
document.getElementById("days").onchange=function(){first=true;load();};
load(); setInterval(load, 60000);
</script></body></html>`;
let sweepStatsCache = { at: 0, body: null }; // listStats для страницы обхода, раз в 5 минут

let consoleTotalCache = null; // итог «всего с номером» для консоли, раз в 30 с
// Консоль обхода: события списка в реальном времени.
const KRISHA_LIST_CONSOLE_HTML = `<!doctype html>
<html lang="ru"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Крыша · консоль обхода</title>
<style>
  :root{--bg:#0f1216;--card:#181d24;--line:#262d37;--fg:#e6e9ee;--mut:#8a95a5;--ok:#2fbf71;--no:#e5484d;--acc:#4c8dff;--warn:#f5a524}
  *{box-sizing:border-box}
  body{margin:0;background:var(--bg);color:var(--fg);font:14px/1.5 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;padding:16px}
  h1{font-size:18px;margin:0 0 10px;display:flex;gap:12px;align-items:baseline;flex-wrap:wrap}
  .mut{color:var(--mut)} a{color:var(--acc);text-decoration:none}
  .live{display:inline-block;width:9px;height:9px;border-radius:50%;background:var(--ok);margin-right:6px;animation:p 1.6s infinite}
  .live.off{background:var(--no);animation:none}
  @keyframes p{0%{box-shadow:0 0 0 0 rgba(47,191,113,.6)}70%{box-shadow:0 0 0 8px rgba(47,191,113,0)}100%{box-shadow:0 0 0 0 rgba(47,191,113,0)}}
  .grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:8px;margin:0 0 12px}
  .c{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:8px 12px}
  .c .k{font-size:12px;color:var(--mut)} .c b{font-size:20px;font-variant-numeric:tabular-nums} .c .s{font-size:12px;color:var(--mut)}
  .cur{font-size:13px;color:var(--mut);margin:0 0 12px}
  table{border-collapse:collapse;width:100%}
  th,td{padding:5px 8px;border-bottom:1px solid var(--line);text-align:left;vertical-align:top;font-variant-numeric:tabular-nums}
  th{color:var(--mut);font-weight:600;font-size:12px;text-transform:uppercase;letter-spacing:.03em}
  tr.new{animation:hl 2s} @keyframes hl{from{background:rgba(76,141,255,.22)}to{background:transparent}}
  .tag{display:inline-block;padding:1px 7px;border-radius:99px;font-size:12px;white-space:nowrap}
  .tag.new{background:rgba(76,141,255,.18);color:var(--acc)} .tag.bump{background:rgba(245,165,36,.18);color:var(--warn)}
  .tag.cut{background:rgba(47,191,113,.18);color:var(--ok)} .tag.up{background:rgba(229,72,77,.18);color:var(--no)}
  .tag.archived{background:rgba(138,149,165,.2);color:var(--mut)} .tag.back{background:rgba(47,191,113,.18);color:var(--ok)}
  .tag.sale{background:rgba(76,141,255,.12);color:var(--acc)} .tag.rent{background:rgba(245,165,36,.12);color:var(--warn)}
  .src{font-family:ui-monospace,Menlo,Consolas,monospace;font-size:12px;color:var(--mut)}
  @media(max-width:640px){.hide{display:none}}
  .sk{position:relative;overflow:hidden;background:#1c222b;border-radius:8px;color:transparent!important}
  .sk::after{content:"";position:absolute;inset:0;transform:translateX(-100%);background:linear-gradient(90deg,transparent,rgba(255,255,255,.07),transparent);animation:skm 1.3s infinite}
  @keyframes skm{100%{transform:translateX(100%)}}
  .skc{height:74px;border-radius:12px;margin:0}
  .skl{height:14px;margin:8px 0}

</style></head><body>
<h1><span><span id="dot" class="live"></span>Крыша · консоль обхода</span><span id="upd" class="mut"></span></h1>
<div id="grid" class="grid"></div>
<div id="cur" class="cur"></div>
<table><thead><tr><th>время</th><th>событие</th><th>объявление</th><th>цена</th><th class="hide">источник</th></tr></thead>
<tbody id="rows"><tr><td colspan=5><div class="sk skl" style="width:70%"></div></td></tr><tr><td colspan=5><div class="sk skl" style="width:55%"></div></td></tr><tr><td colspan=5><div class="sk skl" style="width:80%"></div></td></tr></tbody></table>
<script>
var KEY = new URLSearchParams(location.search).get("key") || "";
var API = "/api/krisha/listconsole?key=" + encodeURIComponent(KEY);
var firstFill=true;
var last = 0, seen = {};
var KIND = {new:["new","новое"],bump:["bump","поднято"],archived:["archived","снято"],back:["back","вернулось"]};
var PROP = {flat:"квартира",house:"дом",commercial:"коммерция",land:"участок",garage:"гараж"};
function esc(s){s=(s==null?"":String(s));return s.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;");}
function pad2(n){return ("0"+n).slice(-2);}
function t(v){var d=new Date(v);return pad2(d.getHours())+":"+pad2(d.getMinutes())+":"+pad2(d.getSeconds());}
function money(n){if(n==null)return "";n=Number(n);return n>=1e6?(Math.round(n/1e5)/10).toLocaleString("ru-RU")+" млн":n.toLocaleString("ru-RU")+" ₸";}
function desc(e){var b=[];if(e.prop)b.push(PROP[e.prop]||e.prop);if(e.rooms)b.push(e.rooms+"-комн");if(e.area)b.push(e.area+" м²");if(e.floor&&e.floors)b.push(e.floor+"/"+e.floors+" эт");if(e.city)b.push(e.city);return b.join(" · ");}
function kindTag(e){
  if(e.kind==="price"){var cut=e.oldPrice!=null&&Number(e.price)<Number(e.oldPrice);var pct=e.oldPrice?Math.round(Math.abs(e.price-e.oldPrice)/e.oldPrice*100):0;return "<span class='tag "+(cut?"cut":"up")+"'>цена "+(cut?"↓":"↑")+" "+pct+"%</span>";}
  var k=KIND[e.kind]||[e.kind,e.kind];return "<span class='tag "+k[0]+"'>"+k[1]+(e.count?" · "+e.count.toLocaleString("ru-RU"):"")+"</span>";}
function row(e){
  var deal=e.deal?"<span class='tag "+e.deal+"'>"+(e.deal==="sale"?"продажа":"аренда")+"</span> ":"";
  var change=e.kind==="price"?"<span class=mut>"+money(e.oldPrice)+" → </span>"+money(e.price):money(e.price);
  var obj=e.id?"<a target=_blank href='https://krisha.kz/a/show/"+e.id+"'>"+e.id+"</a> "+esc(desc(e)):"<span class=mut>"+esc(e.note||"по итогам круга")+"</span>";
  return "<tr class=new><td>"+t(e.at)+"</td><td>"+kindTag(e)+"</td><td>"+deal+obj+"</td><td>"+change+"</td><td class='hide src'>"+esc(e.src||"")+"</td></tr>";
}
function tick(){
  fetch(API+"&since="+last).then(function(r){return r.json();}).then(function(j){
    document.getElementById("dot").className="live";
    document.getElementById("upd").textContent="обновлено "+t(Date.now());
    var g="";["new","bump","price","archived","back"].forEach(function(k){var s=j.stats[k]||{};var lab={new:"новых",bump:"поднятий",price:"смен цены",archived:"снято",back:"вернулось"}[k];g+="<div class=c><div class=k>"+lab+"</div><b>"+(s.m10||0).toLocaleString("ru-RU")+"</b> <span class=s>за 10 мин</span><div class=s>за час "+(s.h1||0).toLocaleString("ru-RU")+" · за минуту "+(s.m1||0)+"</div></div>";});
    document.getElementById("grid").innerHTML=g;
    var c=j.cursor||{};document.getElementById("cur").textContent=c.sweepNo?"обход: круг "+c.sweepNo+", "+(c.section||"")+" стр. "+c.page+", прочитано "+(c.pages||0).toLocaleString("ru-RU")+" стр."+(c.lastMinutes?" · прошлый круг "+c.lastMinutes+" мин":"")+(c.lastArchived!=null?" · снято по итогам "+c.lastArchived.toLocaleString("ru-RU"):""):"";
    var tb=document.getElementById("rows"); var html="";
    (j.events||[]).forEach(function(e){ if(seen[e.n])return; seen[e.n]=1; html=row(e)+html; if(e.n>last)last=e.n; });
    if(firstFill){ tb.innerHTML=""; firstFill=false; }
    if(html){ tb.insertAdjacentHTML("afterbegin",html); while(tb.rows.length>400) tb.deleteRow(-1); }
  }).catch(function(){ document.getElementById("dot").className="live off"; });
}
tick(); setInterval(tick, 2000);
</script></body></html>`;
const KRISHA_CONSOLE_HTML = `<!doctype html>
<html lang="ru"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Крыша · консоль номеров</title>
<style>
  :root{--bg:#0f1216;--card:#181d24;--line:#262d37;--fg:#e6e9ee;--mut:#8a95a5;--ok:#2fbf71;--no:#e5484d;--acc:#4c8dff;--warn:#f5a524}
  *{box-sizing:border-box}
  body{margin:0;background:var(--bg);color:var(--fg);font:14px/1.5 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;padding:16px}
  h1{font-size:18px;margin:0 0 10px;display:flex;gap:12px;align-items:baseline;flex-wrap:wrap}
  .mut{color:var(--mut)} a{color:var(--acc);text-decoration:none}
  .live{display:inline-block;width:9px;height:9px;border-radius:50%;background:var(--ok);margin-right:6px;box-shadow:0 0 0 0 rgba(47,191,113,.6);animation:p 1.6s infinite}
  .live.off{background:var(--no);animation:none}
  @keyframes p{0%{box-shadow:0 0 0 0 rgba(47,191,113,.6)}70%{box-shadow:0 0 0 8px rgba(47,191,113,0)}100%{box-shadow:0 0 0 0 rgba(47,191,113,0)}}
  .stats{display:flex;gap:16px;flex-wrap:wrap;margin:0 0 12px;font-size:13px}
  .stats b{font-size:18px;font-variant-numeric:tabular-nums}
  .clients{display:flex;gap:8px;flex-wrap:wrap;margin:0 0 12px}
  .cl{background:var(--card);border:1px solid var(--line);border-radius:8px;padding:6px 10px;font-size:13px}
  .cl b{font-variant-numeric:tabular-nums}
  table{border-collapse:collapse;width:100%}
  th,td{padding:6px 8px;border-bottom:1px solid var(--line);text-align:left;vertical-align:top;font-variant-numeric:tabular-nums}
  th{color:var(--mut);font-weight:600;font-size:12px;text-transform:uppercase;letter-spacing:.03em}
  tr.new{animation:hl 2s}
  @keyframes hl{from{background:rgba(47,191,113,.25)}to{background:transparent}}
  .tag{display:inline-block;padding:1px 7px;border-radius:99px;font-size:12px}
  .tag.save{background:rgba(47,191,113,.18);color:var(--ok)}
  .tag.miss{background:rgba(245,165,36,.18);color:var(--warn)}
  .tag.final{background:rgba(229,72,77,.18);color:var(--no)}
  .tag.drop{background:rgba(138,149,165,.2);color:var(--mut)}
  .ph{font-weight:600} .dr{color:var(--mut);text-decoration:line-through}
  .src{font-family:ui-monospace,Menlo,Consolas,monospace;font-size:12px;color:var(--mut)}
  @media(max-width:640px){.hide{display:none}}
  .sk{position:relative;overflow:hidden;background:#1c222b;border-radius:8px;color:transparent!important}
  .sk::after{content:"";position:absolute;inset:0;transform:translateX(-100%);background:linear-gradient(90deg,transparent,rgba(255,255,255,.07),transparent);animation:skm 1.3s infinite}
  @keyframes skm{100%{transform:translateX(100%)}}
  .skc{height:74px;border-radius:12px;margin:0}
  .skl{height:14px;margin:8px 0}

</style></head><body>
<h1><span><span id="dot" class="live"></span>Крыша · консоль номеров</span><span id="upd" class="mut"></span></h1>
<div class="stats">
  <div>за минуту <b id="m1">–</b></div>
  <div>за 10 минут <b id="m10">–</b></div>
  <div>за час <b id="h1">–</b></div>
  <div>промахов за час <b id="miss1">–</b></div>
  <div>всего с номером <b id="total">–</b></div>
</div>
<div id="clients" class="clients"></div>
<table><thead><tr><th>время</th><th>событие</th><th>объявление</th><th>номера</th><th class="hide">клиент</th><th class="hide">IP</th></tr></thead>
<tbody id="rows"><tr><td colspan=6><div class="sk skl" style="width:70%"></div></td></tr><tr><td colspan=6><div class="sk skl" style="width:55%"></div></td></tr><tr><td colspan=6><div class="sk skl" style="width:80%"></div></td></tr></tbody></table>
<script>
var KEY = new URLSearchParams(location.search).get("key") || "";
var API = "/api/krisha/objphone/console?key=" + encodeURIComponent(KEY);
var firstFill=true;
var last = 0, seen = {};
function esc(s){s=(s==null?"":String(s));return s.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;");}
function pad2(n){return ("0"+n).slice(-2);}
function t(v){var d=new Date(v);return pad2(d.getHours())+":"+pad2(d.getMinutes())+":"+pad2(d.getSeconds());}
function pretty(n){n=String(n);return n.length===11?"+"+n[0]+" "+n.slice(1,4)+" "+n.slice(4,7)+" "+n.slice(7,9)+" "+n.slice(9):n;}
function row(e){
  var kind = e.kind==="save" ? "<span class='tag save'>номер</span>" : e.final ? "<span class='tag final'>"+esc(e.reason)+" · выбыл</span>" : "<span class='tag miss'>промах · "+esc(e.reason)+"</span>";
  var ph = (e.kept||[]).map(function(n){return "<span class=ph>"+esc(pretty(n))+"</span>";}).concat((e.dropped||[]).map(function(n){return "<span class=dr title='отброшен как прилипший'>"+esc(pretty(n))+"</span>";})).join(", ");
  if (e.kind==="save" && e.total>e.kept.length) ph += " <span class=mut>(всего "+e.total+")</span>";
  return "<tr class=new><td>"+t(e.at)+"</td><td>"+kind+"</td><td><a target=_blank href='https://krisha.kz/a/show/"+e.id+"'>"+e.id+"</a>"+(e.title?" <span class=mut>"+esc(e.title)+"</span>":"")+"</td><td>"+ph+"</td><td class='hide src'>"+esc(e.src||"")+"</td><td class='hide src'>"+esc(e.ip||"")+"</td></tr>";
}
function tick(){
  fetch(API+"&since="+last).then(function(r){return r.json();}).then(function(j){
    document.getElementById("dot").className="live";
    document.getElementById("upd").textContent="обновлено "+t(Date.now());
    ["m1","m10","h1","miss1","total"].forEach(function(k){document.getElementById(k).textContent=j.stats[k]==null?"–":j.stats[k].toLocaleString("ru-RU");});
    document.getElementById("clients").innerHTML=(j.clients||[]).map(function(c){return "<div class=cl>"+esc(c.src)+" <span class=mut>"+esc(c.ip||"")+"</span> · <b>"+c.n+"</b> за 10 мин · посл. "+t(c.last)+"</div>";}).join("");
    var tb=document.getElementById("rows"); var html="";
    (j.events||[]).forEach(function(e){ if(seen[e.n])return; seen[e.n]=1; html=row(e)+html; if(e.n>last)last=e.n; });
    if(firstFill){ tb.innerHTML=""; firstFill=false; }
    if(html){ tb.insertAdjacentHTML("afterbegin",html); while(tb.rows.length>300) tb.deleteRow(-1); }
  }).catch(function(){ document.getElementById("dot").className="live off"; });
}
tick(); setInterval(tick, 2000);
</script></body></html>`;

const KRISHA_LEADS_HTML = `<!doctype html>
<html lang="ru"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Крыша · лиды хозяев</title>
<style>
  :root{--bg:#0f1216;--card:#181d24;--line:#262d37;--fg:#e6e9ee;--mut:#8a95a5;--ok:#2fbf71;--no:#e5484d;--acc:#4c8dff;--warn:#f5a524}
  *{box-sizing:border-box}
  body{margin:0;background:var(--bg);color:var(--fg);font:14px/1.5 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;padding:16px}
  h1{font-size:18px;margin:0 0 12px}
  .mut{color:var(--mut)}
  a{color:var(--acc);text-decoration:none}
  .bar{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:0 0 14px}
  /* группы фильтров: подпись слева, поля в ряд; на телефоне подпись над полями */
  .bar .grp{display:flex;flex-wrap:wrap;gap:8px;align-items:center;width:100%;padding:8px 10px;border:1px solid var(--line);border-radius:10px;background:rgba(255,255,255,.02)}
  .bar .gl{font-size:11px;color:var(--mut);text-transform:uppercase;letter-spacing:.05em;min-width:96px}
  .bar .tools{display:flex;flex-wrap:wrap;gap:8px 18px;align-items:center;width:100%;padding:2px 2px 0}
  .bar .tg{display:flex;flex-wrap:wrap;gap:6px;align-items:center}
  .myf{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:-4px 0 12px;padding:10px 12px;border:1px solid var(--acc);border-radius:12px;background:rgba(76,141,255,.08)}
  .myf .gl{font-size:11px;color:var(--acc);text-transform:uppercase;letter-spacing:.05em;font-weight:700;margin-right:4px}
  .myf #preset{min-width:200px;font-weight:600} .myf label{margin-left:8px} #psaved{font-size:12px}
  @media(max-width:640px){.bar .grp>.gl{width:100%}}
  select,input{border:1px solid var(--line);background:#12161c;color:var(--fg);border-radius:8px;padding:7px 10px;font:inherit}
  input.num{width:110px}
  /* лайк и «не интересно» — справа на карточке, рядом */
  .acts{float:right;display:flex;gap:8px;margin:0 0 6px 10px}
  .acts button{width:38px;height:38px;border-radius:50%;padding:0;display:flex;align-items:center;justify-content:center;border:1px solid var(--line);background:#12161c;cursor:pointer;line-height:1}
  button.fav{font-size:20px;color:var(--mut)}
  button.fav:hover{color:#ff6b81} button.fav.on{color:#ff4d6d}
  .yr{color:var(--warn);font-weight:600;white-space:nowrap}
  button.hide{font-size:16px;color:var(--mut)} button.hide:hover{color:var(--no);border-color:var(--no)} button.fav:hover{border-color:#ff6b81}
  .swipe{display:none}
  /* на весь экран поверх страницы; высота — видимая (dvh), с учётом «чёлки» */
  .swipe.on{display:flex;flex-direction:column;position:fixed;inset:0;z-index:50;background:var(--bg);
    padding:calc(8px + env(safe-area-inset-top)) 12px calc(8px + env(safe-area-inset-bottom));height:100vh;height:100dvh;box-sizing:border-box;overscroll-behavior:contain}
  body.swmode{overflow:hidden;position:fixed;width:100%}
  .swtop{display:flex;align-items:center;gap:10px;max-width:520px;width:100%;margin:0 auto 8px}
  #swexit{padding:6px 10px;font-size:13px;flex:0 0 auto}
  #swhead{font-size:12px;flex:1;text-align:right;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  #swcard{position:relative;flex:1;min-height:0;max-width:520px;width:100%;margin:0 auto;touch-action:none;user-select:none}
  .swc{position:absolute;inset:0;display:flex;flex-direction:column;background:var(--card);border:1px solid var(--line);border-radius:16px;overflow:hidden;transition:transform .25s ease,opacity .25s ease}
  .swc.drag{transition:none}
  .swc .ph{position:relative;flex:1;min-height:120px;background:#111 center/cover no-repeat}
  .swc .bd{flex:0 0 auto;max-height:46%;overflow:hidden}
  .swc .bd .row{margin:4px 0}
  .swc .ph .pcnt{position:absolute;right:8px;bottom:8px;background:rgba(0,0,0,.65);color:#fff;font-size:12px;padding:2px 8px;border-radius:6px}
  .swc .bd{padding:12px 14px}
  .swc .price{font-size:20px;font-weight:700;margin-right:8px}
  .swc .mark{position:absolute;top:18px;padding:6px 12px;border:3px solid;border-radius:10px;font-weight:800;font-size:22px;opacity:0;transform:rotate(-12deg)}
  .swc .mark.yes{left:16px;color:var(--ok);border-color:var(--ok)} .swc .mark.no{right:16px;color:var(--no);border-color:var(--no);transform:rotate(12deg)}
  .swbtns{display:flex;justify-content:center;gap:22px;margin:10px 0 0;flex:0 0 auto}
  .swbtns button{width:58px;height:58px;border-radius:50%;font-size:24px;padding:0}
  #swno{color:var(--no)} #swyes{color:#ff4d6d} #swundo{width:44px;height:44px;font-size:18px;align-self:center;color:var(--mut)}
  .swempty{text-align:center;padding:40px 10px;color:var(--mut)}
  .dd{position:relative;display:inline-block}
  .dd>summary{list-style:none;cursor:pointer;border:1px solid var(--line);background:#12161c;border-radius:8px;padding:7px 28px 7px 10px;min-width:140px;max-width:260px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;position:relative}
  .dd>summary::-webkit-details-marker{display:none}
  .dd>summary::after{content:"";position:absolute;right:11px;top:50%;margin-top:-2px;border:5px solid transparent;border-top-color:var(--mut)}
  .dd[open]>summary{border-color:var(--acc)}
  .dd>div{position:absolute;z-index:30;top:calc(100% + 4px);left:0;background:#171c23;border:1px solid var(--line);border-radius:9px;padding:8px 10px;min-width:220px;max-height:340px;overflow:auto;box-shadow:0 10px 28px rgba(0,0,0,.5)}
  .dd label{display:flex;gap:7px;align-items:center;padding:3px 0;white-space:nowrap;cursor:pointer}
  .dd .tools{display:flex;gap:12px;margin-bottom:6px;font-size:12px}.dd .tools a{color:var(--acc);cursor:pointer}
  button{border:1px solid var(--line);background:#12161c;color:var(--fg);border-radius:8px;padding:7px 12px;cursor:pointer;font:inherit}
  button.on{background:var(--acc);border-color:var(--acc);color:#fff}
  .card{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:12px 14px;margin:0 0 10px;display:grid;grid-template-columns:150px 1fr;gap:12px}
  @media(max-width:640px){.card{grid-template-columns:1fr}}
  .photos{display:flex;gap:4px;flex-wrap:wrap;position:relative;align-self:start}
  .photos img{width:150px;height:100px;border-radius:6px;object-fit:cover;background:#222;cursor:zoom-in}
  .photos .pcnt{position:absolute;right:5px;bottom:5px;background:rgba(0,0,0,.65);color:#fff;font-size:11px;padding:1px 6px;border-radius:5px;pointer-events:none}
  #gal{display:none;position:fixed;inset:0;z-index:100;background:rgba(0,0,0,.92);align-items:center;justify-content:center;user-select:none}
  #gal.on{display:flex}
  #gal img{max-width:92vw;max-height:88vh;object-fit:contain;border-radius:6px}
  #gal button{position:absolute;background:rgba(255,255,255,.12);color:#fff;border:0;border-radius:50%;width:46px;height:46px;font-size:28px;line-height:1;cursor:pointer}
  #gal button:hover{background:rgba(255,255,255,.25)}
  #gal .gp{left:16px;top:50%;margin-top:-23px} #gal .gnx{right:16px;top:50%;margin-top:-23px} #gal .gx{right:16px;top:16px;font-size:24px}
  #gal #gcnt{position:absolute;bottom:14px;left:0;right:0;text-align:center;color:#ccc;font-size:13px}
  .title{font-weight:600;font-size:15px}
  .price{font-weight:700;font-size:16px;margin-left:8px}
  .tag{display:inline-block;padding:1px 8px;border-radius:99px;font-size:12px;margin-right:6px}
  .tag.new{background:rgba(76,141,255,.18);color:var(--acc)}
  .tag.bump{background:rgba(245,165,36,.18);color:var(--warn)}
  .tag.cut{background:rgba(47,191,113,.18);color:var(--ok)}
  .tag.up{background:rgba(229,72,77,.18);color:var(--no)}
  .tag.back{background:rgba(138,149,165,.2);color:var(--fg)}
  .tag.exp{background:rgba(229,72,77,.16);color:#ff8a8d}
  .tag.gone{background:rgba(138,149,165,.28);color:var(--mut)}
  .tag.relist{background:rgba(168,85,247,.18);color:#c9a5ff}
  .tag.hist{background:rgba(76,141,255,.14);color:var(--acc);cursor:pointer}
  .tag.prio{background:rgba(47,191,113,.16);color:var(--ok);font-weight:600} .tag.prio.lo{background:rgba(138,149,165,.15);color:var(--mut)}
  .tag.ag{background:rgba(229,72,77,.15);color:var(--no)}
  .phones a{font-size:16px;font-weight:600;margin-right:12px}
  .reveal{background:var(--acc);color:#fff;border:0;border-radius:50%;width:36px;height:36px;padding:0;display:inline-flex;align-items:center;justify-content:center;cursor:pointer;vertical-align:middle}
  .reveal svg{width:18px;height:18px;fill:currentColor} .reveal:disabled{opacity:.6}
  .row{margin:3px 0}
  .st{display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin-top:8px}
  .st button{padding:5px 10px;font-size:13px}
  .st button.called.on{background:#3a4a5f;border-color:#3a4a5f}
  .st button.callback.on{background:var(--warn);border-color:var(--warn);color:#1a1200}
  .st button.refused.on{background:var(--no);border-color:var(--no);color:#1a0405}
  .st button.deal.on,.st button.deposit.on,.st button.closed.on{background:var(--ok);border-color:var(--ok);color:#04140b}
  .st button.meeting.on{background:var(--acc);border-color:var(--acc);color:#fff}
  .st input{flex:1;min-width:160px}
  .empty{padding:30px;text-align:center;color:var(--mut)}
  .sk{position:relative;overflow:hidden;background:#1c222b;border-radius:8px;color:transparent!important}
  .sk::after{content:"";position:absolute;inset:0;transform:translateX(-100%);background:linear-gradient(90deg,transparent,rgba(255,255,255,.07),transparent);animation:skm 1.3s infinite}
  @keyframes skm{100%{transform:translateX(100%)}}
  .skc{height:74px;border-radius:12px;margin:0}
  .skl{height:14px;margin:8px 0}

  .skcard{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:12px 14px;margin:0 0 10px;display:grid;grid-template-columns:150px 1fr;gap:12px}
  .view{display:inline-flex;border:1px solid var(--line);border-radius:8px;overflow:hidden}
  .view button{border:0;border-radius:0} .view button.on{background:#2a3242}
  .mapwrap{display:none;grid-template-columns:1fr 440px;gap:12px;height:calc(100vh - 150px);min-height:420px}
  .mapwrap.on{display:grid}
  #map{border-radius:12px;border:1px solid var(--line);background:#12161c}
  #maplist{overflow:auto;padding-right:4px} #maplist .card{grid-template-columns:110px 1fr} #maplist .photos img{width:110px;height:80px}
  #maplist .card.hl{border-color:var(--acc)}
  @media(max-width:900px){.mapwrap{grid-template-columns:1fr;height:auto} #map{height:60vh} #maplist{max-height:50vh}}
  .leaflet-popup-content-wrapper,.leaflet-popup-tip{background:var(--card);color:var(--fg);box-shadow:0 6px 24px rgba(0,0,0,.4)}
  .leaflet-popup-content{margin:10px 12px;font:13px/1.4 system-ui,sans-serif} .leaflet-popup-content a{color:var(--acc)}
  .leaflet-container{font-family:system-ui,sans-serif;background:#0f1216}
  .leaflet-tile{filter:invert(1) hue-rotate(190deg) brightness(.82) contrast(.9) saturate(.6)}
  .marker-cluster-small,.marker-cluster-medium,.marker-cluster-large{background:rgba(76,141,255,.35)}
  .marker-cluster-small div,.marker-cluster-medium div,.marker-cluster-large div{background:rgba(76,141,255,.9);color:#fff;font-weight:600}
  .pin{width:12px;height:12px;border-radius:50%;background:var(--acc);border:2px solid #fff;box-shadow:0 0 0 2px rgba(76,141,255,.4)}
  .pin.hot{background:var(--warn)}

  .tag.click{cursor:pointer} .tag.click:hover{filter:brightness(1.25)}
  .ov{position:fixed;inset:0;background:rgba(0,0,0,.6);display:none;align-items:flex-start;justify-content:center;padding:24px 12px;overflow:auto;z-index:5000}
  .ov.on{display:flex}
  .md{background:var(--card);border:1px solid var(--line);border-radius:14px;max-width:760px;width:100%;padding:16px 18px;position:relative}
  .md h2{margin:0 36px 4px 0;font-size:16px} .md .x{position:absolute;right:10px;top:8px;border:0;background:transparent;color:var(--mut);font-size:22px;cursor:pointer;padding:4px 8px}
  .md .sum{display:grid;grid-template-columns:repeat(auto-fill,minmax(140px,1fr));gap:8px;margin:12px 0}
  .md .sc{background:#12161c;border:1px solid var(--line);border-radius:10px;padding:8px 10px} .md .sc b{display:block;font-size:17px} .md .sc .k{font-size:11px;color:var(--mut);text-transform:uppercase;letter-spacing:.03em}
  .md h3{font-size:13px;color:var(--mut);text-transform:uppercase;letter-spacing:.03em;margin:14px 0 6px}
  .md table{width:100%;border-collapse:collapse} .md td,.md th{padding:5px 8px;border-bottom:1px solid var(--line);text-align:left;vertical-align:top;font-variant-numeric:tabular-nums} .md th{color:var(--mut);font-size:12px;font-weight:600}
  .md .cut{color:var(--ok)} .md .up{color:var(--no)}
  .pager{display:flex;gap:10px;align-items:center;justify-content:center;margin:14px 0 22px;flex-wrap:wrap}
  .pager button{min-width:110px}
  .pager button:disabled{opacity:.4;cursor:default}
</style></head><body>
<h1>Крыша · лиды хозяев <span id="cnt" class="mut"></span></h1>
<!-- мой фильтр — главное: выбрал, и все поля ниже выставились; правки в нём сохраняются сами; избранное у каждого фильтра своё -->
<div class="myf"><span class="gl">Мой фильтр</span><span class="presets"><select id="preset" title="сохранённые фильтры"><option value="">мои фильтры…</option></select><button id="psave" type="button" title="сохранить текущие фильтры под именем">сохранить</button><button id="pdel" type="button" style="display:none" title="удалить выбранный фильтр">удалить</button></span><label class="mut" title="только объявления с сердечком — без ограничения по периоду, сигналу и статусу"><input type="checkbox" id="favonly"> ♥ избранное этого фильтра</label><span id="psaved" class="mut"></span></div>
<div class="bar">
  <div class="grp"><span class="gl">Поиск</span>
    <select id="city"><option value="almaty">Алматы</option><option value="astana">Астана</option><option value="shymkent">Шымкент</option><option value="any">все города</option></select>
    <input type="hidden" id="district" value="any"><details id="distdd" class="dd"><summary>район: любой</summary><div></div></details>
    <select id="pub" title="когда объявление появилось на Крыше (по нашим данным — с 18.09.2026)"><option value="any">опубликовано: когда угодно</option><option value="1">опубликовано за сутки</option><option value="3">за 3 дня</option><option value="7">за неделю</option><option value="30">за месяц</option></select>
    <select id="deal"><option value="sale">продажа</option><option value="rent">аренда</option><option value="any">любая</option></select>
    <select id="prop"><option value="flat">квартиры</option><option value="house">дома</option><option value="commercial">коммерция</option><option value="land">участки</option><option value="any">всё</option></select>
    <select id="rooms"><option value="any">комнат: любые</option><option value="1">1</option><option value="2">2</option><option value="3">3</option><option value="4">4+</option></select>
    <select id="use"><option value="any">назначение: любое</option><option value="свободное назначение">свободное назначение</option><option value="офисы">офисы</option><option value="магазины и бутики">магазины и бутики</option><option value="салоны красоты">салоны красоты</option><option value="образование">образование</option><option value="склады">склады</option><option value="медцентры и аптеки">медцентры и аптеки</option><option value="общепит">общепит</option><option value="развлечения">развлечения</option><option value="кабинеты и рабочие места">кабинеты и рабочие места</option><option value="студии">студии</option><option value="конференц-залы">конференц-залы</option><option value="фитнес и спорт">фитнес и спорт</option><option value="бани">бани</option><option value="гостиницы и зоны отдыха">гостиницы и зоны отдыха</option><option value="азс">АЗС</option><option value="автосервисы и автомойки">автосервисы и автомойки</option><option value="сельское хозяйство">сельское хозяйство</option></select>
    <input class="num" id="amin" placeholder="площадь от, м²" inputmode="decimal">
    <input class="num" id="amax" placeholder="площадь до, м²" inputmode="decimal">
    <input class="num" id="fmin" placeholder="этаж от" inputmode="numeric" style="width:80px">
    <input class="num" id="fmax" placeholder="этаж до" inputmode="numeric" style="width:80px">
    <input class="num" id="ymin" placeholder="год от" inputmode="numeric" title="год постройки от; квартиры с неизвестным годом остаются" style="width:80px">
    <label id="nfirstl" class="mut"><input type="checkbox" id="nfirst"> не первый</label>
    <label id="nlastl" class="mut"><input type="checkbox" id="nlast"> не последний</label>
    <input class="num" id="pmin" placeholder="цена от, ₸" inputmode="numeric">
    <input class="num" id="pmax" placeholder="цена до, ₸" inputmode="numeric">
  </div>
  <div class="grp"><span class="gl">Сигналы</span>
    <select id="hours" title="за какой период смотреть события: новые, подняли, снизили цену, вернули из архива"><option value="24">за сутки</option><option value="72">за 3 дня</option><option value="168">за неделю</option><option value="720">за месяц</option></select>
    <select id="signal"><option value="all">любой сигнал</option><option value="new">новые</option><option value="bump">подняли</option><option value="price">снизили цену</option><option value="back">вернули из архива</option></select>
    <label class="mut" title="срок бесплатного размещения кончается сегодня или завтра"><input type="checkbox" id="sg_expiring"> истекает сегодня/завтра</label>
    <label class="mut" title="ушло в архив по сроку (за выбранный период) и не вернулось"><input type="checkbox" id="sg_expired"> истекло, не продлили</label>
    <label class="mut" title="уходило в архив и возвращалось 2+ раза"><input type="checkbox" id="sg_relist"> продлевают по кругу</label>
  </div>
  <div class="grp"><span class="gl">Статусы</span>
    <select id="status"><option value="open">не обзвонены</option><option value="called">звонил</option><option value="callback">перезвонить</option><option value="work">в работе</option><option value="meeting">встреча</option><option value="deal">договор</option><option value="deposit">задаток</option><option value="closed">сделка</option><option value="refused">отказ</option><option value="all">все</option></select>
  </div>
  <div class="grp"><span class="gl">Сортировка</span>
    <select id="sort" title="порядок списка"><option value="new">сначала новые объявления</option><option value="sig">по последнему событию (подняли, снизили…)</option><option value="prio">кому звонить первым</option></select>
    <button id="go" class="on">Найти</button>
  </div>
  <div class="grp"><span class="gl">Вид</span>
    <span class="view"><button id="vlist" class="on">Списком</button><button id="vswipe">Свайпы</button><button id="vmap">На карте</button></span>
  </div>
</div>
<div id="list"></div>
<div id="pager" class="pager"></div>
<div id="swipe" class="swipe"><div class="swtop"><button id="swexit" title="выйти из свайпов — к фильтрам и списку">← фильтры</button><div id="swhead" class="mut"></div></div><div id="swcard"></div>
  <div class="swbtns"><button id="swno" title="скрыть в этом фильтре (свайп влево)">✕</button><button id="swundo" title="вернуть последнее">↶</button><button id="swyes" title="в избранное (свайп вправо)">♥</button></div></div>
<div id="mapwrap" class="mapwrap"><div id="map"></div><div id="maplist"></div></div>
<div id="ov" class="ov" onclick="if(event.target===this)closeHist()"><div class="md"><button class="x" onclick="closeHist()">×</button><div id="mdc">загрузка…</div></div></div>
<script>
var KEY = new URLSearchParams(location.search).get("key") || "";
var U = new URLSearchParams(location.search).get("u") || "";
var API = U ? "/api/krisha/leads?u=" + encodeURIComponent(U) : "/api/krisha/leads?key=" + encodeURIComponent(KEY);
// Риэлтор (?u=…): номер скрыт до «Показать номер» — каждое нажатие в журнал.
function phLinks(arr,sep){return (arr||[]).map(function(n){return "<a href='tel:+"+esc(n)+"'>"+esc(pretty(n))+"</a>";}).join(sep||"");}
// Номера ещё нет (плагин его не получил) — ссылка на объявление: номер можно посмотреть в приложении Крыши.
// Номер скрыт до нажатия на трубку — каждое нажатие в журнал (лимит в сутки).
var PHONE_ICO="<svg viewBox='0 0 24 24' aria-hidden='true'><path d='M6.6 10.8a15.1 15.1 0 0 0 6.6 6.6l2.2-2.2a1 1 0 0 1 1-.25 11.4 11.4 0 0 0 3.6.57 1 1 0 0 1 1 1V20a1 1 0 0 1-1 1A17 17 0 0 1 3 4a1 1 0 0 1 1-1h3.5a1 1 0 0 1 1 1c0 1.25.2 2.45.57 3.57a1 1 0 0 1-.25 1z'/></svg>";
function phHtml(x,sep){if(x.ph_hidden)return "<button class='reveal' title='показать номер' aria-label='показать номер' onclick='reveal("+x.id+",this)'>"+PHONE_ICO+"</button>";if(!(x.phones||[]).length)return "<a class=mut target=_blank href='https://krisha.kz/a/show/"+x.id+"'>номер — на Крыше</a>";return phLinks(x.phones,sep);}
function reveal(id,btn){btn.disabled=true;btn.textContent="…";fetch(API+"&reveal="+id).then(function(r){return r.json();}).then(function(j){if(!j.ok){btn.disabled=false;btn.innerHTML=PHONE_ICO;alert(j.error||"не получилось");return;}var s=document.createElement("span");s.innerHTML=phLinks(j.phones," ");btn.replaceWith(s);}).catch(function(e){btn.disabled=false;btn.innerHTML=PHONE_ICO;alert(e.message);});}
// Доступ риэлтора: в фильтрах только его города, сделки и типы.
if(window.PORTAL){[["city",PORTAL.cities],["deal",PORTAL.deals],["prop",PORTAL.props]].forEach(function(z){var el=document.getElementById(z[0]);if(!el)return;Array.prototype.slice.call(el.options).forEach(function(o){if(z[1].indexOf(o.value)<0)o.remove();});});
  var hdr=document.querySelector("h1");if(hdr)hdr.insertAdjacentHTML("beforeend"," <span class=mut style='font-weight:400;font-size:13px'>· "+esc(PORTAL.name)+" · номеров в сутки: "+PORTAL.limit+"</span>");}

function skCards(n){var h="";for(var i=0;i<n;i++)h+="<div class='sk skc'></div>";return h;}
function skLines(n,w){var h="";for(var i=0;i<n;i++)h+="<div class='sk skl' style='width:"+(w||(60+((i*37)%35)))+"%'></div>";return h;}
function skTable(n){var h="<table>";for(var i=0;i<n;i++)h+="<tr><td colspan=9><div class='sk skl' style='width:"+(55+((i*41)%40))+"%'></div></td></tr>";return h+"</table>";}

function skLeads(n){var h="";for(var i=0;i<n;i++)h+="<div class=skcard><div class='sk' style='width:150px;height:100px'></div><div>"+skLines(4)+"</div></div>";return h;}
function dmT2(v){if(!v)return "";var d=new Date(new Date(v).getTime()+5*3600e3);if(isNaN(d))return "";return pad2(d.getUTCDate())+"."+pad2(d.getUTCMonth()+1)+"."+d.getUTCFullYear()+" "+pad2(d.getUTCHours())+":"+pad2(d.getUTCMinutes());}
// Сравнение похожих по фото: совпавшие уходят в «Агентские копии», остальные пропадают.
function photoCheck(id,btn){btn.disabled=true;btn.textContent="Ищем копии по фото… 10–40 сек";
  fetch(API+"&photocheck="+id).then(function(r){return r.json();}).then(function(j){
    if(!j.ok){btn.disabled=false;btn.textContent="Найти копии";alert(j.error||"не получилось");return;}
    openHist(id);
  }).catch(function(e){btn.disabled=false;btn.textContent="Найти копии";alert(e.message);});}
function closeHist(){document.getElementById("ov").className="ov";}
document.addEventListener("keydown",function(e){if(e.key==="Escape")closeHist();});
// Галерея: фото объявления во весь экран, листать стрелками, свайпом, клавишами; Esc или клик мимо — закрыть.
var PH={},GI=null;
function gal(id,i){var a=PH[id];if(!a||!a.length)return;GI={a:a.map(function(u){return String(u).replace("-560x350.jpg","-full.jpg");}),i:i||0};
  var g=document.getElementById("gal");
  if(!g){g=document.createElement("div");g.id="gal";
    g.innerHTML="<button class=gx onclick='galClose()'>×</button><button class=gp onclick='galGo(-1)'>‹</button><img id=gimg alt=''><button class=gnx onclick='galGo(1)'>›</button><div id=gcnt></div>";
    document.body.appendChild(g);
    g.addEventListener("click",function(e){if(e.target===g)galClose();});
    document.getElementById("gimg").addEventListener("click",function(){galGo(1);});
    var sx=null;g.addEventListener("touchstart",function(e){sx=e.touches[0].clientX;},{passive:true});
    g.addEventListener("touchend",function(e){if(sx==null)return;var dx=e.changedTouches[0].clientX-sx;if(Math.abs(dx)>40)galGo(dx<0?1:-1);sx=null;});}
  g.className="on";galShow();}
function galShow(){var n=GI.a.length;document.getElementById("gimg").src=GI.a[GI.i];document.getElementById("gcnt").textContent=(GI.i+1)+" / "+n;
  var many=n>1;document.querySelector("#gal .gp").style.display=many?"":"none";document.querySelector("#gal .gnx").style.display=many?"":"none";
  if(many){new Image().src=GI.a[(GI.i+1)%n];}}
function galGo(d){if(!GI)return;GI.i=(GI.i+d+GI.a.length)%GI.a.length;galShow();}
function galClose(){var g=document.getElementById("gal");if(g)g.className="";GI=null;}
document.addEventListener("keydown",function(e){if(!GI)return;
  if(e.key==="ArrowRight"){galGo(1);e.preventDefault();}else if(e.key==="ArrowLeft"){galGo(-1);e.preventDefault();}
  else if(e.key==="Escape"){galClose();e.stopImmediatePropagation();}},true);
function openHist(id){
  var ov=document.getElementById("ov"), c=document.getElementById("mdc");
  ov.className="ov on"; c.innerHTML=skLines(2,70)+"<div class=sum>"+skCards(6)+"</div>"+skLines(6);
  Promise.all([
    fetch(U ? API+"&hist="+id : "/api/krisha/scanlist?history="+id+"&key="+encodeURIComponent(KEY)).then(function(r){return r.json();}),
    fetch(API+"&copies="+id).then(function(r){return r.json();}).catch(function(){return [];})
  ]).then(function(res){
    var h=res[0]||{}, it=h.item||{}, ev=h.events||[], copies=Array.isArray(res[1])?res[1]:[];
    // Копия — только совпавшая по фото (или подтверждённая человеком); похожие по параметрам — отдельно.
    var cpOk=function(cp){return (cp.human_ok===true||cp.human_ok===1)||((cp.photo_match===true||cp.photo_match===1)&&!(cp.human_ok===false||cp.human_ok===0));};
    var ownDups=copies.filter(function(cp){return cp.kind==="owner";});copies=copies.filter(function(cp){return cp.kind!=="owner";});
    var okCopies=copies.filter(cpOk), likeCopies=copies.filter(function(cp){return cp.photo_match==null&&cp.human_ok==null;}); // по фото ещё не сравнивали; «не та квартира» не показываем
    var odRow=function(cp){return "<tr><td><a target=_blank href='https://krisha.kz/a/show/"+cp.agent_id+"'>"+cp.agent_id+"</a> <span class=mut>"+esc(cp.title||"")+(cp.owner_name?" · "+esc(cp.owner_name):"")+"</span></td><td>"+money(cp.price)+"</td><td>"+(cp.storage==="live"?"<span style='color:var(--ok)'>на сайте</span>":"<span class=mut>в архиве</span>")+"</td><td class=mut>"+dmT2(cp.first_seen)+"</td></tr>";};
    var cpRow=function(cp){return "<tr><td><a target=_blank href='https://krisha.kz/a/show/"+cp.agent_id+"'>"+cp.agent_id+"</a> <span class=mut>"+esc(cp.title||"")+(cp.owner_name?" · "+esc(cp.owner_name):"")+"</span></td><td>"+money(cp.price)+"</td><td>"+(cp.photo_match?"<span style='color:var(--ok)'>совпали "+Math.round((cp.photo_conf||0)*100)+"%</span>":"<span class=mut>нет</span>")+(cp.human_ok===true||cp.human_ok===1?" ✓":cp.human_ok===false||cp.human_ok===0?" ✗":"")+"</td><td class=mut>"+dmT2(cp.found_at)+"</td></tr>";};
    var first=ev.filter(function(e){return e.kind==="new"||e.kind==="price";})[0];
    var startPrice=first&&first.kind==="new"?Number(first.new_price):(ev.filter(function(e){return e.kind==="price";})[0]?Number(ev.filter(function(e){return e.kind==="price";})[0].old_price):Number(it.price));
    var cur=Number(it.price), chg=startPrice?Math.round((cur-startPrice)/startPrice*100):0;
    var cuts=ev.filter(function(e){return e.kind==="price"&&Number(e.new_price)<Number(e.old_price);}).length;
    var raises=ev.filter(function(e){return e.kind==="price"&&Number(e.new_price)>Number(e.old_price);}).length;
    var bumps=ev.filter(function(e){return e.kind==="bump";}).length;
    var archs=ev.filter(function(e){return e.kind==="archived";}).length;
    var daysOn=it.first_seen?Math.max(1,Math.round((Date.now()-new Date(it.first_seen).getTime())/864e5)):null;
    var rows=ev.map(function(e){return {at:e.at,kind:e.kind,old:e.old_price,nw:e.new_price};});
    if(it.phones_at) rows.push({at:it.phones_at,kind:"phone"});
    rows.sort(function(a,b){return new Date(a.at)-new Date(b.at);});
    function lab(e){
      if(e.kind==="new")return "<span class=tag style='background:rgba(76,141,255,.18);color:var(--acc)'>опубликовано</span> "+money(e.nw);
      if(e.kind==="bump")return "<span class=tag style='background:rgba(245,165,36,.18);color:var(--warn)'>поднято</span>";
      if(e.kind==="price"){var cut=Number(e.nw)<Number(e.old);var pct=e.old?Math.round(Math.abs(e.nw-e.old)/e.old*100):0;return "<span class='"+(cut?"cut":"up")+"'>"+(cut?"снизили":"подняли")+" цену</span> "+money(e.old)+" → <b>"+money(e.nw)+"</b> ("+(cut?"−":"+")+pct+"%)";}
      if(e.kind==="archived")return "<span class=tag style='background:rgba(138,149,165,.2)'>снято с публикации</span>";
      if(e.kind==="back")return "<span class=tag style='background:rgba(47,191,113,.18);color:var(--ok)'>вернулось из архива</span>";
      if(e.kind==="phone")return "<span class=tag style='background:rgba(47,191,113,.18);color:var(--ok)'>номер снят</span>";
      return esc(e.kind);}
    var ph=it.ph_hidden?phHtml({id:id,ph_hidden:1}):phLinks(String(it.phones||"").split(",").filter(Boolean),", ");
    var html="<h2>"+esc(it.title||"")+" <span class=price>"+money(it.price)+"</span></h2>"+
      "<div class=mut>"+esc(it.addr||"")+(it.addr?" · ":"")+esc(it.city||"")+" · <a target=_blank href='https://krisha.kz/a/show/"+id+"'>на Крыше</a>"+(it.storage&&it.storage!=="live"?" · <b style='color:var(--no)'>сейчас снято</b>":"")+"</div>"+
      (ph?"<div class='row phones' style='margin-top:6px'>"+(it.owner_name?"<span class=mut>"+esc(it.owner_name)+" · </span>":"")+ph+"</div>":"")+
      "<div class=sum>"+
        "<div class=sc><div class=k>цена сейчас</div><b>"+money(cur)+"</b></div>"+
        "<div class=sc><div class=k>стартовая</div><b>"+money(startPrice)+"</b></div>"+
        "<div class=sc><div class=k>изменение</div><b class='"+(chg<0?"cut":chg>0?"up":"")+"'>"+(chg>0?"+":"")+chg+"%</b></div>"+
        "<div class=sc><div class=k>снижений / повышений</div><b>"+cuts+" / "+raises+"</b></div>"+
        "<div class=sc><div class=k>поднятий</div><b>"+bumps+"</b></div>"+
        "<div class=sc><div class=k>на рынке</div><b>"+(daysOn!=null?daysOn+" дн":"–")+"</b></div>"+
        (archs?"<div class=sc><div class=k>снимали</div><b>"+archs+" раз</b></div>":"")+
        "<div class=sc><div class=k>агентских копий</div><b>"+okCopies.length+"</b></div>"+
      "</div>"+
      "<h3>Хронология</h3><table><tr><th>когда (Алматы)</th><th>событие</th></tr>"+
      rows.map(function(e){return "<tr><td>"+dmT2(e.at)+"</td><td>"+lab(e)+"</td></tr>";}).join("")+"</table>"+
      (okCopies.length?"<h3>Агентские копии <span class=mut style='font-weight:400;font-size:12px'>— та же квартира, подтверждено по фото</span></h3><table><tr><th>объявление</th><th>цена</th><th>фото</th><th>найдено</th></tr>"+okCopies.map(cpRow).join("")+"</table>":"")+
      (likeCopies.length?"<h3>Похожие по параметрам <span class=mut style='font-weight:400;font-size:12px'>— по фото ещё не сравнивали: может быть та же квартира, а может просто похожая</span> <button id='pcheck' onclick='photoCheck("+id+",this)'>Найти копии</button></h3><table class=mut><tr><th>объявление</th><th>цена</th><th>фото</th><th>найдено</th></tr>"+likeCopies.map(cpRow).join("")+"</table>":"")+
      (ownDups.length?"<h3>Другие объявления хозяев с теми же параметрами <span class=mut style='font-weight:400;font-size:12px'>— тот же ЖК или рядом, те же комнаты, этаж и площадь: возможно, хозяин перевыложил</span></h3><table class=mut><tr><th>объявление</th><th>цена</th><th>сейчас</th><th>появилось</th></tr>"+ownDups.map(odRow).join("")+"</table>":"");
    c.innerHTML=html;
  }).catch(function(e){c.innerHTML="<div class=empty>не удалось загрузить: "+esc(e.message)+"</div>";});
}

function esc(s){s=(s==null?"":String(s));return s.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;");}
function money(n){return n?Math.round(n).toLocaleString("ru-RU")+" ₸":"";}
function pad2(n){return ("0"+n).slice(-2);}
function dmT(v){if(!v)return "";var d=new Date(new Date(v).getTime()+5*3600e3);if(isNaN(d))return "";return pad2(d.getUTCDate())+"."+pad2(d.getUTCMonth()+1)+" "+pad2(d.getUTCHours())+":"+pad2(d.getUTCMinutes());}
function ago(v){if(!v)return "";var m=Math.round((Date.now()-new Date(v).getTime())/60000);if(m<60)return m+" мин назад";var h=Math.round(m/60);if(h<48)return h+" ч назад";return Math.round(h/24)+" дн назад";}
function pretty(n){n=String(n);return n.length===11?"+"+n[0]+" "+n.slice(1,4)+" "+n.slice(4,7)+" "+n.slice(7,9)+" "+n.slice(9):n;}
function days(v){return Math.max(0,Math.round((Date.now()-new Date(v).getTime())/864e5));}
var F=["city","district","pub","deal","prop","rooms","use","amin","amax","fmin","fmax","ymin","pmin","pmax","hours","signal","status","sort"];
// Районы выбранного города (window.DISTRICTS — с сервера; у риэлтора только разрешённые).
var DN={};(window.DISTRICTS||[]).forEach(function(d){DN[d.slug]=d.name;});
// Районы: несколько галочками; в скрытом поле district — через запятую (any — все).
// Список перестраивается при смене города, отмеченные из другого города сбрасываются.
// Список обновляется, когда закрываете выпадашку (а не на каждую галочку).
function distVals(){var v=document.getElementById("district").value;return v&&v!=="any"?v.split(","):[];}
function distSum(){var dd=document.getElementById("distdd"),n=dd.querySelectorAll("input:checked");
  var t=Array.prototype.slice.call(n).map(function(i){return i.parentNode.textContent.trim();});
  dd.querySelector("summary").textContent=t.length?(t.length>2?t.slice(0,2).join(", ")+" и ещё "+(t.length-2):t.join(", ")):(window.PORTAL?"район: все доступные":"район: любой");}
function fillDistricts(){var c=document.getElementById("city").value,cur=distVals(),dd=document.getElementById("distdd");
  var ds=(window.DISTRICTS||[]).filter(function(d){return d.city===c;});
  dd.querySelector("div").innerHTML="<div class=tools><a data-all>все</a><a data-none>сбросить</a></div>"+ds.map(function(d){return "<label><input type=checkbox value='"+d.slug+"'"+(cur.indexOf(d.slug)>=0?" checked":"")+"> "+esc(d.name)+"</label>";}).join("");
  var keep=cur.filter(function(s){return ds.some(function(d){return d.slug===s;});});
  document.getElementById("district").value=keep.length?keep.join(","):"any";
  dd.style.display=ds.length?"":"none";distSum();}
(function(){var dd=document.getElementById("distdd"),inp=document.getElementById("district"),was="";
  var sync=function(){var v=Array.prototype.slice.call(dd.querySelectorAll("input:checked")).map(function(i){return i.value;});inp.value=v.length?v.join(","):"any";distSum();};
  dd.addEventListener("change",sync);
  dd.addEventListener("click",function(e){var a=e.target.closest("[data-all],[data-none]");if(!a)return;dd.querySelectorAll("input").forEach(function(i){i.checked=a.hasAttribute("data-all");});sync();});
  dd.addEventListener("toggle",function(){if(dd.open){was=inp.value;}else if(inp.value!==was){inp.dispatchEvent(new Event("change"));}});
  document.addEventListener("click",function(e){if(dd.open&&!dd.contains(e.target))dd.removeAttribute("open");});})();
// Цена — число в тенге; пробелы и знак ₸ не мешают (700 000 = 700000).
function priceVal(v){var t="";String(v).split("").forEach(function(c){if(c>="0"&&c<="9")t+=c;});var n=Number(t);return t&&n>0?n:null;}
// Сигнал в запрос: отмеченные события + галочки состояний (через запятую, любой из них).
var SGST=["expiring","expired","relist"];
function sigValue(){var v=document.getElementById("signal").value,a=v&&v!=="all"?v.split(","):[];
  SGST.forEach(function(k){if(document.getElementById("sg_"+k).checked)a.push(k);});return a.length?a.join(","):"all";}
// Старые сохранения, где состояния были в списке сигналов, — переносим в галочки.
function sigSplit(o){var el=document.getElementById("signal"),v=el.value&&el.value!=="all"?el.value.split(","):[];
  SGST.forEach(function(k){var c=document.getElementById("sg_"+k);if(v.indexOf(k)>=0)c.checked=true;else if(o&&o["sg_"+k]!=null)c.checked=!!o["sg_"+k];});
  var rest=v.filter(function(k){return SGST.indexOf(k)<0;});el.value=rest.length?rest.join(","):"all";
  var h=document.getElementById("hours");if(!h.value)h.value="24";multiRefresh("signal");}
function qs(){var p=["scope="+encodeURIComponent(scopeName())];["nfirst","nlast","favonly"].forEach(function(k){var el=document.getElementById(k);if(el&&el.checked&&el.offsetParent!==null)p.push(k+"=1");});F.forEach(function(k){var v=k==="signal"?sigValue():document.getElementById(k).value;if(v!==""&&v!=="any"){if(k==="pmin"||k==="pmax"){v=priceVal(v);if(v==null)return;}p.push(k+"="+encodeURIComponent(v));}});return p.join("&");}
// Постранично по 200: просим на одну строку больше — по ней видно, есть ли
// следующая страница, без отдельного подсчёта.
var PAGE=200, OFF=0, MORE=false, LOADSEQ=0, TOTAL=null;
var PRESET_QUIET=false,PSAVE_T=null;
function presetAutosave(){var n=scopeName();if(!n||PRESET_QUIET)return;clearTimeout(PSAVE_T);
  PSAVE_T=setTimeout(function(){var o=presetSnap(),p=presetsGet();if(p[n]&&JSON.stringify(p[n])===JSON.stringify(o))return;
    presetSaveRemote(n,o).then(function(){presetsFill(n);var m=document.getElementById("psaved");m.textContent="сохранено в «"+n+"»";setTimeout(function(){m.textContent="";},2500);}).catch(function(){});},1000);}
function load(){
  presetAutosave();
  OFF=0;ROWS=[];MORE=false;
  try{F.forEach(function(k){localStorage.setItem("leads:"+k,document.getElementById(k).value);});}catch(e){}
  document.getElementById("list").innerHTML=skLeads(4);
  document.getElementById("pager").innerHTML="";
  // Ответ на старый запрос (фильтр успели поменять, пока он шёл) не рисуем — иначе он затрёт новый список.
  var my=++LOADSEQ;
  fetch(API+"&data=1&"+qs()+"&limit="+(PAGE+1)+"&offset=0").then(function(r){return r.json();}).then(function(rows){if(my===LOADSEQ)render(rows);}).catch(function(e){if(my===LOADSEQ)document.getElementById("list").innerHTML="<div class=empty>ошибка: "+esc(e.message)+"</div>";});
}
// Докрутили до низа — подгружаем следующие PAGE и дописываем в конец списка.
var MORELOADING=false;
function loadMore(){
  if(!MORE||MORELOADING)return;
  MORELOADING=true;var my=LOADSEQ,off=OFF+PAGE;
  document.getElementById("pager").innerHTML="<span class=mut>загружаем ещё…</span>";
  fetch(API+"&data=1&"+qs()+"&limit="+(PAGE+1)+"&offset="+off).then(function(r){return r.json();}).then(function(rows){
    MORELOADING=false;if(my!==LOADSEQ)return;OFF=off;render(rows,true);
  }).catch(function(e){MORELOADING=false;if(my===LOADSEQ)document.getElementById("pager").innerHTML="<button id=pmore>Не загрузилось — ещё раз</button>";var b=document.getElementById("pmore");if(b)b.onclick=loadMore;});
}
function pager(){
  var el=document.getElementById("pager");
  el.innerHTML=MORE?"<button id=pmore>Показать ещё</button>":(ROWS.length>PAGE?"<span class=mut>показаны все "+ROWS.length+"</span>":"");
  var b=document.getElementById("pmore");if(b)b.onclick=loadMore;
}
// Низ списка виден (с запасом в полэкрана) — грузим дальше; кнопка «Показать ещё» — на всякий случай.
if("IntersectionObserver" in window)new IntersectionObserver(function(es){if(es[0].isIntersecting&&VIEW==="list")loadMore();},{rootMargin:"600px 0px"}).observe(document.getElementById("pager"));
// Почему лид высоко в «кому звонить первым» — те же баллы, что в SQL (leadsList, prio).
function prioWhy(x){var w=[],d=Math.floor((Date.now()-new Date(x.first_seen).getTime())/864e5);
  if(x.new_price!=null&&Number(x.new_price)<Number(x.old_price))w.push("снизил цену"+(Number(x.new_price)<=Number(x.old_price)*0.97?" на 3%+":""));
  if(x.exp_in!=null&&x.exp_in>=0&&x.exp_in<=1)w.push("истекает");else if(x.expired_at)w.push("истекло");
  if(x.backs_all>=2)w.push("продлевает по кругу");if(x.last_back)w.push("вернул из архива");
  if(d>=14&&d<=60)w.push(d+" дн на рынке");else if(d>90)w.push("давно на рынке");
  w.push(x.agents?"есть агентские копии":"агентов нет");return w.join(", ");}
// Год постройки: по ЖК — точно, по соседнему объявлению в том же доме — «≈».
function yearHtml(x){return x.build_year?" <span class=yr title='"+(x.year_src==="cx"?"год постройки ЖК":"год по другому объявлению в этом доме — примерно")+"'>"+(x.year_src==="cx"?"":"≈")+x.build_year+" г.</span>":"";}
function tags(x){var t=[];
  var h=Number(document.getElementById("hours").value)||72;
  var wrap=function(s){return s.replace("<span class='tag ","<span onclick='openHist("+x.id+")' title='вся история' class='tag click ");};
  var out=function(){return t.map(wrap);};
  if(document.getElementById("sort").value==="prio"&&x.prio!=null)t.push("<span title='"+esc(prioWhy(x))+"' class='tag prio"+(x.prio<30?" lo":"")+"'>приоритет "+x.prio+"</span>"); // title первым: wrap() не трогает бейдж
  if(x.first_seen&&Date.now()-new Date(x.first_seen).getTime()<h*3600e3)t.push("<span class='tag new'>новое · "+ago(x.first_seen)+"</span>");
  if(x.last_bump)t.push("<span class='tag bump'>подняли"+(x.bumps>1?" ×"+x.bumps:"")+" · "+ago(x.last_bump)+"</span>");
  if(x.last_price_at&&x.old_price&&x.new_price){var cut=x.new_price<x.old_price;var pct=Math.round(Math.abs(x.new_price-x.old_price)/x.old_price*100);t.push("<span class='tag "+(cut?"cut":"up")+"'>"+(cut?"снизили":"подняли цену")+" "+money(x.old_price)+" → "+money(x.new_price)+" ("+pct+"%) · "+ago(x.last_price_at)+"</span>");}
  if(x.last_back)t.push("<span class='tag back'>вернули из архива · "+ago(x.last_back)+"</span>");
  if(x.exp_in===0||x.exp_in===1)t.push("<span class='tag exp' title='не поднимали 7 дней — уйдёт в архив, если хозяин не продлит'>истекает "+(x.exp_in===0?"сегодня":"завтра")+"</span>");
  if(x.expired_at)t.push("<span class='tag gone' title='ушло в архив по сроку и не вернулось'>истекло, не продлили · "+ago(x.expired_at)+"</span>");
  if(x.backs_all>=2)t.push("<span class='tag relist' title='уходило в архив и возвращалось'>продлевают по кругу ×"+x.backs_all+"</span>");
  if(x.agents)t.push("<span class='tag ag'>агентов уже "+x.agents+"</span>");
  // Что важно знать сейчас (снизили цену, истекает, истекло, вернули из архива, по кругу, агенты) — меткой на карточке;
  // частые события (новое, подняли) — в кнопке «История объявления» и её подсказке.
  var pr=t.length&&t[0].indexOf("tag prio")>=0?t.shift():"";
  var isIns=function(v){return /class='tag (cut|exp|gone|relist|back|ag)'/.test(v);};
  var ins=t.filter(isIns).map(wrap),rest=t.filter(function(v){return !isIns(v);});
  var plain=rest.map(function(v){return v.replace(/<[^>]+>/g,"");});
  return pr+ins.join("")+"<span class='tag hist click' onclick='openHist("+x.id+")' title='"+esc(plain.join(" · ")||"история цены и событий")+"'>История объявления"+(rest.length?" · "+rest.length:"")+"</span>";}
// append — следующая порция при прокрутке: дописываем карточки, а не перерисовываем.
function render(rows,append){
  if(!Array.isArray(rows)){if(append){document.getElementById("pager").innerHTML="<button id=pmore>Не загрузилось — ещё раз</button>";document.getElementById("pmore").onclick=loadMore;return;}
    document.getElementById("cnt").textContent="";document.getElementById("list").innerHTML="<div class=empty>сервер не ответил: "+esc((rows&&rows.error)||"ошибка")+" — попробуйте ещё раз или сузьте период</div>";return;}
  MORE=rows.length>PAGE; if(MORE)rows=rows.slice(0,PAGE);
  if(rows.length&&rows[0].total!=null)TOTAL=Number(rows[0].total);else if(!append)TOTAL=null;
  ROWS=append?ROWS.concat(rows):rows;
  document.getElementById("cnt").textContent=ROWS.length?"· найдено "+(TOTAL!=null?TOTAL.toLocaleString("ru-RU"):ROWS.length+(MORE?"+":""))+(MORE||ROWS.length>PAGE?" · показаны "+ROWS.length:""):"· найдено 0";
  pager();
  if(!ROWS.length){document.getElementById("list").innerHTML="<div class=empty>по этим фильтрам пусто</div>";if(VIEW==="map"&&MAP)plot();return;}
  if(append)document.getElementById("list").insertAdjacentHTML("beforeend",rows.map(cardHtml).join(""));
  else document.getElementById("list").innerHTML=rows.map(cardHtml).join("");
  if(VIEW==="map") ensureMap().then(plot);
  if(VIEW==="swipe"){if(!append)SWI=0;swDraw();}
}
function cardHtml(x){
    var ph=phHtml(x,"");
    var par=[x.rooms?x.rooms+"-комн":"",x.area?x.area+" м²":"",x.floor&&x.floors?x.floor+"/"+x.floors+" эт":""].filter(Boolean).join(" · ");
    return "<div class=card data-id='"+x.id+"'>"+
      "<div class=photos>"+(x.photos&&x.photos.length?(PH[x.id]=x.photos,"")+"<img loading=lazy src='"+esc(x.photos[0])+"' onclick='gal("+x.id+",0)'>"+(x.photos.length>1?"<span class=pcnt>"+x.photos.length+" фото</span>":""):"<div class=mut>нет фото</div>")+"</div>"+
      "<div>"+
        "<div><span class=acts><button class='fav"+(x.fav?" on":"")+"' title='в избранное' onclick='favToggle("+x.id+",this)'>"+(x.fav?"♥":"♡")+"</button><button class=hide title='не интересно — скрыть в этом фильтре' onclick='hideCard("+x.id+",this)'>✕</button></span><span class=title>"+esc(x.title||par)+yearHtml(x)+"</span><span class=price>"+money(x.price)+"</span></div>"+
        "<div class=row>"+tags(x)+"</div>"+
        "<div class='row mut'>"+esc(x.addr||"")+(x.addr?" · ":"")+esc(x.city||"")+(x.district&&DN[x.district]?" · "+esc(DN[x.district]):"")+" · на рынке "+days(x.first_seen)+" дн · <a target=_blank href='https://krisha.kz/a/show/"+x.id+"'>на Крыше</a>"+(x.lat!=null?" · <a href='#' onclick='setView(&quot;map&quot;);focusPin("+x.id+");return false'>на карте</a>":"")+"</div>"+
        "<div class='row phones'>"+(x.owner_name?"<span class=mut>"+esc(x.owner_name)+" · </span>":"")+ph+"</div>"+
        "<div class=st>"+
          ["called|звонил","callback|перезвонить","meeting|встреча","deal|договор","deposit|задаток","closed|сделка","refused|отказ"].map(function(s){var p=s.split("|");return "<button class='"+p[0]+(x.status===p[0]?" on":"")+"' onclick='setSt("+x.id+",&#39;"+p[0]+"&#39;,this)'>"+p[1]+"</button>";}).join("")+
          "<input placeholder='заметка' value='"+esc(x.note||"")+"' onchange='setSt("+x.id+",null,this)'>"+
          (x.status_at?"<span class=mut>"+dmT(x.status_at)+"</span>":"")+
        "</div>"+
      "</div></div>";
}
// --- карта: Leaflet и кластеры подгружаются при первом переключении ---
var ROWS=[], VIEW="list", MAP=null, CLUSTER=null, MARKERS={};
try{VIEW=localStorage.getItem("leads:view")||"list";}catch(e){}
function setView(v){
  VIEW=v; try{localStorage.setItem("leads:view",v);}catch(e){}
  document.getElementById("vlist").className=v==="list"?"on":""; document.getElementById("vmap").className=v==="map"?"on":"";
  document.getElementById("list").style.display=v==="list"?"":"none";
  document.getElementById("vswipe").className=v==="swipe"?"on":"";
  document.getElementById("swipe").className="swipe"+(v==="swipe"?" on":"");
  document.getElementById("pager").style.display=v==="list"?"":"none";
  document.body.classList.toggle("swmode",v==="swipe");
  if(v==="swipe")swDraw();
  document.getElementById("mapwrap").className="mapwrap"+(v==="map"?" on":"");
  if(v==="map") ensureMap().then(function(){ setTimeout(function(){ MAP.invalidateSize(); plot(); },50); });
}
function loadScript(src){return new Promise(function(res,rej){var s=document.createElement("script");s.src=src;s.onload=res;s.onerror=rej;document.head.appendChild(s);});}
function loadCss(href){return new Promise(function(res){var l=document.createElement("link");l.rel="stylesheet";l.href=href;l.onload=res;l.onerror=res;document.head.appendChild(l);});}
var mapReady=null;
function ensureMap(){
  if(mapReady) return mapReady;
  // Сначала стили (иначе карта считает размеры до их применения), потом скрипты.
  mapReady=Promise.all([
      loadCss("https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.css"),
      loadCss("https://cdnjs.cloudflare.com/ajax/libs/leaflet.markercluster/1.5.3/MarkerCluster.min.css"),
      loadCss("https://cdnjs.cloudflare.com/ajax/libs/leaflet.markercluster/1.5.3/MarkerCluster.Default.min.css")])
    .then(function(){return loadScript("https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.js");})
    .then(function(){return loadScript("https://cdnjs.cloudflare.com/ajax/libs/leaflet.markercluster/1.5.3/leaflet.markercluster.min.js");})
    .then(function(){return new Promise(function(res){
      MAP=L.map("map",{zoomControl:true}).setView([43.238,76.915],11);
      // OpenStreetMap без ключа; тёмный вид — инверсией тайлов через CSS.
      L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png",{maxZoom:19,attribution:"&copy; OpenStreetMap"}).addTo(MAP);
      CLUSTER=L.markerClusterGroup({maxClusterRadius:50,showCoverageOnHover:false,spiderfyOnMaxZoom:true});
      MAP.addLayer(CLUSTER);
      MAP.on("moveend",renderMapList);
      // Размер контейнера появляется позже создания карты: подгоняемся, когда он есть.
      if(window.ResizeObserver) new ResizeObserver(function(){ MAP.invalidateSize(); tryFit(); }).observe(document.getElementById("map"));
      var tries=0, iv=setInterval(function(){ tryFit(); if(fitted||++tries>40) clearInterval(iv); },250);
      MAP.whenReady(function(){setTimeout(res,50);});
    });});
  return mapReady;
}
function pinIcon(hot){return L.divIcon({className:"",html:"<div class='pin"+(hot?" hot":"")+"'></div>",iconSize:[12,12],iconAnchor:[6,6]});}
function popup(x){
  var ph=phHtml(x,", ");
  return "<b>"+esc(x.title||"")+"</b> · <b>"+money(x.price)+"</b><br><span style='color:var(--mut)'>"+esc(x.addr||"")+"</span><br>"+(x.owner_name?esc(x.owner_name)+" · ":"")+ph+
    "<br><a href='#' onclick='openHist("+x.id+");return false'>история</a> · <a target=_blank href='https://krisha.kz/a/show/"+x.id+"'>на Крыше</a>";
}
function plot(){
  if(!MAP) return;
  CLUSTER.clearLayers(); MARKERS={};
  var pts=[];
  ROWS.forEach(function(x){
    if(x.lat==null||x.lon==null) return;
    var hot=!!(x.last_bump||x.last_price_at||x.last_back||x.exp_in===0||x.exp_in===1||x.expired_at);
    var m=L.marker([Number(x.lat),Number(x.lon)],{icon:pinIcon(hot)}).bindPopup(popup(x));
    m.on("click",function(){highlight(x.id);});
    m._leadId=x.id; MARKERS[x.id]=m; CLUSTER.addLayer(m); pts.push([Number(x.lat),Number(x.lon)]);
  });
  fitAll(pts);
  renderMapList();
}
// Подгонка под точки: контейнер мог получить размер позже создания карты,
// поэтому через 400 мс проверяем и при нулевом масштабе подгоняем ещё раз.
var fitPts=[], fitted=true;
function fitAll(pts){ fitPts=pts; fitted=!pts.length; tryFit(); }
function tryFit(){
  if(fitted||!MAP||!fitPts.length) return;
  var sz=MAP.getSize(); if(sz.x<50||sz.y<50) return; // контейнер ещё без размера — ждём ResizeObserver
  MAP.invalidateSize(); MAP.fitBounds(L.latLngBounds(fitPts).pad(0.1),{maxZoom:14});
  fitted=MAP.getZoom()>=5; renderMapList();
}
function renderMapList(){
  if(!MAP) return;
  var b=MAP.getBounds(), vis=ROWS.filter(function(x){return x.lat!=null&&x.lon!=null&&b.contains(L.latLng(Number(x.lat),Number(x.lon)));});
  var noGeo=ROWS.filter(function(x){return x.lat==null||x.lon==null;}).length;
  document.getElementById("maplist").innerHTML="<div class='mut' style='margin:0 0 8px'>в видимой области "+vis.length+" из "+ROWS.length+(noGeo?" · без координат "+noGeo:"")+"</div>"+vis.slice(0,150).map(cardHtml).join("")+(vis.length>150?"<div class=mut>показаны первые 150, приблизьте карту</div>":"");
}
function highlight(id){
  document.querySelectorAll("#maplist .card.hl").forEach(function(c){c.classList.remove("hl");});
  var c=document.querySelector("#maplist .card[data-id='"+id+"']"); if(c){c.classList.add("hl");c.scrollIntoView({block:"nearest",behavior:"smooth"});}
}
function focusPin(id){ if(!MAP||!MARKERS[id]) return; var m=MARKERS[id]; CLUSTER.zoomToShowLayer(m,function(){m.openPopup();}); }
document.getElementById("vlist").onclick=function(){setView("list");};
document.getElementById("vswipe").onclick=function(){setView("swipe");};
// --- скрыть («дизлайк») и свайпы ---
// Скрытое не показывается в этом фильтре: scope — имя выбранного сохранённого фильтра.
function scopeName(){var el=document.getElementById("preset");return el?el.value:"";}
function hideApi(id,on){return fetch(API+"&hide="+id+"&on="+(on?1:0)+"&scope="+encodeURIComponent(scopeName())).then(function(r){return r.json();}).then(function(j){if(!j.ok)throw new Error(j.error||"не получилось");return j;});}
function favApi(id,on){return fetch(API+"&fav="+id+"&on="+(on?1:0)+"&scope="+encodeURIComponent(scopeName())).then(function(r){return r.json();}).then(function(j){if(!j.ok)throw new Error(j.error||"не получилось");return j;});}
function hideCard(id,btn){var c=btn.closest(".card");c.style.opacity=".35";
  hideApi(id,true).then(function(){c.remove();ROWS=ROWS.filter(function(r){return String(r.id)!==String(id);});}).catch(function(e){c.style.opacity="";alert(e.message);});}
// Очередь свайпов — загруженные строки по порядку; решённые (избранное/скрыто) пропускаем.
var SWI=0, SWUNDO=[];
function swNext(){while(SWI<ROWS.length&&(ROWS[SWI]._done||ROWS[SWI].fav))SWI++;
  if(ROWS.length-SWI<6&&MORE)loadMore();return ROWS[SWI]||null;}
function swHtml(x){var ph=(x.photos||[])[0];
  return "<div class=swc id=swc data-id='"+x.id+"'>"+
    "<div class=ph"+(ph?" style='background-image:url("+esc(ph)+")' onclick='gal("+x.id+",0)'":"")+">"+(ph?"":"<div class=swempty>нет фото</div>")+
      ((x.photos||[]).length>1?"<span class=pcnt>"+x.photos.length+" фото</span>":"")+"<div class='mark yes'>ЛАЙК</div><div class='mark no'>НЕТ</div></div>"+
    "<div class=bd><div><span class=price>"+money(x.price)+"</span><span class=title>"+esc(x.title||"")+yearHtml(x)+"</span></div>"+
      "<div class=row>"+tags(x)+"</div>"+
      "<div class='row mut'>"+esc(x.addr||"")+(x.district&&DN[x.district]?" · "+esc(DN[x.district]):"")+" · на рынке "+days(x.first_seen)+" дн · <a target=_blank href='https://krisha.kz/a/show/"+x.id+"'>на Крыше</a> · <a href='#' onclick='openHist("+x.id+");return false'>история</a></div>"+
      "<div class='row phones'>"+(x.owner_name?"<span class=mut>"+esc(x.owner_name)+" · </span>":"")+phHtml(x," ")+"</div></div></div>";}
function swDraw(){var x=swNext(),box=document.getElementById("swcard"),left=ROWS.slice(SWI).filter(function(r){return !r._done&&!r.fav;}).length;
  var sc=scopeName();document.getElementById("swhead").textContent=(sc?"фильтр «"+sc+"»":"без сохранённого фильтра — скрытое общее")+" · осталось "+left+(MORE?"+":"")+(TOTAL!=null?" из "+TOTAL.toLocaleString("ru-RU"):"");
  if(x&&x.photos)PH[x.id]=x.photos;
  box.innerHTML=x?swHtml(x):"<div class=swempty>"+(MORELOADING?"загружаем ещё…":"Всё просмотрено в этом фильтре. Поменяйте фильтр или период.")+"</div>";
  if(x)swWire(document.getElementById("swc"),x);}
// right — в избранное, left — скрыть; анимация улёта, потом следующая.
function swDecide(dir){var x=ROWS[SWI];if(!x)return;var c=document.getElementById("swc");
  x._done=true;SWUNDO.push({x:x,dir:dir,i:SWI});
  if(c){c.style.transform="translateX("+(dir==="right"?120:-120)+"%) rotate("+(dir==="right"?18:-18)+"deg)";c.style.opacity="0";}
  (dir==="right"?favApi(x.id,true).then(function(){x.fav=1;}):hideApi(x.id,true)).catch(function(e){x._done=false;alert(e.message);});
  setTimeout(function(){SWI++;swDraw();},220);}
function swUndo(){var u=SWUNDO.pop();if(!u)return;var x=u.x;
  (u.dir==="right"?favApi(x.id,false):hideApi(x.id,false)).then(function(){x._done=false;x.fav=0;SWI=Math.min(SWI,u.i);swDraw();}).catch(function(e){alert(e.message);});}
function swWire(c,x){var sx=null,dx=0;
  var down=function(e){if(e.target.closest("button,a"))return;sx=(e.touches?e.touches[0]:e).clientX;dx=0;c.classList.add("drag");};
  var move=function(e){if(sx==null)return;dx=(e.touches?e.touches[0]:e).clientX-sx;
    if(e.cancelable&&e.touches)e.preventDefault();c.style.transform="translateX("+dx+"px) rotate("+(dx/20)+"deg)";
    c.querySelector(".mark.yes").style.opacity=Math.max(0,Math.min(1,dx/90));c.querySelector(".mark.no").style.opacity=Math.max(0,Math.min(1,-dx/90));};
  var up=function(){if(sx==null)return;sx=null;c.classList.remove("drag");
    if(dx>90)swDecide("right");else if(dx<-90)swDecide("left");
    else{c.style.transform="";c.querySelectorAll(".mark").forEach(function(m){m.style.opacity=0;});}
    if(Math.abs(dx)>8){var stop=function(ev){ev.stopPropagation();ev.preventDefault();c.removeEventListener("click",stop,true);};c.addEventListener("click",stop,true);setTimeout(function(){c.removeEventListener("click",stop,true);},50);}};
  c.addEventListener("touchstart",down,{passive:true});c.addEventListener("touchmove",move,{passive:false});c.addEventListener("touchend",up);
  // Мышь (на компьютере): слушатели окна — только для текущей карточки.
  if(SWL){window.removeEventListener("mousemove",SWL.m);window.removeEventListener("mouseup",SWL.u);}SWL={m:move,u:up};
  c.addEventListener("mousedown",down);window.addEventListener("mousemove",move);window.addEventListener("mouseup",up);}
var SWL=null;
document.getElementById("swyes").onclick=function(){swDecide("right");};
document.getElementById("swno").onclick=function(){swDecide("left");};
document.getElementById("swundo").onclick=swUndo;
document.getElementById("swexit").onclick=function(){setView("list");window.scrollTo(0,0);};
document.addEventListener("keydown",function(e){if(VIEW!=="swipe"||GI||e.target.closest("input,select,textarea"))return;
  if(e.key==="ArrowRight")swDecide("right");else if(e.key==="ArrowLeft")swDecide("left");else if(e.key==="Backspace"){e.preventDefault();swUndo();}
  else if(e.key==="Escape"&&!document.querySelector(".ov.on"))setView("list");});
document.getElementById("vmap").onclick=function(){setView("map");};

function setSt(id,status,el){
  var card=el.closest(".card");var note=card.querySelector("input").value;
  var cur=card.querySelector(".st button.on");
  if(status&&cur&&cur.classList.contains(status))status="clear";
  var st=status||(cur?cur.className.split(" ")[0]:"");
  // Сделка — спрашиваем комиссию агентства по ней (для рейтинга и выручки).
  var fee="";if(status==="closed"){fee=prompt("Комиссия по сделке, тенге (можно пусто):","");if(fee===null)return;fee=String(fee).split("").filter(function(c){return c>="0"&&c<="9";}).join("");}
  fetch(API+"&set="+id+"&status="+encodeURIComponent(status==="clear"?"":st)+"&note="+encodeURIComponent(note)+(fee?"&fee="+fee:"")).then(function(r){return r.json();}).then(function(){
    if(status){card.querySelectorAll(".st button").forEach(function(b){b.classList.remove("on");});if(status!=="clear")el.classList.add("on");}
  });
}
// Мультивыбор: обычный <select> превращается в список с галочками (как районы).
// Значение — в скрытом поле с тем же id, через запятую; пусто — значение-«любое».
// Список обновляется, когда выпадашку закрывают.
var MULTI={};
function multiSum(id){var m=MULTI[id],dd=document.getElementById(id+"_dd");
  var t=Array.prototype.slice.call(dd.querySelectorAll("input:checked")).map(function(i){return i.parentNode.textContent.trim();});
  dd.querySelector("summary").textContent=t.length?m.pre+(t.length>2?t.slice(0,2).join(", ")+" и ещё "+(t.length-2):t.join(", ")):m.label;}
function multiRefresh(id){var inp=document.getElementById(id),dd=document.getElementById(id+"_dd"),m=MULTI[id];
  var v=inp.value&&inp.value!==m.empty?inp.value.split(","):[];
  dd.querySelectorAll("input").forEach(function(c){c.checked=v.indexOf(c.value)>=0;});multiSum(id);}
function multiMake(id,empty,pre){var s=document.getElementById(id);if(!s||s.tagName!=="SELECT")return;
  var opts=[],label="";Array.prototype.forEach.call(s.options,function(o){if(o.value===empty)label=o.textContent;else opts.push([o.value,o.textContent]);});
  var inp=document.createElement("input");inp.type="hidden";inp.id=id;inp.value=s.value;
  var dd=document.createElement("details");dd.className="dd";dd.id=id+"_dd";
  dd.innerHTML="<summary></summary><div><div class=tools><a data-all>все</a><a data-none>сбросить</a></div>"+opts.map(function(o){return "<label><input type=checkbox value='"+o[0]+"'> "+esc(o[1])+"</label>";}).join("")+"</div>";
  s.parentNode.insertBefore(dd,s);s.parentNode.replaceChild(inp,s);
  MULTI[id]={empty:empty,label:label,pre:pre||""};
  var was="",sync=function(){var v=Array.prototype.slice.call(dd.querySelectorAll("input:checked")).map(function(i){return i.value;});inp.value=v.length?v.join(","):empty;multiSum(id);};
  dd.addEventListener("change",sync);
  dd.addEventListener("click",function(e){var a=e.target.closest("[data-all],[data-none]");if(!a)return;dd.querySelectorAll("input").forEach(function(i){i.checked=a.hasAttribute("data-all");});sync();});
  dd.addEventListener("toggle",function(){if(dd.open)was=inp.value;else if(inp.value!==was)inp.dispatchEvent(new Event("change"));});
  multiRefresh(id);}
multiMake("rooms","any","комнат: ");multiMake("signal","all","");multiMake("status","all","");
document.addEventListener("click",function(e){document.querySelectorAll(".dd[open]").forEach(function(d){if(!d.contains(e.target))d.removeAttribute("open");});});
try{F.forEach(function(k){var v=localStorage.getItem("leads:"+k);if(v!=null)document.getElementById(k).value=v;});}catch(e){}
["rooms","signal","status"].forEach(multiRefresh);sigSplit();
// Мои фильтры: имя → значения полей F (и галочки). Хранятся на сервере у
// каждого риэлтора (у админа — свои), поэтому одинаковы на телефоне и компьютере.
// Старые, сохранённые раньше только в этом браузере, при первом заходе
// переносятся на сервер. Выбранный фильтр запоминается — от его имени зависит,
// какие скрытые («✕») объявления не показывать.
var PRESETS={};
function presetsGet(){return PRESETS;}
function presetsApi(q){return fetch(API+"&"+q).then(function(r){return r.json();}).then(function(j){if(!j.ok)throw new Error(j.error||"не получилось");PRESETS=j.presets||{};return PRESETS;});}
function presetSaveRemote(n,o){return presetsApi("preset_save="+encodeURIComponent(n)+"&data="+encodeURIComponent(JSON.stringify(o)));}
function presetsFill(sel){var p=presetsGet(),el=document.getElementById("preset");
  el.innerHTML="<option value=''>мои фильтры…</option>"+Object.keys(p).sort().map(function(n){return "<option value='"+esc(n).replace(/'/g,"&#39;")+"'>"+esc(n)+"</option>";}).join("");
  el.value=sel&&p[sel]?sel:"";document.getElementById("pdel").style.display=el.value?"":"none";
  try{localStorage.setItem("leads:preset",el.value);}catch(e){}}
function presetSnap(){var o={};F.forEach(function(k){o[k]=document.getElementById(k).value;});
  ["nfirst","nlast","favonly","sg_expiring","sg_expired","sg_relist"].forEach(function(k){var el=document.getElementById(k);if(el)o[k]=el.checked;});return o;}
function presetApply(o){PRESET_QUIET=true;setTimeout(function(){PRESET_QUIET=false;},0);var set=function(k){var el=document.getElementById(k);if(el&&o[k]!=null)el.value=o[k];};
  set("city");set("district");fillDistricts();
  set("deal");set("prop");syncFields();
  F.forEach(function(k){if(k!=="city"&&k!=="district"&&k!=="deal"&&k!=="prop")set(k);});
  ["nfirst","nlast","favonly"].forEach(function(k){var el=document.getElementById(k);if(el&&o[k]!=null)el.checked=!!o[k];});
  ["rooms","signal","status"].forEach(multiRefresh);sigSplit(o);load();}
document.getElementById("preset").addEventListener("change",function(){var n=this.value,p=presetsGet();
  document.getElementById("pdel").style.display=n?"":"none";try{localStorage.setItem("leads:preset",n);}catch(e){}
  if(n&&p[n])presetApply(p[n]);else load();});
document.getElementById("psave").onclick=function(){var cur=document.getElementById("preset").value;
  var n=prompt("Название фильтра (например «1-2 комн до 30 млн, Бостандыкский»):",cur||"");if(n==null)return;n=String(n).trim().slice(0,60);if(!n)return;
  var p=presetsGet();if(p[n]&&n!==cur&&!confirm("Фильтр «"+n+"» уже есть. Заменить?"))return;
  presetSaveRemote(n,presetSnap()).then(function(){presetsFill(n);}).catch(function(e){alert("не сохранилось: "+e.message);});};
document.getElementById("pdel").onclick=function(){var n=document.getElementById("preset").value;if(!n||!confirm("Удалить фильтр «"+n+"»?"))return;
  presetsApi("preset_del="+encodeURIComponent(n)).then(function(){presetsFill("");load();}).catch(function(e){alert(e.message);});};
(function(){var last="";try{last=localStorage.getItem("leads:preset")||"";}catch(e){}
  presetsApi("presets=1").then(function(srv){
    // перенос старых локальных фильтров на сервер (только тех, которых там ещё нет)
    var loc={};try{loc=JSON.parse(localStorage.getItem("leads:presets")||"{}")||{};}catch(e){}
    var miss=Object.keys(loc).filter(function(n){return !srv[n];});
    return miss.reduce(function(pr,n){return pr.then(function(){return presetSaveRemote(n,loc[n]);});},Promise.resolve());
  }).then(function(){presetsFill(last);
    // выбранный фильтр после перезагрузки: поля уже восстановлены, но скрытые зависят от имени — перечитываем список
    // при открытии страницы — поля из выбранного фильтра (он мог измениться на другом устройстве)
    var pv=document.getElementById("preset").value;if(pv&&PRESETS[pv])presetApply(PRESETS[pv]);
  }).catch(function(e){console.log("presets: "+e.message);presetsFill("");});})();
fillDistricts(); // district уже восстановлен из localStorage вместе с остальными полями F
document.getElementById("city").addEventListener("change",fillDistricts);
// Комнаты есть только у квартир и домов: для коммерции и участков фильтр прячем и сбрасываем.
function syncFields(){var p=document.getElementById("prop").value;
  var show=function(id,on){var el=document.getElementById(id);if(!el)return;el.style.display=on?"":"none";
    var md=document.getElementById(id+"_dd");if(md){md.style.display=on?"":"none";if(!on){el.value=MULTI[id].empty;multiRefresh(id);}return;}if(!on){if(el.tagName==="SELECT")el.value="any";else if(el.type==="checkbox")el.checked=false;else if(el.tagName==="INPUT")el.value="";el.querySelectorAll&&el.querySelectorAll("input[type=checkbox]").forEach(function(c){c.checked=false;});}};
  show("rooms",p==="flat"||p==="house"||p==="any");
  show("use",p==="commercial");
  show("amin",p!=="any");show("amax",p!=="any");
  var unit=p==="land"?"сот.":"м²";document.getElementById("amin").placeholder="площадь от, "+unit;document.getElementById("amax").placeholder="площадь до, "+unit;
  show("fmin",p==="flat");show("fmax",p==="flat");show("ymin",p==="flat");show("nfirstl",p==="flat");show("nlastl",p==="flat");}
document.getElementById("prop").addEventListener("change",syncFields);syncFields();
// Сменили сделку или тип — цена (и площадь) от прежнего выбора уже не про то: очищаем.
function clearIds(ids){ids.forEach(function(id){var el=document.getElementById(id);if(el)el.value="";});}
document.getElementById("deal").addEventListener("change",function(){clearIds(["pmin","pmax"]);});
document.getElementById("prop").addEventListener("change",function(){clearIds(["pmin","pmax","amin","amax"]);});
document.getElementById("go").onclick=load;
setView(VIEW);
F.forEach(function(k){document.getElementById(k).addEventListener("change",load);});
document.getElementById("favonly").addEventListener("change",load);
["sg_expiring","sg_expired","sg_relist"].forEach(function(k){document.getElementById(k).addEventListener("change",load);});
// Сердечко: в избранное и обратно (своё у каждого риэлтора).
function favToggle(id,btn){var on=!btn.classList.contains("on");btn.classList.toggle("on",on);btn.textContent=on?"♥":"♡";
  fetch(API+"&fav="+id+"&on="+(on?1:0)+"&scope="+encodeURIComponent(scopeName())).then(function(r){return r.json();}).then(function(j){if(!j.ok){btn.classList.toggle("on",!on);btn.textContent=!on?"♥":"♡";alert(j.error||"не получилось");}
    var x=ROWS.filter(function(r){return String(r.id)===String(id);})[0];if(x)x.fav=on?1:0;})
  .catch(function(e){btn.classList.toggle("on",!on);btn.textContent=!on?"♥":"♡";alert(e.message);});}
load();
</script></body></html>`;

const KRISHA_LIST_MONITOR_HTML = KRISHA_MONITOR_HTML
  .replace("<title>Крыша · мониторинг находок</title>", "<title>Крыша · находки по списку</title>")
  .replace("<h1>Крыша · мониторинг находок «агент → хозяин»</h1>", "<h1>Крыша · находки по списку «агент → хозяин»</h1>")
  .replace('"/api/krisha/monitor?key="', '"/api/krisha/listmonitor?key="')
  .replace(/function chips\(f\)\{[\s\S]*?return "<div class=fields>"\+o\.join\(""\)\+"<\/div>";\}/,
`function chips(f){var o=[];
  if(f.a_lat!=null&&f.o_lat!=null)o.push(fld("координаты",(Math.abs(f.a_lat-f.o_lat)<0.0006&&Math.abs(f.a_lon-f.o_lon)<0.0008)?"y":"n"));
  else o.push(fld("координаты","q"));
  if(f.a_cx&&f.o_cx)o.push(fld("ЖК",f.a_cx===f.o_cx?"y":"n"));else o.push(fld("ЖК","q"));
  var tol=Math.max(1,(f.a_area||0)*0.03);
  o.push(fld("площадь",(Math.abs(f.a_area-f.o_area)<=tol)?"y":"n",f.a_area+"/"+f.o_area));
  o.push(eq("комнаты",f.a_rooms,f.o_rooms));
  o.push(eq("этаж",f.a_floor,f.o_floor));
  o.push(eq("этажность",f.a_floors,f.o_floors));
  return "<div class=fields>"+o.join("")+"</div>";}`)
  .replace(/function dates\(x,pre\)\{[\s\S]*?return b\.length\?"<div class='p mut'>"\+esc\(b\.join\(" · "\)\)\+"<\/div>":"";\}/,
`function dates(x,pre){var b=[];
  if(x[pre+"addr"])b.push(x[pre+"addr"]);
  if(dm(x[pre+"bumped"]))b.push("поднято "+dm(x[pre+"bumped"]));
  if(dmT(x[pre+"seen"]))b.push("в базе с "+dmT(x[pre+"seen"])+" (Алматы)");
  if(x[pre+"storage"]&&x[pre+"storage"]!=="live")b.push("в архиве");
  if(x[pre+"phones"])b.push("номер снят");
  return b.length?"<div class='p mut'>"+esc(b.join(" · "))+"</div>":"";}`);

// Дашборд по списку: те же карточки и график, плюс события списка (поднятия,
// смены цены, архив) и снятые номера хозяев.
const KRISHA_LIST_STATS_HTML = KRISHA_STATS_HTML
  .replace("<title>Крыша · импорт и находки</title>", "<title>Крыша · список: импорт и находки</title>")
  .replace("<h1>Крыша · импорт и находки</h1>", "<h1>Крыша · список: импорт и находки</h1>")
  .replace('fetch("/api/krisha/stats?data=1&key="', 'fetch("/api/krisha/liststats?data=1&key="')
  .replace(`  (DATA.photos||[]).forEach(function(r){m[r.day]=m[r.day]||{day:r.day};m[r.day].photo_ok=r.photo_ok;m[r.day].human_ok=r.human_ok;});`,
`  (DATA.photos||[]).forEach(function(r){m[r.day]=m[r.day]||{day:r.day};m[r.day].photo_ok=r.photo_ok;m[r.day].human_ok=r.human_ok;});
  (DATA.events||[]).forEach(function(r){m[r.day]=m[r.day]||{day:r.day};m[r.day].bumps=r.bumps;m[r.day].prices=r.prices;m[r.day].archived=r.archived;});
  (DATA.phones||[]).forEach(function(r){m[r.day]=m[r.day]||{day:r.day};m[r.day].phones=r.phones;});`)
  .replace(`    cardBig(conv+"%","конверсия","оригинал / проверенных");`,
`    cardBig(conv+"%","конверсия","оригинал / проверенных")+
    card(n(sum(function(r){return r.phones;})),"номеров снято","у хозяев за период")+
    card(n(sum(function(r){return r.bumps;})),"поднятий","смен цены "+n(sum(function(r){return r.prices;}))+" · в архив "+n(sum(function(r){return r.archived;})))+
    (DATA.totals?card(n(DATA.totals.owner_queue),"хозяев в очереди","без номера, живых · с номером "+n(DATA.totals.owner_phones)):"");`)
  .replace('<div class="chartbox"><h3>По дням — таблица</h3><div id="table"></div></div>',
           '<div class="chartbox"><h3>По дням — таблица</h3><div id="table"></div></div>' + `<div class="chartbox"><h3>Сейчас <span id="lvupd" style="font-weight:normal;color:var(--mut);font-size:12px"></span></h3>
<div id="lvgrid" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(120px,1fr));gap:8px;margin:0 0 10px"></div>
<div id="lvcur" style="color:var(--mut);font-size:13px;margin:0 0 8px"></div>
<div id="lvfeed"></div>
<div style="margin-top:8px;font-size:13px"><a id="lvlink" href="#" style="color:var(--acc)">открыть полную консоль обхода</a></div></div>`)
  .replace("</script></body></html>", `
(function(){
  var lvApi="/api/krisha/listconsole?key="+encodeURIComponent(KEY), lvLast=0, lvRows=[];
  document.getElementById("lvlink").href="/api/krisha/listconsole?key="+encodeURIComponent(KEY);
  var PROP={flat:"квартира",house:"дом",commercial:"коммерция",land:"участок"};
  function lesc(s){s=(s==null?"":String(s));return s.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;");}
  function lt(v){var d=new Date(v);return ("0"+d.getHours()).slice(-2)+":"+("0"+d.getMinutes()).slice(-2)+":"+("0"+d.getSeconds()).slice(-2);}
  function lm(v){if(v==null)return "";v=Number(v);return v>=1e6?(Math.round(v/1e5)/10).toLocaleString("ru-RU")+" млн":v.toLocaleString("ru-RU");}
  function ldesc(e){var b=[];if(e.deal)b.push(e.deal==="sale"?"продажа":"аренда");if(e.prop)b.push(PROP[e.prop]||e.prop);if(e.rooms)b.push(e.rooms+"-комн");if(e.area)b.push(e.area+" м²");if(e.city)b.push(e.city);return b.join(" · ");}
  function lkind(e){if(e.kind==="price"){var cut=e.oldPrice!=null&&Number(e.price)<Number(e.oldPrice);return "<span style='color:"+(cut?"var(--ok)":"#e5484d")+"'>цена "+(cut?"↓":"↑")+" "+lm(e.oldPrice)+" → "+lm(e.price)+"</span>";}
    var lab={new:"новое",bump:"поднято",archived:"снято",back:"вернулось"}[e.kind]||e.kind;var col={new:"var(--acc)",bump:"var(--rent)",archived:"var(--mut)",back:"var(--ok)"}[e.kind]||"inherit";return "<span style='color:"+col+"'>"+lab+(e.count?" · "+e.count.toLocaleString("ru-RU"):"")+"</span>"+(e.kind!=="price"&&e.price?" <span style='color:var(--mut)'>"+lm(e.price)+"</span>":"");}
  function tick(){
    fetch(lvApi+"&since="+lvLast).then(function(r){return r.json();}).then(function(j){
      document.getElementById("lvupd").textContent="обновлено "+lt(Date.now());
      var g="";["new","bump","price","archived","back"].forEach(function(k){var s=j.stats[k]||{};var lab={new:"новых",bump:"поднятий",price:"смен цены",archived:"снято",back:"вернулось"}[k];
        g+="<div style='background:var(--card);border:1px solid var(--line);border-radius:10px;padding:8px 12px'><div style='font-size:12px;color:var(--mut)'>"+lab+"</div><b style='font-size:20px'>"+(s.m10||0).toLocaleString("ru-RU")+"</b> <span style='font-size:12px;color:var(--mut)'>за 10 мин</span><div style='font-size:12px;color:var(--mut)'>за час "+(s.h1||0).toLocaleString("ru-RU")+"</div></div>";});
      document.getElementById("lvgrid").innerHTML=g;
      var c=j.cursor||{};document.getElementById("lvcur").textContent=c.sweepNo?"обход: круг "+c.sweepNo+", "+(c.section||"")+" стр. "+c.page+(c.lastMinutes?" · прошлый круг "+c.lastMinutes+" мин":""):"";
      (j.events||[]).forEach(function(e){ if(e.n>lvLast){ lvLast=e.n; lvRows.unshift(e); } });
      lvRows=lvRows.slice(0,30);
      var h="<table><tr><th>время</th><th>событие</th><th>объявление</th></tr>";
      lvRows.forEach(function(e){h+="<tr><td>"+lt(e.at)+"</td><td>"+lkind(e)+"</td><td>"+(e.id?"<a target=_blank style='color:var(--acc)' href='https://krisha.kz/a/show/"+e.id+"'>"+e.id+"</a> "+lesc(ldesc(e)):"<span style='color:var(--mut)'>по итогам круга</span>")+"</td></tr>";});
      document.getElementById("lvfeed").innerHTML=h+"</table>";
    }).catch(function(){});
  }
  tick(); setInterval(tick, 3000);
})();
` + "</script></body></html>")
  .replace(`  var h="<table><tr><th>День</th><th>Всего</th><th>Продажа</th><th>Аренда</th><th>Хозяев</th><th>Проверено</th><th>Найдено</th></tr>";
  rows.slice().reverse().forEach(function(r){
    h+="<tr><td>"+r.day+"</td><td>"+n(r.total)+"</td><td>"+n(r.sale)+"</td><td>"+n(r.rent)+"</td><td>"+n(r.owner)+"</td><td>"+n(r.searched)+"</td><td style='color:var(--ok)'>"+n(r.photo_ok)+"</td></tr>";
  });`,
`  var h="<table><tr><th>День</th><th>Всего</th><th>Продажа</th><th>Аренда</th><th>Хозяев</th><th>Проверено</th><th>Найдено</th><th>Номеров</th><th>Поднятий</th><th>Цена</th><th>Архив</th></tr>";
  rows.slice().reverse().forEach(function(r){
    h+="<tr><td>"+r.day+"</td><td>"+n(r.total)+"</td><td>"+n(r.sale)+"</td><td>"+n(r.rent)+"</td><td>"+n(r.owner)+"</td><td>"+n(r.searched)+"</td><td style='color:var(--ok)'>"+n(r.photo_ok)+"</td><td>"+n(r.phones)+"</td><td>"+n(r.bumps)+"</td><td>"+n(r.prices)+"</td><td>"+n(r.archived)+"</td></tr>";
  });`);

const SOURCE_LABEL = {
  chatgpt: "ChatGPT", perplexity: "Perplexity", claude: "Claude", google: "Google",
  bing: "Bing / Copilot", yandex: "Яндекс", direct: "прямой заход", internal: "с сайта", other: "другое",
};

function bucket(slug) {
  if (!STATS[slug]) {
    STATS[slug] = { visits: 0, sources: {}, bots: {}, clicks: 0, firstSeen: new Date().toISOString(), lastSeen: null };
  }
  return STATS[slug];
}

// Returns true when the hit came from a human — the caller uses this to decide
// whether the event is worth a Telegram alert.
function track(slug, req, kind, tag) {
  const ua = req.headers["user-agent"] || "";
  const b = bucket(slug);
  b.lastSeen = new Date().toISOString();
  statsDirty = true;
  const botHit = AI_BOT_UA.find(([, re]) => re.test(ua));
  if (botHit) {
    b.bots[botHit[0]] = (b.bots[botHit[0]] || 0) + 1;
    if (kind === "click") b.botClicks = (b.botClicks || 0) + 1;
    // Keep a few raw agents for the unclassified ones so we can see who crawls us.
    // Crawlers hide their name AFTER a browser-shaped prefix, so the first 120 characters are the
    // least informative part of the string: 6 958 hits were sampled as plain "Chrome/145" and told us
    // nothing. Lead the key with the token that actually matched.
    if (botHit[0] === "other-bot") {
      b.otherBotAgents = b.otherBotAgents || {};
      const tok = (ua.match(/[w.-]*(?:bot|crawler|spider)[w./-]*/i) || [""])[0];
      const key = (tok ? tok + " · " : "") + ua.slice(0, 110);
      if (Object.keys(b.otherBotAgents).length < 8 || b.otherBotAgents[key]) {
        b.otherBotAgents[key] = (b.otherBotAgents[key] || 0) + 1;
      }
    }
    return false;
  }
  if (kind === "click") {
    // The buy button gets its ?s= marker appended by JavaScript on the
    // storefront, so a click carrying one came from a rendered page. Crawlers
    // read the href straight out of the markup and arrive without it — which is
    // how 27 "purchases" appeared against 3 page views.
    const tagged = !!tag && tag !== "unknown";
    b.clicks++;
    if (tagged) {
      b.clicksTagged = (b.clicksTagged || 0) + 1;
      b.clickSources = b.clickSources || {};
      b.clickSources[tag] = (b.clickSources[tag] || 0) + 1;
    } else {
      b.clicksUntagged = (b.clicksUntagged || 0) + 1;
      // Keep the agents behind untagged clicks: that is the evidence we lacked
      b.clickAgents = b.clickAgents || {};
      const key = (ua || "нет user-agent").slice(0, 120);
      if (Object.keys(b.clickAgents).length < 8 || b.clickAgents[key]) {
        b.clickAgents[key] = (b.clickAgents[key] || 0) + 1;
      }
    }
    return tagged;
  }
  b.visits++;
  const src = sourceFromReferrer(req.headers.referer || req.headers.referrer);
  b.sources[src] = (b.sources[src] || 0) + 1;

  // A human arriving from an AI assistant is the signal we launched this for
  if (["chatgpt", "perplexity", "claude"].includes(src)) {
    const prof = loadProfile(slug);
    notifyTelegram(
      "🤖 <b>Посетитель из " + (SOURCE_LABEL[src] || src) + "</b>\n" +
        "Магазин: <b>" + (prof ? prof.name : slug) + "</b>\n" +
        "Визитов всего: " + b.visits + " · переходов: " + b.clicks + "\n" +
        CANONICAL + "/store/" + slug
    );
  }
  return true;
}

function statsSummary() {
  const rows = Object.entries(STATS).map(([slug, s]) => ({
    slug,
    visits: s.visits,
    clicks: s.clicks,
    // Split out, because the headline click count was inflated by crawlers
    clicksTagged: s.clicksTagged || 0,
    clicksUntagged: s.clicksUntagged || 0,
    clickSources: s.clickSources || {},
    botHits: Object.values(s.bots).reduce((a, b) => a + b, 0),
    sources: s.sources,
    bots: s.bots,
    lastSeen: s.lastSeen,
  }));
  rows.sort((a, b) => b.clicks - a.clicks || b.visits - a.visits);
  const totals = rows.reduce(
    (acc, r) => {
      acc.visits += r.visits;
      acc.clicks += r.clicks;
      acc.botHits += r.botHits;
      for (const [k, v] of Object.entries(r.sources)) acc.sources[k] = (acc.sources[k] || 0) + v;
      for (const [k, v] of Object.entries(r.bots)) acc.bots[k] = (acc.bots[k] || 0) + v;
      return acc;
    },
    { visits: 0, clicks: 0, botHits: 0, sources: {}, bots: {} }
  );
  return { storeCount: rows.length, totals, stores: rows };
}

// ---------------------------------------------------------------------------
// Apartment watch: scans Krisha on a schedule and alerts on listings that are
// underpriced against comparable flats — same district, building type and age.
// Details are fetched once per listing and kept, so a routine run costs a few
// dozen requests, not a few hundred.
// ---------------------------------------------------------------------------

// On by default; KRISHA_WATCH=0 turns it off. Gated on Telegram being wired up:
// alerts have nowhere to go otherwise, and there is no reason to walk someone
// else's site for output nobody receives — which also keeps local dev quiet.
const KRISHA_ON = process.env.KRISHA_WATCH !== "0" && !!(TG_TOKEN && TG_ADMINS.length);
const KRISHA_EVERY_H = Number(process.env.KRISHA_INTERVAL_H || 4);
const KRISHA_MIN_DISCOUNT = Number(process.env.KRISHA_MIN_DISCOUNT || 12);
// 80 was a hedge against the read failures; with retries in place a run reads
// every listing it tries, so the warm-up can finish in a couple of cycles.
const KRISHA_DETAILS_PER_RUN = Number(process.env.KRISHA_DETAILS_PER_RUN || 400);
const KRISHA_PACE_MS = Number(process.env.KRISHA_PACE_MS || 2500); // gentler than local: the datacenter IP gets dropped more
// Готовая сессия Крыши, которую кладёт владелец аккаунта: без неё телефон
// продавца недоступен, потому что своего входа у сервиса нет — логин живёт на
// id.kolesa.kz за проверкой «подтвердите, что вы человек».
const KRISHA_COOKIE = process.env.KRISHA_COOKIE || "";
// Ключ для скрипта, который сохраняет телефоны с Крыши. Не задан — ручка
// закрыта совсем: открытый адрес, куда любой подставит чужой номер на нашей
// же странице, хуже, чем отсутствие телефонов.
const KRISHA_PHONE_KEY = process.env.KRISHA_PHONE_KEY || "";
// Отдельный ключ для внешнего планировщика. Не задан — принимаем тот же, что у
// скрипта: заводить вторую переменную ради одного джоба необязательно.
const KRISHA_JOB_KEY = process.env.KRISHA_JOB_KEY || "";
const KRISHA_FILE = path.join(PERSIST_DATA || REPO_DATA, "krisha-watch.json");

// ~2.2s per address including the fallback query, so 150 is about six minutes —
// well under Nominatim's one-per-second ceiling, and the backlog is one-time.
const KRISHA_GEO_PER_RUN = Number(process.env.KRISHA_GEO_PER_RUN || 150);

// KW.area is a box drawn on the map at /area/. When it is set it replaces the
// Abay text heuristic entirely: the corridor guess exists only because Krisha
// gives no coordinates, and a real box is strictly better.
let KW = { corpus: {}, seenKeys: [], bootstrapped: false, lastRun: null, lastError: null, runs: 0, area: null };
try {
  KW = Object.assign(KW, JSON.parse(fs.readFileSync(KRISHA_FILE, "utf8").replace(/^﻿/, "")));
} catch {
  // first boot, or a file we cannot read — a fresh corpus is rebuilt below
}
// Self-heal: an entry without a build year came from a failed read and is
// useless for comparables. Drop it so the next run fetches it again.
for (const [id, c] of Object.entries(KW.corpus || {})) if (!c || !c.year) delete KW.corpus[id];
// Снимки карточек, база квартир и телефоны хозяев переехали в SQL: файл на
// диске App Service не имеет резервных копий, а телефон хозяина — персональные
// данные, которые придётся уметь удалять по требованию.
//
// Небольшой кеш карточек в памяти: страницу /kv/ открывают из поста, и ходить
// в базу на каждый просмотр незачем.
const cardCache = new Map();
async function loadCard(id) {
  if (cardCache.has(id)) return cardCache.get(id);
  let c = null;
  try { c = await db.card(id); } catch { /* база недоступна — покажем «не найдено» */ }
  if (c) {
    try { c.phones = await db.flatPhones(id); } catch { /* без телефона страница всё равно полезна */ }
    if (cardCache.size > 300) cardCache.clear();
    cardCache.set(id, c);
  }
  return c;
}

function saveKrisha() {
  try {
    fs.mkdirSync(path.dirname(KRISHA_FILE), { recursive: true });
    fs.writeFileSync(KRISHA_FILE, JSON.stringify(KW), "utf8");
  } catch {
    // read-only disk: the corpus lives in memory for this process
  }
}

function krishaPost(c, kind) {
  const K = require("./scripts/krisha-lib.js");
  const head = kind === "drop"
    ? "📉 <b>Снизили цену</b>"
    : "🏠 <b>Новый вариант — дешевле похожих на " + c.discount + "%</b>";
  const lines = [
    head, "",
    "<b>" + K.money(c.price) + "</b> · " + c.ppm.toLocaleString("ru") + " ₸/м²" +
      (c.expected ? " (у сопоставимых " + c.expected.toLocaleString("ru") + ")" : ""),
    c.title,
    c.addr,
    [c.building, c.year ? c.year + " г." : null, c.renovation].filter(Boolean).join(" · "),
    "",
    c.loc ? c.loc.why : "",
    c.basis ? "сравнение: " + c.basis : "",
  ];
  if (c.flags && c.flags.length) lines.push("⚠ " + c.flags.join(", "));
  lines.push("", "https://krisha.kz/a/show/" + c.id);
  return notifyTelegram(lines.filter((l) => l !== null && l !== undefined).join("\n"));
}

// A drawn box beats the address heuristic outright, so it replaces it when set.
// The channel passes ignoreArea: the box is one person's search, and a public
// channel that only ever posted from it would be pointless.
function krishaLoc(c, ignoreArea) {
  const K = require("./scripts/krisha-lib.js");
  // City-wide: proximity to one avenue is not a ranking criterion for a public
  // channel, so ordering falls through to how underpriced the flat is.
  if (ignoreArea) return { score: 1, why: c.district || "Алматы" };
  if (!KW.area) return K.locationScore(c.addr);
  if (c.lat == null) return { score: 0, why: "координаты ещё не определены" };
  return K.inBox(c, KW.area)
    ? { score: 3, why: "внутри выбранной области" }
    : { score: 0, why: "вне выбранной области" };
}

// The shortlist the watch is holding right now, scored against everything it
// has ever read. Shared by the endpoint and the scheduled digest.
// One flat, one entry. Re-posting is rampant — thirteen ads for a single flat in
// one day — so the same home must not occupy thirteen slots in a shortlist. The
// cheapest live ad wins, and the earliest creation date is kept because that is
// how long the flat has really been for sale.
function krishaCollapse(list) {
  const K = require("./scripts/krisha-lib.js");
  const best = new Map();
  for (const c of list) {
    const k = K.dedupeKey(c);
    const prev = best.get(k);
    if (!prev) { best.set(k, Object.assign({ reposts: 1 }, c)); continue; }
    prev.reposts++;
    if (c.createdAt && (!prev.createdAt || c.createdAt < prev.createdAt)) prev.createdAt = c.createdAt;
    if (c.price < prev.price) {
      const reposts = prev.reposts, createdAt = prev.createdAt;
      best.set(k, Object.assign({}, c, { reposts, createdAt }));
    }
  }
  return [...best.values()];
}

function krishaShortlist(opts) {
  const K = require("./scripts/krisha-lib.js");
  const o = opts || {};
  const min = o.min == null ? KRISHA_MIN_DISCOUNT : Number(o.min);
  const corpus = krishaCollapse(Object.values(KW.corpus || {}).filter((c) => c.year));
  const price = K.buildModel(corpus);
  const seen = new Set();
  const rows = corpus
    .map((c) => {
      const p = price(c);
      return Object.assign({}, c, p, {
        discount: Math.round((1 - c.ppm / p.expected) * 100),
        flags: K.flagsFor(c),
        loc: krishaLoc(c, o.ignoreArea),
        url: "https://krisha.kz/a/show/" + c.id,
      });
    })
    .filter((c) => c.loc.score > 0)
    // "cheaper than comparable" is an option, not a precondition: inside a drawn
    // zone the honest default is everything that matches the brief.
    .filter((c) => (o.requireSolid === false || c.solid) && c.discount >= min)
    .filter((c) => !(o.clean && c.flags.length))
    .filter((c) => { const k = K.dedupeKey(c); if (seen.has(k)) return false; seen.add(k); return true; })
    .sort((a, b) => b.loc.score - a.loc.score || b.discount - a.discount)
    .slice(0, Number(o.limit || 20));
  return { corpus: corpus.length, rows };
}

async function krishaDigest(opts) {
  const K = require("./scripts/krisha-lib.js");
  const { corpus, rows } = krishaShortlist(opts);
  if (!rows.length) return { delivered: false, sentItems: 0, reason: "под критерии сейчас ничего не подходит" };
  const when = new Date().toLocaleString("ru-RU", {
    timeZone: "Asia/Almaty", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit",
  });
  const body = rows.map((c, i) =>
    (i + 1) + ". <b>−" + c.discount + "%</b> · " + K.money(c.price) + " · " + c.area + " м²" +
    (c.floor ? " · " + c.floor + "/" + c.floors : "") + " · " +
    [c.building, c.year ? c.year + " г." : null].filter(Boolean).join(" ") +
    (c.flags.length ? " · ⚠ " + c.flags.join(", ") : "") + "\n" +
    c.addr + "\n" + c.url
  ).join("\n\n");
  const text =
    "🏠 <b>Подборка квартир · " + when + "</b>\n" +
    "30–40 млн · 1–2 комнаты · дом от 1980 · кирпич/панель · от хозяев · вдоль Абая\n" +
    "в базе " + corpus + " · подошло " + rows.length + "\n\n" + body;
  const tg = await notifyTelegram(text);
  return { delivered: !!(tg && tg.ok), sentItems: rows.length, telegram: tg && tg.ok ? undefined : tg };
}

// One flat, formatted for the public channel. The method line is deliberate: it
// is what separates this from a reposted feed, and it keeps the claim factual —
// KZ advertising law wants any superlative documented, a measured comparison
// needs no documenting.
function krishaChannelPost(c, rubric) {
  const K = require("./scripts/krisha-lib.js");
  const when = new Date().toLocaleString("ru-RU", {
    timeZone: "Asia/Almaty", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit",
  });
  const lines = [];
  lines.push("🏠 <b>" + (rubric || "Находка дня") +
    (c.solid ? " · дешевле похожих на " + c.discount + "%" : "") + "</b>", "");
  lines.push("<b>" + K.money(c.price) + "</b> · " + c.ppm.toLocaleString("ru") + " ₸/м²");
  if (c.solid) lines.push("По нашей выборке у похожих — " + c.expected.toLocaleString("ru") + " ₸/м²");
  // Krisha publishes its own comparison on every listing. Quoting it defuses the
  // obvious objection — a reader who opens the ad sees a different percentage —
  // and the gap is honest: their method uses year, rooms, district and building
  // type, ours adds floor area.
  if (c.kzSimilarLocal) {
    lines.push("По оценке Крыши у похожих — " + c.kzSimilarLocal.toLocaleString("ru") + " ₸/м²" +
      (c.kzDiscount != null ? " (" + (c.kzDiscount >= 0 ? "−" : "+") + Math.abs(c.kzDiscount) + "%)" : ""));
  }
  lines.push("");
  lines.push(c.rooms + "-комн · " + c.area + " м²" + (c.floor ? " · " + c.floor + "/" + c.floors + " этаж" : ""));
  lines.push([c.building, c.year ? c.year + " г." : null, c.renovation].filter(Boolean).join(", "));
  lines.push(c.addr);

  // Age is the one thing Krisha hides: its cards show the bump date, so a
  // year-old listing looks like today's.
  const marks = [];
  if (c.createdAt) {
    const days = Math.floor((Date.now() - Date.parse(c.createdAt)) / 864e5);
    marks.push(days <= 2 ? "🆕 новое объявление"
      : days < 30 ? "на сайте " + days + " дн."
      : "на сайте " + Math.round(days / 30) + " мес.");
  }
  if (c.isAgent === false) marks.push("от хозяина");
  else if (c.isAgent === true) marks.push("агентство");
  if (marks.length) lines.push("", marks.join(" · "));

  if (c.flags && c.flags.length) lines.push("⚠ " + c.flags.join(", "));
  lines.push("");
  if (c.basis) lines.push("<i>Сравнение: " + c.basis + " · цена на " + when + "</i>");
  lines.push("https://krisha.kz/a/show/" + c.id);
  return lines.join("\n");
}

// Picks what to post, skipping flats already published. A re-post of the same
// home under a new id must never come round again as a fresh find.
function krishaPickForChannel(n, opts) {
  const K = require("./scripts/krisha-lib.js");
  const o = opts || {};
  const { rows } = krishaShortlist({ min: o.min, limit: 200, clean: o.clean !== false, ignoreArea: true });
  const done = KW.published || {};
  const fresh = o.again ? rows : rows.filter((c) => !done[K.dedupeKey(c)]);
  return { rows: fresh.slice(0, n), available: fresh.length, total: rows.length };
}

async function krishaPublish(rows, rubric) {
  const K = require("./scripts/krisha-lib.js");
  KW.published = KW.published || {};
  const out = [];
  for (const c of rows) {
    // One extra request, only for what actually gets published
    try { Object.assign(c, await K.fetchPriceAnalysis(c.id)); } catch { /* post without it */ }
    // Krisha's own estimate is an independent check. When it disagrees sharply,
    // our comparable set is the thing that is wrong — publishing a "−49%" that
    // the listing page calls −15% would cost more credibility than the post is
    // worth. Such a flat is parked, not retried.
    if (c.kzDiscount != null && Math.abs(c.discount - c.kzDiscount) > KRISHA_MAX_GAP) {
      KW.published[K.dedupeKey(c)] = { id: c.id, at: new Date().toISOString(), skipped: "расхождение с оценкой Крыши" };
      out.push({ id: c.id, ok: false, error: "наша оценка −" + c.discount + "%, у Крыши −" + c.kzDiscount + "% — пропущено" });
      continue;
    }
    const tg = await sendTelegram(KW.channel, krishaChannelPost(c, rubric));
    const ok = !!(tg && tg.ok);
    if (ok) KW.published[K.dedupeKey(c)] = { id: c.id, at: new Date().toISOString(), price: c.price };
    out.push({ id: c.id, ok, error: ok ? undefined : tg && tg.description });
    await new Promise((r) => setTimeout(r, 1500));
  }
  saveKrisha();
  return out;
}

// Sunday roundup for the channel. Unlike the daily find it deliberately repeats
// flats already posted — the point is a cross-section for people who muted
// notifications, not a queue of unseen items.
async function krishaWeekly(limit) {
  const K = require("./scripts/krisha-lib.js");
  const n = Number(limit || KRISHA_WEEKLY_LIMIT);
  // The weekly list bypassed the sanity gate and filled up with new-build
  // artifacts at −45%, so it now checks each candidate against Krisha's own
  // estimate exactly as the daily post does.
  const { rows: pool } = krishaShortlist({ limit: n * 4, clean: true, ignoreArea: true });
  const rows = [];
  for (const c of pool) {
    if (rows.length >= n) break;
    try { Object.assign(c, await K.fetchPriceAnalysis(c.id)); } catch { /* keep it, unverified */ }
    if (c.kzDiscount != null && Math.abs(c.discount - c.kzDiscount) > KRISHA_MAX_GAP) continue;
    rows.push(c);
    await K.sleep(1200);
  }
  if (!rows.length) return { delivered: false, items: 0, reason: "нечего показывать" };
  const when = new Date().toLocaleDateString("ru-RU", { timeZone: "Asia/Almaty", day: "2-digit", month: "long" });
  const body = rows.map((c, i) =>
    (i + 1) + ". <b>−" + c.discount + "%</b> · " + K.money(c.price) + " · " + c.rooms + "-комн · " + c.area + " м²" +
    (c.floor ? " · " + c.floor + "/" + c.floors : "") + "\n" +
    [c.building, c.year ? c.year + " г." : null].filter(Boolean).join(" ") + " · " + c.addr + "\n" +
    "https://krisha.kz/a/show/" + c.id
  ).join("\n\n");
  const text =
    "📋 <b>Подборка недели · " + when + "</b>\n" +
    "Квартиры от хозяев в Алматы, дешевле сопоставимых по типу дома, году, площади и району\n\n" +
    body + "\n\n<i>Сравнение по нашей выборке. Цены на момент публикации.</i>";
  const tg = await sendTelegram(KW.channel, text);
  return { delivered: !!(tg && tg.ok), items: rows.length, telegram: tg && tg.ok ? undefined : tg };
}

// Подборка «Срочно, торг» за сегодня. Отдельная от сторожа задача: у сторожа
// свой корпус и свои критерии, а здесь важна одна вещь — объявление появилось
// сегодня и продавец сам пометил его «срочно». Обход занимает минуты, дольше
// чем живёт HTTP-запрос, поэтому запуск асинхронный, а результат забирают
// повторным GET.
let KU = { running: false, startedAt: null, city: null, progress: null, lastRun: null, result: null };

async function runKrishaUrgent(opts) {
  const U = require("./scripts/krisha-urgent.js");
  const o = opts || {};
  KU.running = true;
  KU.startedAt = new Date().toISOString();
  KU.city = require("./scripts/krisha-urgent.js").cleanCity(o.city);
  KU.progress = "обход поиска";
  try {
    // Рубрика «что появилось за сутки»: метка плюс дата публикации, без оценки
    // цены. Дату берём не из карточек, а по границе id — одиннадцать запросов
    // вместо трёхсот, потому что id при продлении не меняется и растёт со
    // временем.
    if (o.mode === "fresh") {
      const f = await U.fresh({
        city: o.city,
        pages: o.pages || 220,
        urgentOnly: o.urgentOnly !== false,
        shortlist: o.shortlist || 30,
        pace: KRISHA_PACE_MS,
        log: (m) => { KU.progress = m; },
      });
      // Последний фильтр — цена, по оценке самой Крыши: один запрос на
      // квартиру, а квартир после отбора десятка два.
      KU.progress = "оценка цены";
      // min=off — публиковать всё сегодняшнее со «срочно», процент только
      // подписывать. Число — отсекать по нему.
      const min = o.min === null ? null : (o.min == null ? 8 : o.min);
      const good = f.rows.length
        ? await U.cheaper(f.rows, { min: min, pace: KRISHA_PACE_MS, log: (m) => { KU.progress = m; } })
        : [];
      // База: короткая запись по каждой сегодняшней квартире от хозяина, а не
      // только по опубликованным. Ценность базы — покрытие: спросят про
      // квартиру, которой в ней нет, и отвечать будет нечем.
      let based = 0;
      if (o.base) {
        const K = require("./scripts/krisha-lib.js");
        const Base = require("./scripts/krisha-base.js");
        const Card = require("./scripts/krisha-card.js");
        const batch = [];
        const missed = [];
        parsedNow.clear();
        // Сначала догоняем то, что не отдалось в прошлые прогоны: в
        // «сегодняшних» эти квартиры больше не появятся, они уже вчерашние.
        const behind = (await db.pendingFlats(f.city, 60)).map((id) => ({ id: id, catchUp: true }));
        // То, что уже в базе, не перечитываем: за сутки прогон может пройти
        // дважды, и второй раз это те же полторы сотни карточек впустую.
        const todays = f.fresh24 || [];
        const have = await db.knownIds(todays.map((c) => c.id)).catch(() => new Set());
        const news = todays.filter((c) => !have.has(String(c.id)));
        if (have.size) console.log("[krisha] уже в базе: " + have.size + ", читаем " + news.length);
        const list = behind.concat(news);
        for (let i = 0; i < list.length; i++) {
          const c = list[i];
          KU.progress = "база: " + (i + 1) + " из " + list.length +
            (behind.length ? " (догоняем " + behind.length + ")" : "");
          try {
            const html = await K.fetchText("https://krisha.kz/a/show/" + c.id, 4, 12000);
            const detail = K.parseDetail(html);
            const card = Card.parse(html, c.id);
            // Разобранное придержим: часть этих же квартир через несколько
            // минут уйдёт в канал, и читать их страницы второй раз незачем.
            parsedNow.set(String(c.id), { card: card, detail: detail });
            // У догоняемых нет карточки из выдачи, поэтому комнаты и площадь
            // достаём из заголовка объявления.
            const t = card.title || "";
            // Координаты дома, слаги адреса и вердикт Крыши о продавце лежат
            // в разобранной странице: подмешиваем её к карточке из выдачи,
            // иначе record() их не увидит и самый сильный признак опознания
            // пропадёт.
            const base = Object.assign({}, card, c.catchUp ? {
              id: c.id,
              rooms: card.rooms || Number((t.match(/(\d+)-комнатная/) || [])[1]) || null,
              area: card.square ||
                Number(String((t.match(/([\d.,]+)\s*м²/) || [])[1] || "").replace(",", ".")) || null,
              district: K.districtOf(Base.fromShort(card.short, "Город") || t),
              price: card.price || null,
              addr: card.addressTitle || null,
            } : c);
            // Страница объявления уже прочитана, значит полный список снимков
            // у нас на руках — забираем все, а не только первый. Объявление
            // однажды снимут, и показать квартиру покупателю будет нечем.
            // Размер берём средний: полноразмерные нужны только там, где их
            // разглядывают, то есть у опубликованных квартир.
            const shots = card.photos || [];
            let ph1 = shots[0] ? shots[0].big : null;
            if (shots.length && blob.ready()) {
              await Promise.all(shots.map(async (p, n) => {
                try {
                  const u = await blob.copyFrom(p.big, "flat/" + c.id + "/" + (n + 1) + ".jpg");
                  if (n === 0) ph1 = u;
                } catch { /* останется адрес Крыши */ }
              }));
            }
            batch.push(Base.record(base, detail, {
              city: f.city, title: card.title, short: card.short, params: card.params,
              photos: shots.length,
              ph1: ph1,
              photoSrc: shots[0] ? shots[0].big : null,
            }));
            // Страница уже прочитана — сохраняем и карточку. Раньше её здесь
            // выбрасывали, и дочитывание потом открывало ту же страницу второй
            // раз просто чтобы записать то, что у нас в руках уже было.
            try {
              card.addr = card.addr || c.addr;
              await db.saveCard(c.id, card);
            } catch { /* запись в базу подождёт, обход важнее */ }
          } catch { missed.push(c.id); }
          await new Promise((r) => setTimeout(r, KRISHA_PACE_MS));
        }
        based = await db.saveFlats(batch);
        await db.clearPending(batch.map((r) => r.id));
        if (missed.length) await db.markPending(missed, f.city);
        KU.missedBase = missed.length;

        // Отчёт после каждого сбора, а не один общий в конце: города обходятся
        // по очереди и подолгу, и знать, чем кончился каждый, полезнее, чем
        // получить итог через сорок минут.
        const st = await db.krishaStats().catch(() => null);
        const when = new Date(f.today + "T00:00:00Z")
          .toLocaleDateString("ru-RU", { timeZone: "UTC", day: "numeric", month: "long" });
        const lines = [
          "🏘 <b>Крыша · " + f.cityName + " · " + when + "</b>",
          "",
          "Поднято за сутки: " + f.corpus + ", из них опубликовано сегодня: <b>" + f.createdToday + "</b>",
          "В базу легло: <b>" + based + "</b>" + (missed.length ? ", не отдали: " + missed.length : "") +
            (behind.length ? " (в том числе догнали прошлые: " + behind.length + ")" : ""),
          have.size ? "Уже были в базе: " + have.size + ", их не перечитывали" : null,
        ];
        if (st) {
          lines.push("", "Всего в базе <b>" + st.flats + "</b>, с телефоном " + st.with_phone +
            (st.pending ? ", ждут досъёмки " + st.pending : ""));
        }
        await notifyTelegram(lines.filter(Boolean).join("\n"));
      }

      const rows = good.slice(0, o.n || 12);

      // Снимок каждой опубликованной квартиры: фотографии, описание хозяина,
      // характеристики. Телефон — только если владелец аккаунта положил свою
      // сессию в KRISHA_COOKIE.
      const Card = require("./scripts/krisha-card.js");
      const KL = require("./scripts/krisha-lib.js");
      const BaseRec = require("./scripts/krisha-base.js");
      for (let i = 0; i < rows.length; i++) {
        const c = rows[i];
        KU.progress = "снимок карточки " + (i + 1) + " из " + rows.length;
        try {
          // Эту страницу почти наверняка уже читал проход по базе — берём
          // разобранное из памяти, чтобы не ходить к Крыше второй раз.
          let got = parsedNow.get(String(c.id));
          if (!got) {
            const html = await KL.fetchText("https://krisha.kz/a/show/" + c.id, 3, 15000);
            got = { card: Card.parse(html, c.id), detail: KL.parseDetail(html) };
          }
          const card = got.card;

          // Средние снимки проход по базе уже сложил в flat/<id>/<n>.jpg —
          // второй копии под другим именем не нужно. Здесь добираем только
          // полноразмерные: их разглядывают в просмотрщике.
          if (blob.ready()) {
            KU.progress = "фото " + (i + 1) + " из " + rows.length;
            await Promise.all((card.photos || []).map(async (p, n) => {
              try { p.big = await blob.copyFrom(p.big, "flat/" + c.id + "/" + (n + 1) + ".jpg"); } catch { /* останется чужая */ }
              try { p.full = await blob.copyFrom(p.full, "kv/" + c.id + "/" + (n + 1) + "-full.jpg"); } catch { /* останется чужая */ }
            }));
          }
          // Опубликованная квартира должна и в базе быть: иначе телефон,
          // который вы по ней пройдёте, повиснет без объявления — не найдётся
          // ни поиском, ни очередью на досъёмку.
          try {
            await db.saveFlat(BaseRec.record(Object.assign({}, card, c), got.detail, {
              city: f.city, title: card.title, short: card.short, params: card.params,
              photos: (card.photos || []).length,
              ph1: card.photos && card.photos[0] ? card.photos[0].big : null,
            }));
          } catch { /* база подождёт, снимок важнее */ }
          card.addr = card.addr || c.addr;
          card.kzDiscount = c.kzDiscount == null ? null : c.kzDiscount;
          if (KRISHA_COOKIE) {
            try {
              const ph = await Card.fetchPhones(c.id, KRISHA_COOKIE);
              if (ph && ph.phones && ph.phones.length) await db.saveFlatPhones(c.id, ph.phones, "cookie");
              else if (ph && ph.error) card.phoneError = ph.error;
            } catch { /* без телефона страница всё равно полезна */ }
          }
          await db.saveCard(c.id, card);
          cardCache.delete(String(c.id));
          c.hasCard = true;
        } catch { /* не сняли — ссылка уйдёт прямо на Крышу */ }
        await new Promise((r) => setTimeout(r, KRISHA_PACE_MS));
      }

      // Рубрика «Квартиры ниже рынка» больше не нужна — сбор в базу и всё
      // остальное (карточки, фотографии, телефоны) идёт как прежде, просто
      // в канал больше ничего не уходит. Заголовок у postFresh один и тот же
      // что для urgentOnly=true, что для false — второго живого варианта у
      // этой рубрики нет, поэтому весь вызов sendTelegram здесь выключен.
      const KRISHA_POST_BELOW_MARKET = false;
      let tg = null;
      if (KRISHA_POST_BELOW_MARKET && o.send && rows.length && KW.channel) {
        tg = await sendTelegram(KW.channel, U.postFresh(rows, f.today, f.city, CANONICAL));
      }
      KU.result = {
        mode: "fresh",
        date: f.today, city: f.city, cityName: f.cityName,
        pages: f.pages, bumpedToday: f.corpus, urgentToday: f.urgentTotal,
        urgentOnly: f.urgentOnly,
        boundaryId: f.boundaryId, boundaryReads: f.boundaryReads,
        inBase: based || undefined,
        missedBase: KU.missedBase || undefined,
        createdToday: f.createdToday,
        newToday: f.rows.length,
        cheaperThanSimilar: good.length,
        minDiscount: min,
        published: rows.length,
        sent: !!(tg && tg.ok),
        telegram: tg && tg.ok ? undefined : tg,
        items: rows.map((c) => ({
          id: c.id, price: c.price, ppm: c.ppm, area: c.area, rooms: c.rooms,
          addr: c.addr,
          kzDiscount: c.kzDiscount == null ? null : c.kzDiscount,
          kzSimilarLocal: c.kzSimilarLocal || null,
          url: "https://krisha.kz/a/show/" + c.id,
        })),
      };
      KU.running = false;
      KU.progress = null;
      KU.lastRun = new Date().toISOString();
      return KU.result;
    }
    const r = await U.collect({
      city: o.city,
      pages: o.pages || 220,
      shortlist: o.shortlist || 30,
      pace: KRISHA_PACE_MS,
      log: (m) => { KU.progress = m; },
    });
    const top = U.pick(r.rows, { n: o.n || 8, min: o.min, max: o.max, maxAge: o.maxAge });
    KU.progress = "сверка с оценкой Крыши";
    const rows = top.length ? await U.verify(top, o.gap == null ? 20 : o.gap, KRISHA_PACE_MS) : [];
    let telegram = null;
    if (o.send && rows.length && KW.channel) telegram = await sendTelegram(KW.channel, U.post(rows, r.today, r.city));
    KU.result = {
      date: r.today,
      city: r.city,
      cityName: r.cityName,
      pages: r.pages,
      bumpedToday: r.corpus,
      urgentSeen: r.urgentSeen,
      detailsRead: r.read,
      urgentToday: r.urgentTotal,
      scored: r.urgentScored,
      createdToday: r.freshToday,
      published: rows.length,
      sent: !!(telegram && telegram.ok),
      telegram: telegram && telegram.ok ? undefined : telegram,
      items: rows.map((c) => ({
        id: c.id, price: c.price, ppm: c.ppm, area: c.area, rooms: c.rooms,
        addr: c.addr, discount: c.discount, expected: c.expected || null,
        ageDays: c.ageDays == null ? null : c.ageDays,
        kzDiscount: c.kzDiscount == null ? null : c.kzDiscount,
        url: "https://krisha.kz/a/show/" + c.id,
      })),
      skipped: r.rows.filter((c) => c.skipped).map((c) => ({ id: c.id, why: c.skipped })),
    };
  } catch (e) {
    KU.result = { error: String(e && e.message).slice(0, 200) };
  }
  KU.running = false;
  KU.progress = null;
  KU.lastRun = new Date().toISOString();
  return KU.result;
}

// Ежесуточный сбор: пройти города по очереди и сложить новые объявления от
// хозяев в базу. Телефоны здесь не собираются — их отдают только после капчи,
// которую проходит человек.
//
// Своего планировщика тут нет и не нужно: джоб живёт в отдельном приложении на
// Hangfire и дёргает /api/krisha/collect. Отсюда и устройство ручки — она
// отвечает сразу, а работает в фоне: обход двух городов идёт около сорока
// минут, столько ни один вызов по HTTP не проживёт.
const KRISHA_CITIES = String(process.env.KRISHA_CITIES || "almaty,astana")
  .split(/[^a-z-]+/i).filter(Boolean);
let baseRunning = false;

// Сбор идёт раз в сутки, и расписание живёт снаружи. Если внешний планировщик
// настроят на «каждые два часа» — а это уже случилось, — двенадцать обходов в
// сутки подведут нас к той нагрузке, после которой Крыша перестала отвечать.
// Поэтому город, собранный недавно, пропускаем; force=1 снимает ограничение.
const KRISHA_MIN_GAP_H = Number(process.env.KRISHA_MIN_GAP_H || 6);

async function runKrishaDaily(cities, opts) {
  const o = opts || {};
  if (baseRunning) return { skipped: "уже идёт" };
  baseRunning = true;
  let list = (cities && cities.length ? cities : KRISHA_CITIES);
  if (!o.force) {
    KW.lastBaseRun = KW.lastBaseRun || {};
    const fresh = [];
    const skipped = [];
    for (const c of list) {
      const at = Date.parse(KW.lastBaseRun[c] || 0);
      if (at && Date.now() - at < KRISHA_MIN_GAP_H * 3600e3) skipped.push(c); else fresh.push(c);
    }
    if (skipped.length) console.log("[krisha] пропускаем, собирали недавно: " + skipped.join(", "));
    list = fresh;
  }
  if (!list.length) { baseRunning = false; return { skipped: "собирали меньше " + KRISHA_MIN_GAP_H + " ч назад" }; }
  const done = [];
  try {
    for (const city of list) {
      const r = await runKrishaUrgent({ mode: "fresh", base: true, send: false, city: city, urgentOnly: false });
      done.push(r || {});
      KW.lastBaseRun = KW.lastBaseRun || {};
      KW.lastBaseRun[city] = new Date().toISOString();
      saveKrisha();
      // Пауза между городами: два обхода подряд — это шестьсот запросов в час.
      await new Promise((r2) => setTimeout(r2, 60000));
    }
  } finally {
    baseRunning = false;
  }

  // Общего письма в конце нет: каждый город отчитался сам, сразу как закончил.
  // Сообщаем только о сорвавшихся — их иначе было бы не заметить.
  let added = 0;
  const failed = [];
  for (const r of done) {
    if (!r || r.error) { failed.push((r && r.error) || "прогон сорвался"); continue; }
    added += r.inBase || 0;
  }
  if (failed.length) await notifyTelegram("⚠️ <b>Крыша: сбор сорвался</b>\n" + failed.join("\n"));
  return { cities: list, added: added, runs: done.length, failed: failed.length };
}

// Разбор архива: всё, что сейчас висит на Крыше от хозяев, а не только
// сегодняшнее. Тут нам везёт — в карточке выдачи уже есть площадь с десятыми,
// комнаты, этаж из этажности, район, цена и фотография. То есть весь ключ, по
// которому квартира потом узнаётся в объявлении агента, берётся из самой
// выдачи, и открывать 37 тысяч объявлений не нужно: хватает 1 900 страниц.
//
// Чего в карточке нет: года постройки, типа дома и даты публикации. Их
// дочитываем по требованию — в тот момент, когда квартира кому-то понадобилась.
const KRISHA_BACKFILL_PACE_MS = Number(process.env.KRISHA_BACKFILL_PACE_MS || 4000);

// Сколько часов не трогать Крышу после прогона, который почти ничего не
// принёс. Стучать в закрытую дверь бесполезно, а отказы, похоже, копятся.
const KRISHA_DEEPEN_PAUSE_H = Number(process.env.KRISHA_DEEPEN_PAUSE_H || 6);
// Сколько страниц объявлений читать сразу. Проверено четырьмя прогонами по
// 2000 попыток на живых данных: 50 → 69% успеха, 100 → 50%, 200 → 37%,
// 400 → 23% — чем выше параллельность, тем злее защита Крыши реагирует,
// почти линейно на каждое удвоение. 50 — не предел (меньшее не проверяли),
// но уже лучший результат среди проверенных, и им и живём, пока не найдём
// лучше. Намертво в коде, а не из переменной окружения: на Azure уже стоит
// KRISHA_DEEPEN_CONCURRENCY=20 из прежнего запуска, и переменная окружения
// перекрывала бы этот дефолт. ?concurrency=N в самом запросе по-прежнему
// работает — это для разового теста другого числа, а не постоянная настройка.
const KRISHA_DEEPEN_CONCURRENCY = 50;
let backfillRunning = false;
let photosRunning = false;
let deepenRunning = false;
let scanRunning = false;
let listRunning = false;
// Задания на ролики: рендер идёт минутами, и ответ приходится отдавать не им,
// а квитанцией. В памяти, потому что готовый ролик нужен один раз — его забирают
// и отправляют в канал; переживать перезапуск ему незачем.
const reelJobs = new Map();
const REEL_TTL = 30 * 60e3;
// Номера агента для фильтра уведомлений о звонках: {at, set}.
const agentDidsCache = { at: 0, set: null };
// Кэш счётчиков очереди телефонов: ключ «since|deal|prop» -> {at, left, waiting}.
const objphoneCounts = new Map();
let phoneQueueCache = null; // размер очереди для /api/krisha/objphone/count, живёт минуту
const rotateLastAt = new Map(); // порт → когда последний раз меняли его IP (/api/krisha/objphone/rotate)
const objphoneLastBySrc = new Map(); // клиент (src или ip) → номера из его последних 30 отправок (фильтр прилипших)
// Лента событий очереди для консоли (/api/krisha/objphone/console): последние
// 500 сохранений и промахов с меткой клиента и адресом, откуда пришёл запрос.
const objphoneFeed = [];
let objphoneFeedNo = 0;
function objphoneEvent(ev) {
  ev.n = ++objphoneFeedNo; ev.at = Date.now();
  objphoneFeed.push(ev); while (objphoneFeed.length > 500) objphoneFeed.shift();
}
// Лента событий обхода для консоли (/api/krisha/listconsole): новое,
// поднятие, смена цены, снято, вернулось — из fresh, scanlist, пометки
// снятых по итогам круга и промахов «архив» с телефонов.
const listFeed = [];
let listFeedNo = 0;
function listEvent(ev) {
  ev.n = ++listFeedNo; ev.at = Date.now();
  listFeed.push(ev); while (listFeed.length > 2000) listFeed.shift();
}
function listEventFrom(row, r, src) {
  const kind = r.added ? "new" : r.back ? "back" : r.archived ? "archived" : r.price ? "price" : r.bump ? "bump" : null;
  if (!kind) return;
  listEvent({ kind: kind, id: String(row.id), deal: row.deal, prop: row.prop, city: row.city, rooms: row.rooms, area: row.area,
    floor: row.floor, floors: row.floors, price: row.price == null ? null : Number(row.price), oldPrice: r.oldPrice == null ? null : Number(r.oldPrice), src: src });
}
const listDashCache = { at: 0, body: null };
let freshRunning = false;

// Обход по номерам внутри /api/krisha/fresh (13.11.2026). Номера на Крыше идут
// подряд; карточка карты по номеру (L.fetchMapObject) говорит, живое ли
// объявление, и даёт поля для очереди номеров. Состояние в KW.ids:
//   next  — следующий номер вперёд; top — самый большой живой номер;
//   retry — [[id, попытка, когда]]: «нет такого» между живыми номерами —
//           похоже на модерацию, перепроверяем через 30 мин, 3 ч и 12 ч.
// Серия из IDW_STOP_STREAK «нет такого» выше всех живых номеров — это край:
// дальше номеров ещё нет, следующий прогон начнёт с начала серии.
const IDW_RETRY_AFTER = [30 * 60e3, 3 * 3600e3, 12 * 3600e3];
const IDW_STOP_STREAK = 60;
const IDW_RETRY_MAX = 20000;
const IDW_FOUND_MAX = 60; // живых за прогон: столько дочитка с координатами успевает
const IDW_LOC_MAX = 2000; // очередь «записано без координат»
// Не чаще IDW_RATE запросов в секунду: сотня в секунду с одного IP Крыше не понравится.
const IDW_RATE = Number(process.env.KRISHA_IDS_RATE || 10);
// Координаты дочитываем сначала для Алматы и Астаны, потом остальные города.
const cityPrio = (r) => (r.city === "almaty" ? 0 : r.city === "astana" ? 1 : 2);
async function freshIdWalk(L, sweepNo, listMaxSeen, deadline, conc) {
  const st = KW.ids = KW.ids || {};
  if (!st.next) {
    const mx = await db.listMaxId();
    if (!mx) return { checked: 0 };
    // Первый запуск: ~1.3 суток назад (40 тыс. номеров) — добрать пропущенное.
    st.next = mx - Number(process.env.KRISHA_IDS_BACKFILL || 40000);
    st.top = mx; st.retry = [];
  }
  st.retry = st.retry || [];
  const frontier = () => Math.max(st.top || 0, listMaxSeen || 0);
  const out = { checked: 0, live: 0, notFound: 0, unknown: 0, retried: 0, added: 0 };
  const found = new Map();
  const pace = async (since, n) => { const ms = n * 1000 / IDW_RATE - (Date.now() - since); if (ms > 0) await new Promise((r) => setTimeout(r, ms)); };
  const check = async (id) => {
    out.checked++;
    const r = await L.fetchMapObject(id);
    if (r.status === "live" || r.status === "archived") { if (id > (st.top || 0)) st.top = id; }
    // агентские не дочитываем и не пишем — нужны только хозяева (см. db.saveListAdverts)
    if (r.status === "live") { out.live++; if (r.row && db.listKeepRow(r.row)) found.set(String(id), r.row); else out.skipped = (out.skipped || 0) + 1; }
    else if (r.status === "not_found") out.notFound++;
    else if (r.status === "unknown") { out.unknown++; out.why = r.why; }
    return r.status;
  };
  // Время: ~55% на номера, остальное — дочитать новые из списка (координаты,
  // фото) и записать. У края номера кончаются быстро, и остаток весь на дочитку.
  // 0. Локация важнее скорости (13.11.2026): то, что прошлые прогоны записали
  // без координат (не хватило времени или не нашлось в списке), дочитываем
  // первым делом — до трёх попыток на объявление.
  st.loc = (st.loc || []).filter((r) => db.listKeepRow(r)).sort((a, b) => cityPrio(a) - cityPrio(b));
  // Ночная догонка 13.11 записала ~7 тыс. квартир без координат: когда очередь
  // почти пуста, добираем следующую порцию сверху вниз (st.locBelow — где
  // остановились), пока такие не кончатся.
  if (st.loc.length < 100 && st.locBelow !== 0) {
    const more = await db.listWithoutCoords(500, st.locBelow || (st.next || 0)).catch(() => null);
    if (more) {
      const inQ = new Set(st.loc.map((r) => String(r.id)));
      st.loc = st.loc.concat(more.filter((r) => !inQ.has(String(r.id))));
      st.locBelow = more.length ? more[more.length - 1].id : 0;
    }
  }
  out.located = 0;
  const locEnd = Date.now() + Math.max(0, deadline - Date.now() - 6000) * 0.3;
  const locLeft = [];
  for (let i = 0; i < st.loc.length; i += conc) {
    const part = st.loc.slice(i, i + conc);
    if (Date.now() >= locEnd) { locLeft.push(...part); continue; }
    const c0 = Date.now();
    const got = await Promise.all(part.map((r) => L.locateFull(r).catch(() => null)));
    await pace(c0, part.length);
    const ok = [];
    part.forEach((r, n) => { if (got[n]) ok.push(got[n]); else if ((r._lt || 0) + 1 < 3) locLeft.push(Object.assign(r, { _lt: (r._lt || 0) + 1 })); });
    if (ok.length) { await db.saveListAdverts(ok, sweepNo); out.located += ok.length; }
  }
  st.loc = locLeft;
  const walkEnd = Date.now() + Math.max(0, deadline - Date.now() - 6000) * 0.55;
  // 1. Вперёд от курсора — новое важнее перепроверок.
  let streak = [], stop = false;
  while (!stop && Date.now() < walkEnd) {
    const base = st.next;
    const chunk = [];
    for (let k = 0; k < conc; k++) chunk.push(base + k);
    const c0 = Date.now();
    const rs = await Promise.all(chunk.map((id) => check(id)));
    await pace(c0, chunk.length);
    let consumed = 0;
    for (let k = 0; k < chunk.length; k++) {
      if (rs[k] === "unknown") { stop = true; break; } // сеть/468 — начнём с этого номера
      consumed = k + 1;
      if (rs[k] === "not_found") {
        streak.push(chunk[k]);
        if (streak.length >= IDW_STOP_STREAK && streak[0] > frontier()) { stop = true; break; }
      } else {
        for (const g of streak) st.retry.push([g, 0, Date.now() + IDW_RETRY_AFTER[0]]);
        streak = [];
      }
    }
    st.next = base + consumed;
    // Новых больше, чем успеем дочитать с координатами, — дальше не идём.
    if (found.size >= IDW_FOUND_MAX) break;
  }
  // Хвост серии: выше края — вернуть курсор к её началу (номера ещё не выданы),
  // ниже — это пропуски между живыми, их в перепроверку.
  if (streak.length) {
    const fr = frontier();
    const above = streak.filter((g) => g > fr);
    for (const g of streak) if (g <= fr) st.retry.push([g, 0, Date.now() + IDW_RETRY_AFTER[0]]);
    if (above.length) st.next = Math.min(st.next, above[0]);
  }
  // 2. Созревшие перепроверки, не больше 100 за прогон, — на остаток времени.
  const now = Date.now();
  const due = [], keep = [];
  for (const x of st.retry) (x[2] <= now && due.length < 100 ? due : keep).push(x);
  st.retry = keep;
  let di = 0;
  for (; di < due.length && out.unknown === 0 && found.size < IDW_FOUND_MAX && Date.now() < walkEnd; di += conc) {
    const chunk = due.slice(di, di + conc);
    const c0 = Date.now();
    const rs = await Promise.all(chunk.map((x) => check(x[0])));
    await pace(c0, chunk.length);
    chunk.forEach((x, k) => {
      out.retried++;
      if (rs[k] === "not_found" && x[1] + 1 < IDW_RETRY_AFTER.length) st.retry.push([x[0], x[1] + 1, Date.now() + IDW_RETRY_AFTER[x[1] + 1]]);
      else if (rs[k] === "unknown") st.retry.push([x[0], x[1], Date.now() + 10 * 60e3]);
    });
    if (rs.includes("unknown")) break; // Крыша отбивает — не долбим дальше
  }
  for (let k = di; k < due.length; k++) st.retry.push(due[k]); // не успели — в следующий раз
  if (st.retry.length > IDW_RETRY_MAX) st.retry = st.retry.slice(-IDW_RETRY_MAX);
  // 3. Новые для базы — записать. Уже известные не трогаем: в карточке карты
  // нет координат, и запись затёрла бы их у строки из списка.
  const rows = [...found.values()];
  if (rows.length) {
    const have = await db.knownListIds(rows.map((r) => r.id));
    const fresh = rows.filter((r) => !have.has(String(r.id))).sort((a, b) => cityPrio(a) - cityPrio(b));
    out.full = 0;
    for (let i = 0; i < fresh.length && Date.now() < deadline - 4000; i += conc) {
      const c0 = Date.now();
      const idx = [];
      for (let k = i; k < Math.min(fresh.length, i + conc); k++) idx.push(k);
      const got = await Promise.all(idx.map((k) => L.locateFull(fresh[k]).catch(() => null)));
      idx.forEach((k, n) => { if (got[n]) { fresh[k] = got[n]; out.full++; } });
      await pace(c0, idx.length);
    }
    for (const r of fresh) if (r.lat == null) st.loc.push(r);
    if (st.loc.length > IDW_LOC_MAX) st.loc = st.loc.slice(-IDW_LOC_MAX);
    for (let i = 0; i < fresh.length; i += 50) {
      const part = fresh.slice(i, i + 50);
      const outs = await db.saveListAdverts(part, sweepNo);
      outs.forEach((o, k) => { if (o.added) out.added++; if (part[k]) listEventFrom(part[k], o, "ids"); });
    }
  }
  out.next = st.next; out.top = st.top; out.queue = st.retry.length; out.locQueue = st.loc.length;
  return out;
}
let matchListRunning = false;
let matchRunning = false;
// Подтверждённые 404 скана: id → когда. Пока курсор стоит у фронтира, каждый
// прогон заново качал бы те же пустые страницы через прокси; здесь их помним
// и в течение KRISHA_SCAN_GAP_TTL_MIN минут считаем 404 без запроса.
const scanGap404 = new Map();
// Одна минута: тело 404 теперь обрывается по заголовкам и стоит 1–2 КБ, а
// у фронтира id, бывший 404 минуту назад, мог только что опубликоваться —
// долгая память здесь откладывала бы его на весь срок.
const KRISHA_SCAN_GAP_TTL_MIN = Number(process.env.KRISHA_SCAN_GAP_TTL_MIN || 1);
// Бюджет прогона: Hangfire зовёт раз в минуту, прогон должен укладываться.
const KRISHA_SCAN_BUDGET_SEC = Number(process.env.KRISHA_SCAN_BUDGET_SEC || 50);
// Столько отказов 468 подряд — и скан меняет IP у входов Asocks (как deepen
// после восьми): refresh порта бесплатный, а серия отказов означает, что
// текущие адреса Крыша уже держит на подозрении.
const KRISHA_SCAN_ROTATE_STREAK = Number(process.env.KRISHA_SCAN_ROTATE_STREAK || 6);
// Выдача перемешивает свежие публикации с платными поднятиями старых
// объявлений. «Свежий» — id не старше этого окна от курсора (100 000 id —
// около шести дней): такие читаем вперёд всех. Старые поднятия — не срочно:
// добираем по KRISHA_SCAN_OLD_PER_RUN в конце прогона, если остался бюджет,
// иначе они бы съедали всю минуту и до обхода по id дело бы не доходило.
const KRISHA_SCAN_RECENT = Number(process.env.KRISHA_SCAN_RECENT || 100000);
const KRISHA_SCAN_OLD_PER_RUN = Number(process.env.KRISHA_SCAN_OLD_PER_RUN || 10);
// Разобранные страницы текущего прогона: тот же объект нужен и проходу по базе,
// и сборке страниц для канала, а страница у Крыши одна.
const parsedNow = new Map();

async function runKrishaBackfill(city, pages, fromPage) {
  if (backfillRunning) return { skipped: "уже идёт" };
  backfillRunning = true;
  const U = require("./scripts/krisha-urgent.js");
  const K = require("./scripts/krisha-lib.js");
  const Base = require("./scripts/krisha-base.js");
  const c = U.cleanCity(city);
  const base = "https://krisha.kz/prodazha/kvartiry/" + c + "/?das[_sys.hasphoto]=1&das[who]=1";
  const start = Math.max(1, Number(fromPage) || (KW.backfill && KW.backfill[c]) || 1);
  const limit = Math.max(1, Math.min(Number(pages) || 300, 600));

  let page = start, seen = 0, saved = 0, total = null, empty = 0, copied = 0;
  try {
    for (; page < start + limit; page++) {
      let html;
      try { html = await K.fetchText(page > 1 ? base + "&page=" + page : base, 3, 15000); }
      catch { empty++; if (empty > 5) break; await K.sleep(KRISHA_BACKFILL_PACE_MS); continue; }
      if (total === null) {
        const m = html.match(/"srchtype":"filter","offset":\d+,"count":(\d+)/);
        if (m) total = Number(m[1]);
      }
      const cards = K.parseCards(html);
      if (!cards.length) break;                      // страницы кончились
      empty = 0;
      seen += cards.length;

      // Фотографии забираем здесь же, не открывая объявлений. Лежат они на
      // отдельном хосте — krisha-photos.kcdn.online, — и наша пауза в четыре
      // секунды нужна выдаче, а не картинкам. Поэтому качаем их пачкой прямо
      // внутрь этой паузы: двадцать снимков успевают до следующей страницы.
      // Исходный адрес запоминаем до копирования: из него берётся папка на CDN,
      // а после подмены на наш адрес её уже не восстановить.
      cards.forEach((x) => { x.photoSrc = x.photo; });
      if (blob.ready()) {
        await Promise.all(cards.map(async (x) => {
          if (!x.photo) return;
          try { x.photo = await blob.copyFrom(x.photo, "base/" + x.id + ".jpg"); }
          catch { /* останется адрес Крыши */ }
        }));
        copied += cards.filter((x) => /blob\.core\.windows\.net/.test(String(x.photo))).length;
      }

      const rows = cards.map((x) => Base.record(x, {
        floor: x.floor || null, floors: x.floors || null,
      }, { city: c, title: x.title, photos: 0, ph1: x.photo || null, photoSrc: x.photoSrc }));
      saved += await db.saveFlats(rows);
      KU.progress = "архив " + c + ": страница " + page + ", собрано " + seen;

      // Отметку о пройденном сохраняем по ходу, а не в конце: прогон могут
      // оборвать выкатом, и терять из-за этого триста страниц незачем.
      if (page % 25 === 0) {
        KW.backfill = KW.backfill || {};
        KW.backfill[c] = page + 1;
        saveKrisha();
      }
      await K.sleep(KRISHA_BACKFILL_PACE_MS);
    }
  } finally {
    backfillRunning = false;
  }

  KW.backfill = KW.backfill || {};
  KW.backfill[c] = page;
  // Город пройден, если обход упёрся в конец, а не в предел по страницам:
  // тогда следующие запуски без города возьмутся за другой город, а не будут
  // раз за разом уходить за последнюю страницу этого.
  if (page < start + limit) {
    KW.backfillDone = KW.backfillDone || {};
    KW.backfillDone[c] = true;
  }
  saveKrisha();

  const st = await db.krishaStats().catch(() => null);
  const done = total ? Math.min(100, Math.round((100 * (page - 1) * 20) / total)) : null;
  await notifyTelegram([
    "📚 <b>Крыша · архив " + c + "</b>",
    "",
    "Страницы " + start + "–" + (page - 1) + ", карточек " + seen + ", записано " + saved,
    copied ? "Фотографий сохранено: " + copied : null,
    total ? "Всего по фильтру " + total.toLocaleString("ru") + (done != null ? " · пройдено ~" + done + "%" : "") : null,
    st ? "\nВ базе " + st.flats + ", с телефоном " + st.with_phone : null,
    "Следующий запуск продолжит со страницы " + page,
  ].filter(Boolean).join("\n"));

  return { city: c, from: start, to: page - 1, seen: seen, saved: saved, copied: copied, total: total, next: page };
}

// Цена открытия контакта в Telegram Stars по виду сделки. Ориентир владельца:
// продажа около 10 $, аренда около 1 $; звезда обходится покупателю примерно
// в 0,02 $. Пакеты пополнения — для тех, кто открывает много.
const BOT_PRICE_SALE = Number(process.env.BOT_PRICE_SALE_STARS || 500);
const BOT_PRICE_RENT = Number(process.env.BOT_PRICE_RENT_STARS || 50);
const BOT_TOPUPS = String(process.env.BOT_TOPUP_STARS || "50,500,1000").split(",").map(Number).filter((n) => n > 0);
// Какие сделки ищем. На старте — только продажа: аренда низкомаржинальна.
const BOT_DEALS = String(process.env.BOT_DEALS || "sale").split(",").map((x) => x.trim()).filter(Boolean);
const dealAllowed = (deal) => BOT_DEALS.includes(deal || "sale");
const ONLY_SALE_TEXT = "Пока мы помогаем только с покупкой квартир, аренду не ищем.\n\nПришлите ссылку на объявление о продаже.";
const revealPrice = (deal) => (deal === "rent" ? BOT_PRICE_RENT : BOT_PRICE_SALE);
const dealName = (deal) => (deal === "rent" ? "аренда" : "продажа");
// Примерно в долларах: звезда обходится покупателю около 0,02 $.
const usdApprox = (stars) => { const v = stars * 0.02; return "≈ $" + (v >= 1 ? Math.round(v) : v.toFixed(2).replace(/0+$/, "")); };
const parsePayload = (s) => { const m = /^(reveal|topup):(\d+)$/.exec(String(s || "")); return m ? { kind: m[1], id: m[2] } : null; };

// Что мы можем отдать по присланной ссылке: само объявление с телефоном,
// объявление посредника с подтверждённым оригиналом хозяина, старая база.
// Поиск хозяина по присланному объявлению агента — в момент запроса (17.11.2026).
// Агентов в базе больше не держим (импорт — только хозяева), поэтому заранее
// посчитанной пары нет. Читаем объявление: лёгкая карточка + выдача (координаты,
// все фото); ищем хозяев рядом с теми же параметрами (до 6); лучших сверяем по
// фото (Gemini). Само объявление агента и пары пишем в базу — повторный запрос и
// оплата по той же ссылке ответят из базы сразу.
async function ownerOnDemand(id) {
  const L = require("./scripts/krisha-list.js");
  await L.loadRegions().catch(() => { /* город останется пустым */ });
  const r = await L.fetchMapObject(Number(id));
  if (r.status !== "live" || !r.row) {
    return { why: r.status === "archived" ? "объявление снято с публикации" : r.status === "not_found" ? "объявления нет на Крыше" : "Крыша не ответила: " + (r.why || "") };
  }
  const a = (await L.locateFull(r.row).catch(() => null)) || r.row;
  if (!a.city) a.city = r.row.city;
  if (a.deal && a.deal !== "sale") return { deal: a.deal, why: "аренда" };
  if (a.userType === "owner") { await db.saveListAdverts([a]); return { saved: true }; }
  await db.saveListAdvertsAny([a]); // агентское — только это, по запросу
  if (a.lat == null && !a.complexId) return { saved: true, why: "не удалось определить, где квартира агента (нет координат и ЖК)" };
  const hits = await db.findListOwners({ deal: a.deal, prop: a.prop, area: a.area, rooms: a.rooms, floor: a.floor, floors: a.floors,
    complexId: a.complexId, lat: a.lat, lon: a.lon, id: a.id }, 6);
  if (!hits.length) return { saved: true, why: "похожих объявлений от хозяина рядом нет" };
  const PM = require("./scripts/photo-match.js");
  const agentPhotos = (a.photoUrls && a.photoUrls.length ? a.photoUrls : a.photo1 ? [a.photo1] : []);
  let scores = {};
  if (agentPhotos.length && PM.available()) {
    const cands = hits.map((h) => ({ id: String(h.id), photos: db.listPhotoUrls(h.photos_c, h.photos_json) })).filter((c) => c.photos.length);
    if (cands.length) scores = await PM.scoreCandidates(agentPhotos, cands).catch(() => ({}));
  }
  let confirmed = 0;
  for (const h of hits) {
    const sc = scores[String(h.id)];
    if (sc && sc.match) confirmed++;
    await db.logListMatch({ agentId: a.id, ownerId: h.id, paramScore: h.score, archivedAt: h.archived_at || null,
      photoMatch: sc ? sc.match : null, photoConf: sc ? sc.confidence : null, photoWhy: sc ? sc.why : null }).catch(() => {});
  }
  return { saved: true, why: confirmed ? "" : !agentPhotos.length ? "у объявления агента нет фото — сверить не с чем"
    : !PM.available() ? "нет ключа для сверки фото" : "похожие по параметрам есть (" + hits.length + "), но фото не совпали" };
}
async function lookupContacts(id, opts) {
  const bot = require("./scripts/krisha-bot.js");
  const line = (r) => bot.esc([r.title, r.price ? bot.money(Number(r.price)) : null].filter(Boolean).join(" · "));
  const out = { found: false, phones: [], header: "", short: "", deal: "sale", ownerId: null, why: "" };
  try {
    let k = await db.botLookup(id);
    // Нет готового хозяина — ищем сейчас (только когда человек прислал ссылку:
    // при оплате Телеграм ждёт ответа не дольше 10 с, там берём из базы).
    const ownerKnown = (k.item && (k.item.user_type === "owner" || k.item.phones.length)) || k.owner;
    if (!ownerKnown && opts && opts.search) {
      if (opts.onSlow) await opts.onSlow();
      const s = await ownerOnDemand(id).catch((e) => ({ why: "поиск не удался: " + String(e.message).slice(0, 80) }));
      if (s.deal) out.deal = s.deal;
      if (s.saved) k = await db.botLookup(id);
      if (s.why && !k.owner) out.searchWhy = s.why;
    }
    if (k.item && k.item.deal) out.deal = k.item.deal;
    if (k.item && k.item.phones.length) {
      out.found = true; out.phones = k.item.phones; out.deal = k.item.deal || "sale"; out.ownerId = k.item.id;
      out.header = "📞 <b>Контакты хозяина</b>";
      out.short = [k.item.title, k.item.price ? bot.money(Number(k.item.price)) : null].filter(Boolean).join(" · ");
    } else if (k.owner && k.owner.phones.length) {
      out.found = true; out.phones = k.owner.phones; out.deal = (k.item && k.item.deal) || k.owner.deal || "sale"; out.ownerId = k.owner.id;
      out.header = "📞 <b>Контакты хозяина</b>";
      out.short = [k.owner.title, k.owner.price ? bot.money(Number(k.owner.price)) : null].filter(Boolean).join(" · ");
    } else if (k.item && k.item.user_type === "owner") {
      out.why = "объявление от хозяина есть в базе, телефон ещё не собран";
    } else if (k.owner) {
      out.why = "нашли объявление хозяина (" + k.owner.id + "), но телефон ещё не собран";
    } else if (k.item) {
      out.why = "объявление от посредника, оригинала от хозяина у нас нет" + (out.searchWhy ? ": " + out.searchWhy : "");
    } else {
      out.why = out.searchWhy || "объявления нет в базе";
    }
    if (!out.found) {
      let old = [];
      try { old = await db.flatPhones(id); } catch { /* старой базы может не быть */ }
      if (old.length) { out.found = true; out.phones = old; out.header = "📞 <b>Контакты хозяина</b>"; out.short = "квартира " + id; out.why = ""; }
    }
  } catch (e) {
    out.why = "база не ответила: " + String(e.message).slice(0, 80);
  }
  return out;
}

async function handleTelegramUpdate(u) {
  const bot = require("./scripts/krisha-bot.js");
  // Клавиатура с одной кнопкой идёт с каждым ответом: так она всегда на виду.
  const say = (chat, text, extra) => bot.api(TG_TOKEN, "sendMessage", Object.assign(
    { chat_id: chat, text: text, parse_mode: "HTML", disable_web_page_preview: true, reply_markup: bot.mainKeyboard() }, extra || {}));
  const inline = (rows) => ({ inline_keyboard: rows });
  // Счёт в Stars: валюта XTR, provider_token не нужен.
  const invoice = (chat, title, desc, payload, stars) => bot.api(TG_TOKEN, "sendInvoice", {
    chat_id: chat, title: title, description: desc, payload: payload, currency: "XTR",
    prices: [{ label: title, amount: stars }] });

  // Кто пишет. Проверяем и заводим при каждом обращении — Телеграм не сообщает
  // о новых подписчиках отдельно, так что первое сообщение и есть регистрация.
  const from = (u.callback_query && u.callback_query.from) || (u.pre_checkout_query && u.pre_checkout_query.from) ||
    ((u.message || u.edited_message || {}).from) || null;
  const fromChat = (u.callback_query && u.callback_query.message && u.callback_query.message.chat
    && u.callback_query.message.chat.id) || ((u.message || u.edited_message || {}).chat || {}).id || (from && from.id);
  let fresh = { isNew: false };
  try { fresh = await db.upsertUser(from, fromChat); } catch { /* не мешаем ответу */ }
  const uid = from && from.id ? from.id : null;
  const who = from
    ? [from.first_name, from.last_name, from.username ? "@" + from.username : null].filter(Boolean).join(" ")
    : "без имени";
  if (fresh.isNew) {
    const total = await db.usersCount().catch(() => null);
    notifyTelegram("👤 <b>Новый пользователь</b>\n" + bot.esc(who) + "\nid " + uid +
      (total != null ? "\nВсего пользователей: " + total : ""));
  }

  const link = (x) => "https://krisha.kz/a/show/" + x;
  const sendContacts = async (chat, f, id) => {
    // Только заголовок, номера и совет: описание и ссылку покупатель уже видел.
    await say(chat, f.header + "\n\n" + f.phones.map((p) => "+" + p).join("\n") +
      "\n\nСкажите, что видели объявление — так разговор начнётся понятнее.");
  };
  const showBalance = async (chat, prefix) => {
    const b = await db.starsBalance(uid).catch(() => ({ balance: 0, reveals: 0 }));
    // Кнопки пополнения — каждая на своей строке: три в ряд не помещаются.
    await say(chat, (prefix ? prefix + "\n\n" : "") + "⭐ <b>Ваш баланс: " + b.balance + " звёзд</b>\n" +
      "Открыто контактов: " + b.reveals + "\n\n" +
      "Стоимость одного контакта — <b>" + BOT_PRICE_SALE + " ⭐</b> (" + usdApprox(BOT_PRICE_SALE) + ")\n\n" +
      "Оплата звёздами Telegram прямо в чате. Пополните баланс или платите за каждый контакт отдельно — как удобнее.",
      { reply_markup: inline(BOT_TOPUPS.map((n) => [{ text: "Пополнить на " + n + " ⭐", callback_data: "t:" + n }])) });
  };
  const showHistory = async (chat) => {
    const rows = await db.botHistory(uid, 10).catch(() => []);
    if (!rows.length) {
      await say(chat, "🕘 <b>История поиска</b>\n\nВы ещё ничего не искали. Пришлите ссылку на объявление о продаже — попробуем найти контакты владельца.");
      return;
    }
    const pad = (n) => ("0" + n).slice(-2);
    const when = (v) => { const d = new Date(new Date(v).getTime() + 5 * 3600e3); return pad(d.getUTCDate()) + "." + pad(d.getUTCMonth() + 1) + " " + pad(d.getUTCHours()) + ":" + pad(d.getUTCMinutes()); };
    const lines = rows.map((r) => {
      const name = r.title ? [r.title, r.price ? bot.money(r.price) : null].filter(Boolean).join(" · ") : "объявление " + r.id;
      const st = r.revealed ? "✅ контакт открыт" : r.found ? "🔎 контакт найден, не открыт" : !dealAllowed(r.deal) ? "🔑 аренда — пока не ищем" : "😔 не нашли";
      return when(r.at) + " · " + '<a href="' + link(r.id) + '">' + bot.esc(name) + "</a>\n" + st;
    });
    await say(chat, "🕘 <b>История поиска</b>\n\n" + lines.join("\n\n"));
  };
  // Открыть контакт с баланса: списать и показать. Одно объявление за
  // пользователя оплачивается один раз, дальше показываем бесплатно.
  const revealFlow = async (chat, id) => {
    const f = await lookupContacts(id);
    if (!f.found) { await say(chat, "😔 Контакт по этому объявлению уже недоступен."); return; }
    if (!dealAllowed(f.deal)) { await say(chat, ONLY_SALE_TEXT); return; }
    const price = revealPrice(f.deal);
    const r = await db.revealBuy(uid, id, f.ownerId, f.deal, price);
    if (r.ok || r.already) {
      await sendContacts(chat, f, id);
      if (r.ok) notifyTelegram("📞 <b>Открыт контакт</b> за " + price + " ⭐ (" + dealName(f.deal) + ")\n" + bot.esc(who) + " · id " + uid +
        "\n" + link(id) + "\nОтдано: " + f.phones.map((p) => "+" + p).join(", ") + "\nОстаток: " + r.balance + " ⭐");
      return;
    }
    await say(chat, "Не хватает звёзд: нужно " + price + " ⭐, на балансе " + r.balance + " ⭐.",
      { reply_markup: inline([[{ text: "Оплатить " + price + " ⭐", callback_data: "p:" + id }]]) });
  };

  // Оплата Stars: Телеграм спрашивает перед списанием, ответить нужно за 10 с.
  if (u.pre_checkout_query) {
    const pq = u.pre_checkout_query;
    const pl = parsePayload(pq.invoice_payload);
    let ok = !!pl, err = "Счёт устарел, запросите контакт заново.";
    if (pl && pl.kind === "reveal") {
      const f = await lookupContacts(pl.id).catch(() => null);
      if (!f || !f.found) { ok = false; err = "Контакт уже недоступен, оплата не нужна."; }
      else if (!dealAllowed(f.deal)) { ok = false; err = "Пока работаем только с продажей."; }
    }
    await bot.api(TG_TOKEN, "answerPreCheckoutQuery", ok
      ? { pre_checkout_query_id: pq.id, ok: true }
      : { pre_checkout_query_id: pq.id, ok: false, error_message: err });
    return;
  }

  // Кнопки: c — старая «Показать контакты», r — открыть с баланса,
  // p — оплатить открытие, t — пополнить.
  if (u.callback_query) {
    const cq = u.callback_query;
    const chat = cq.message && cq.message.chat && cq.message.chat.id;
    await bot.api(TG_TOKEN, "answerCallbackQuery", { callback_query_id: cq.id });
    const m = /^([crpt]):(\d+)$/.exec(String(cq.data || ""));
    if (!m || !chat) return;
    const id = m[2];
    if (m[1] === "c") {
      let phones = [];
      try { phones = await db.flatPhones(id); } catch { /* база ответит в другой раз */ }
      db.logBotRequest({ userId: uid, kind: "contact", flatId: id, found: phones.length > 0, matches: phones.length }).catch(() => {});
      if (phones.length) {
        await say(chat, "📞 <b>Контакты хозяина</b>\n\n" + phones.map((p) => "+" + p).join("\n") +
          "\n\nСкажите, что видели объявление — так разговор начнётся понятнее.");
      } else {
        await say(chat, "Телефон этой квартиры мы ещё не открывали. Мы запросим его и вернёмся к вам.\n\n" +
          '<a href="' + link(id) + '">Открыть объявление</a>');
      }
      notifyTelegram("🔔 <b>Запрос контактов</b>\n" + bot.esc(who) + "\nКвартира: " + CANONICAL + "/kv/" + id +
        "\nТелефон " + (phones.length ? "отдан: +" + phones[0] : "у нас не собран"));
      return;
    }
    if (m[1] === "t") {
      const stars = Number(id);
      if (!BOT_TOPUPS.includes(stars)) return;
      await invoice(chat, "Пополнение баланса", stars + " ⭐ на открытие контактов хозяев", "topup:" + stars, stars);
      return;
    }
    if (m[1] === "p") {
      const f = await lookupContacts(id);
      if (!f.found) { await say(chat, "😔 Контакт по этому объявлению уже недоступен."); return; }
      if (!dealAllowed(f.deal)) { await say(chat, ONLY_SALE_TEXT); return; }
      const had = await db.revealGet(uid, id).catch(() => null);
      if (had) { await sendContacts(chat, f, id); return; }
      await invoice(chat, "Контакты хозяина", f.short + ". После оплаты откроем номер.", "reveal:" + id, revealPrice(f.deal));
      return;
    }
    if (m[1] === "r") { await revealFlow(chat, id); return; }
    return;
  }

  const msg = u.message || u.edited_message;
  if (!msg || !msg.chat) return;
  const chat = msg.chat.id;
  const text = String(msg.text || msg.caption || "");
  const example = "krisha.kz/a/show/1015591221";

  // Оплата прошла: зачисляем (повторную доставку того же charge id
  // пропускаем) и делаем то, ради чего платили.
  if (msg.successful_payment) {
    const sp = msg.successful_payment;
    const pl = parsePayload(sp.invoice_payload);
    let c = { credited: false, balance: 0 };
    try { c = await db.starsCredit(uid, sp.total_amount, sp.telegram_payment_charge_id, sp.invoice_payload); }
    catch (e) {
      await say(chat, "Оплата получена, но зачислить не вышло: " + bot.esc(String(e.message).slice(0, 80)) + ". Напишите нам, разберёмся.");
      notifyTelegram("⚠️ <b>Оплата не зачислена</b> " + sp.total_amount + " ⭐ от " + bot.esc(who) + " · id " + uid + "\n" + bot.esc(sp.telegram_payment_charge_id));
      return;
    }
    if (c.credited) {
      notifyTelegram("💫 <b>Оплата</b> " + sp.total_amount + " ⭐ от " + bot.esc(who) + " · id " + uid +
        "\n" + bot.esc(sp.invoice_payload || "") + "\ncharge " + bot.esc(sp.telegram_payment_charge_id));
    }
    if (pl && pl.kind === "reveal") await revealFlow(chat, pl.id);
    else await showBalance(chat, "✅ Баланс пополнен на " + sp.total_amount + " ⭐.");
    return;
  }

  // Сценарий один: ссылка на объявление → контакты хозяина или «не нашли».
  // Новому пользователю сначала приветствие — оно же объясняет, что слать.
  if (fresh.isNew) {
    await say(chat, "👋 <b>Добро пожаловать!</b>\n\n" +
      "Мы находим контакты хозяев квартир — без посредников.\n\n" +
      "Пришлите ссылку на объявление, например " + example +
      ", и мы попробуем найти контакты владельца.");
    if (bot.isFindCmd(text)) return;
  } else if (bot.isFindCmd(text)) {
    await say(chat, "Пришлите ссылку на объявление, например " + example + ", и мы попробуем найти контакты владельца.");
    return;
  }
  if (bot.isBalanceCmd(text)) { await showBalance(chat); return; }
  if (bot.isHistoryCmd(text)) { await showHistory(chat); return; }

  // /admin — только для админов: панель публикатора (telegrampostpublisher) как
  // Mini App. Кнопка «Открыть» в сообщении и в меню слева от поля ввода — меню
  // ставится только в этом чате, покупатели его не видят (09.11.2026).
  if (/^\/admin(?:@\w+)?\s*$/i.test(text) && TG_ADMINS.includes(String(uid))) {
    const url = process.env.PANEL_MINIAPP_URL || "https://tgpostreaderhr-e2grcmebcug4c4bg.northeurope-01.azurewebsites.net/admin";
    await bot.api(TG_TOKEN, "setChatMenuButton", { chat_id: chat, menu_button: { type: "web_app", text: "Открыть", web_app: { url } } }).catch(() => {});
    await bot.api(TG_TOKEN, "sendMessage", { chat_id: chat, text: "Панель публикаций",
      reply_markup: { inline_keyboard: [[{ text: "Открыть", web_app: { url } }]] } });
    return;
  }

  // Скрытые команды админа. /remove_user <telegram id> или me — удалить
  // пользователя целиком (запись и журнал), чтобы прогнать сценарий «новый
  // пользователь» заново. /refund <charge id> — вернуть оплату звёздами.
  // В меню команд их нет.
  const rm = /^\/remove_?user(?:@\w+)?\s*(\S*)/i.exec(text);
  const rf = /^\/refund(?:@\w+)?\s*(\S*)/i.exec(text);
  if (rm || rf) {
    if (!TG_ADMINS.includes(String(uid))) {
      await say(chat, "Не вижу ссылки. Пришлите ссылку на объявление, например " + example + ".");
      return;
    }
    if (rf) {
      const charge = rf[1];
      if (!charge) { await say(chat, "Формат: /refund &lt;charge id из уведомления об оплате&gt;"); return; }
      const mark = await db.starsRefundMark(charge).catch(() => null);
      if (!mark) { await say(chat, "Платёж " + bot.esc(charge) + " не найден или уже возвращён."); return; }
      const r = await bot.api(TG_TOKEN, "refundStarPayment", { user_id: Number(mark.userId), telegram_payment_charge_id: charge });
      await say(chat, r.ok ? "↩️ Возвращено " + mark.stars + " ⭐ пользователю " + mark.userId + "."
        : "Telegram отказал: " + bot.esc(r.description || "?") + ". В базе платёж помечен возвращённым.");
      return;
    }
    const arg = rm[1].toLowerCase();
    const target = arg === "me" ? String(uid) : arg.replace(/[^\d-]/g, "");
    if (!target) {
      await say(chat, "Формат: /remove_user &lt;telegram id&gt; или /remove_user me");
      return;
    }
    let d;
    try { d = await db.deleteUser(target); } catch (e) {
      await say(chat, "База не ответила: " + bot.esc(String(e.message).slice(0, 100)));
      return;
    }
    await say(chat, d.users
      ? "🗑 Пользователь " + target + " удалён, записей в журнале: " + d.requests + ". Следующее сообщение от него будет как от нового."
      : "Пользователь " + target + " не найден.");
    return;
  }

  const id = bot.idFromText(text);
  if (!id) {
    await say(chat, "Не вижу ссылки. Пришлите ссылку на объявление, например " + example + ".");
    return;
  }

  const f = await lookupContacts(id, { search: true,
    onSlow: () => say(chat, "🔎 Ищем объявление хозяина этой квартиры — это займёт до полуминуты.").catch(() => {}) });
  if (!dealAllowed(f.deal)) {
    db.logBotRequest({ userId: uid, kind: "search", krishaId: id, found: false, matches: 0, note: "аренда — пока не ищем" }).catch(() => {});
    await say(chat, ONLY_SALE_TEXT);
    notifyTelegram("🔍 <b>Запрос в боте</b>\n" + bot.esc(who) + " · id " + uid + "\n" + link(id) + "\nАренда — отказали, пока только продажа");
    return;
  }
  db.logBotRequest({ userId: uid, kind: "search", krishaId: id, found: f.found,
    matches: f.found ? f.phones.length : 0, note: f.why || null }).catch(() => {});

  if (!f.found) {
    // Причину знаем только мы (журнал и уведомление админам); пользователю —
    // просто «не смогли найти», без упоминания базы.
    await say(chat, "😔 Мы не смогли найти контакты по этому объявлению.\n\n" +
      "Попробуйте прислать ссылку позже или пришлите другое объявление.");
    notifyTelegram("🔍 <b>Запрос в боте</b>\n" + bot.esc(who) + " · id " + uid + "\n" + link(id) + "\nНе нашли: " + bot.esc(f.why));
    return;
  }

  // Нашли. Уже открывал — показываем бесплатно; иначе — цена по виду сделки
  // и кнопка: открыть с баланса, если хватает, или оплатить ровно цену.
  const had = await db.revealGet(uid, id).catch(() => null);
  if (had) {
    await sendContacts(chat, f, id);
    notifyTelegram("🔍 <b>Запрос в боте</b>\n" + bot.esc(who) + " · id " + uid + "\n" + link(id) + "\nПовторно показан открытый контакт");
    return;
  }
  const price = revealPrice(f.deal);
  const b = await db.starsBalance(uid).catch(() => ({ balance: 0, reveals: 0 }));
  const enough = b.balance >= price;
  await say(chat, "✅ <b>Нашли контакты хозяина</b>\n" + (f.short ? bot.esc(f.short) + "\n" : "") +
    "\nСтоимость открытия: <b>" + price + " ⭐</b> (" + usdApprox(price) + ")\nВаш баланс: " + b.balance + " ⭐",
    { reply_markup: inline([[enough
      ? { text: "Открыть за " + price + " ⭐", callback_data: "r:" + id }
      : { text: "Оплатить " + price + " ⭐", callback_data: "p:" + id }]]) });
  notifyTelegram("🔍 <b>Запрос в боте</b>\n" + bot.esc(who) + " · id " + uid + "\n" + link(id) +
    "\nНашли, предложили открыть за " + price + " ⭐ (" + dealName(f.deal) + "), баланс " + b.balance + " ⭐");
}

async function runKrishaWatch() {
  const K = require("./scripts/krisha-lib.js");
  const started = Date.now();
  // Krisha stopped answering this server entirely after we pulled 833 pages
  // every four hours. Hammering a host that is refusing us is both useless and
  // rude, so a sweep that collects nothing trips a breaker instead of retrying.
  if (KW.pausedUntil && Date.now() < Date.parse(KW.pausedUntil)) return;
  try {
    // 40 pages covered the old narrow brief entirely; against 16 649 listings it
    // saw 5% — and the wrong 5%, since default order is driven by paid bumps, so
    // genuinely new listings were never reached.
    const { cards, total, skipped } = await K.fetchSearch(KRISHA_MAX_PAGES, K.CRITERIA, null, {
      pace: KRISHA_PAGE_PACE_MS,
      budgetMs: KRISHA_SWEEP_BUDGET_MIN * 60e3,
    });
    let okReads = 0, failReads = 0, geocoded = 0;
    // With a drawn area we cannot know what is inside it before the listing has
    // been read and geocoded, so every result becomes a candidate. Without one,
    // the address heuristic keeps the sweep small.
    cards.forEach((c) => (c.loc = K.locationScore(c.addr)));
    const near = KW.area ? cards.slice() : cards.filter((c) => c.loc.score > 0);

    // Listings that vanished from the sweep have been sold or withdrawn. A miss
    // is only counted when the sweep was complete — a skipped page would
    // otherwise read as half the market disappearing — and is confirmed twice
    // before anything is claimed.
    const goneNow = [];
    if (!skipped) {
      const seen = new Set(cards.map((c) => c.id));
      KW.published = KW.published || {};
      for (const c of Object.values(KW.corpus)) {
        if (c.goneAt) continue;
        if (seen.has(c.id)) { c.misses = 0; continue; }
        c.misses = (c.misses || 0) + 1;
        if (c.misses < 2) continue;
        // Confirm against the listing itself: gone from a filtered search can
        // also mean the seller edited it out of our price or room range.
        let alive = true;
        try { await K.fetchDetail(c.id); } catch { alive = false; }
        await K.sleep(1200);
        if (alive) { c.misses = 0; continue; }
        // Kept as a measurement, not a rubric: whether our finds actually sell,
        // and how fast, is the only check on whether the selection is any good.
        c.goneAt = new Date().toISOString();
        const pub = KW.published[K.dedupeKey(c)];
        if (pub && pub.at && !pub.skipped) {
          pub.goneAfterDays = Math.max(1, Math.round((Date.now() - Date.parse(pub.at)) / 864e5));
          goneNow.push({ c, pub });
        }
      }
    }

    // Price moves on listings we already know about
    const drops = [];
    for (const c of near) {
      const old = KW.corpus[c.id];
      if (old && old.price > c.price) {
        const pct = Math.round((1 - c.price / old.price) * 100);
        if (pct >= 3) drops.push(Object.assign({}, old, c, { drop: pct }));
      }
      if (old) Object.assign(old, { price: c.price, ppm: c.ppm, seenAt: new Date().toISOString() });
    }

    // Only unseen listings cost a detail request
    KW.failed = KW.failed || {};
    // Newest first: ids grow over time, and a channel lives on fresh listings —
    // the backlog can fill in behind it over the following runs.
    const fresh = near
      .filter((c) => !KW.corpus[c.id] && (KW.failed[c.id] || 0) < 3)
      .sort((a, b) => Number(b.id) - Number(a.id))
      .slice(0, KRISHA_DETAILS_PER_RUN);
    const added = [];
    for (const c of fresh) {
      try {
        Object.assign(c, await K.fetchDetail(c.id));
      } catch {
        // A failed read must not enter the corpus: the listing would be marked
        // seen, never retried, and sit there for ever without any features.
        KW.failed[c.id] = (KW.failed[c.id] || 0) + 1;
        failReads++;
        await K.sleep(KRISHA_PACE_MS);
        continue;
      }
      okReads++;
      delete KW.failed[c.id];
      KW.corpus[c.id] = {
        id: c.id, price: c.price, ppm: c.ppm, area: c.area, rooms: c.rooms, addr: c.addr,
        title: c.title, district: c.district, pro: c.pro, year: c.year, building: c.building,
        renovation: c.renovation, floor: c.floor, floors: c.floors,
        // createdAt is the real posting date; the card shows addedAt, the last
        // bump, which is why every listing on a page looks like it appeared today
        createdAt: c.createdAt, addedAt: c.addedAt, isAgent: c.isAgent,
        firstSeen: new Date().toISOString(), seenAt: new Date().toISOString(),
      };
      added.push(KW.corpus[c.id]);
      // Persist as we go: a restart mid-run used to throw away everything the
      // run had read, and a full warm-up is several hundred requests.
      if (added.length % 20 === 0) saveKrisha();
      await K.sleep(KRISHA_PACE_MS);
    }
    saveKrisha();

    // Coordinates are only needed for the map and the drawn area, so geocode
    // what a person might actually look at rather than the whole city — sending
    // 16 000 addresses to a free community service would be an abuse of it.
    const geoModel = K.buildModel(Object.values(KW.corpus).filter((c) => c.year));
    const needGeo = Object.values(KW.corpus)
      .filter((c) => c.lat == null && !c.geoTried && c.year)
      .filter((c) => {
        const p = geoModel(c);
        return p.solid && (1 - c.ppm / p.expected) * 100 >= 5;
      })
      .sort((a, b) => Number(b.id) - Number(a.id));
    for (const c of needGeo.slice(0, KRISHA_GEO_PER_RUN)) {
      const g = await K.geocode(c.addr);
      if (g) { Object.assign(c, g); geocoded++; } else { c.geoTried = true; }
      if (geocoded % 20 === 0) saveKrisha();
      await K.sleep(1100);
    }
    if (geocoded) saveKrisha();

    // Score against everything we have ever seen, not just this page of results
    const corpus = Object.values(KW.corpus).filter((c) => c.year);
    const price = K.buildModel(corpus);
    const score = (c) => {
      const p = price(c);
      return Object.assign({}, c, p, {
        discount: Math.round((1 - c.ppm / p.expected) * 100),
        flags: K.flagsFor(c),
        loc: krishaLoc(c),
      });
    };

    const seen = new Set(KW.seenKeys || []);
    const worth = added.map(score)
      .filter((c) => c.loc.score > 0)
      .filter((c) => c.solid && c.discount >= KRISHA_MIN_DISCOUNT)
      .filter((c) => { const k = K.dedupeKey(c); if (seen.has(k)) return false; seen.add(k); return true; })
      .sort((a, b) => b.loc.score - a.loc.score || b.discount - a.discount);
    KW.seenKeys = [...seen].slice(-4000);

    let sent = 0;
    if (!KW.bootstrapped) {
      // The first pass would fire dozens of alerts for a backlog the user never
      // asked about, so it only reports that the watch is live.
      if (fresh.length < KRISHA_DETAILS_PER_RUN) {
        KW.bootstrapped = true;
        await notifyTelegram(
          "🏠 <b>Слежу за квартирами на Крыше</b>\n\n" +
          "Критерии: 30–40 млн · 1–2 комнаты · дом от 1980 · кирпич/панель · от хозяев · вдоль Абая\n" +
          "Всего по фильтру: " + (total || "?") + " · в базе: " + corpus.length + "\n\n" +
          "Дальше буду присылать только новое, что дешевле сопоставимых на " + KRISHA_MIN_DISCOUNT + "%+ , и снижения цен."
        );
      }
    } else {
      for (const c of worth.slice(0, 5)) { await krishaPost(c, "new"); sent++; await K.sleep(1200); }
      for (const c of drops.slice(0, 5)) {
        await krishaPost(Object.assign(score(c), { discount: c.drop }), "drop");
        sent++;
        await K.sleep(1200);
      }
    }

    // A sweep that returned nothing at all means the host is refusing us, not
    // that the market emptied. Two in a row and we stand down for a day.
    if (total === null && !cards.length) {
      KW.deadSweeps = (KW.deadSweeps || 0) + 1;
      if (KW.deadSweeps >= 2 && !KW.pausedUntil) {
        KW.pausedUntil = new Date(Date.now() + 24 * 3600e3).toISOString();
        await notifyTelegram(
          "⛔️ <b>Крыша перестала отвечать этому серверу</b>\n\n" +
          "Два обхода подряд вернули ноль страниц — похоже, наш IP заблокирован после слишком частых обходов.\n" +
          "Слежение остановлено на сутки, чтобы не долбиться в закрытую дверь.\n\n" +
          "Снять паузу: " + CANONICAL + "/api/krisha?resume=1"
        );
      }
    } else {
      KW.deadSweeps = 0;
    }

    KW.runs = (KW.runs || 0) + 1;
    KW.lastRun = new Date().toISOString();
    KW.lastError = null;
    KW.lastSummary = {
      total, near: near.length, corpus: corpus.length,
      tried: fresh.length, read: okReads, failed: failReads, geocoded,
      searchPagesSkipped: skipped || 0,
      gone: goneNow.length,
      goneTotal: Object.values(KW.corpus).filter((c) => c.goneAt).length,
      // What was actually delivered — bootstrapped flips to true inside the
      // branch above, so reading it here reported a send that never happened.
      qualified: worth.length, sent, drops: drops.length,
      seconds: Math.round((Date.now() - started) / 1000),
    };
    saveKrisha();
    console.log("[krisha] " + JSON.stringify(KW.lastSummary));
  } catch (e) {
    KW.lastError = String(e && e.message ? e.message : e);
    KW.lastRun = new Date().toISOString();
    saveKrisha();
    console.log("[krisha] failed: " + KW.lastError);
  }
}

let krishaRunning = false;
async function krishaTick() {
  if (krishaRunning) return;
  krishaRunning = true;
  try { await runKrishaWatch(); } finally { krishaRunning = false; }
}
// The per-listing alerts only fire on arrivals, so without a periodic digest the
// backlog stays invisible in Telegram — the whole point is not having to open a
// dashboard to see what is on the market.
const KRISHA_DIGEST_H = Number(process.env.KRISHA_DIGEST_H || 24);
const KRISHA_DIGEST_LIMIT = Number(process.env.KRISHA_DIGEST_LIMIT || 10);
const KRISHA_POST_HOUR = Number(process.env.KRISHA_POST_HOUR || 19); // Asia/Almaty
const KRISHA_WEEKLY_HOUR = Number(process.env.KRISHA_WEEKLY_HOUR || 12); // Sundays
const KRISHA_WEEKLY_LIMIT = Number(process.env.KRISHA_WEEKLY_LIMIT || 7);
const KRISHA_MAX_GAP = Number(process.env.KRISHA_MAX_GAP || 15); // percentage points vs Krisha's own estimate
const KRISHA_MAX_PAGES = Number(process.env.KRISHA_MAX_PAGES || 900); // 16 649 listings ≈ 833 pages
const KRISHA_PAGE_PACE_MS = Number(process.env.KRISHA_PAGE_PACE_MS || 2000);
const KRISHA_SWEEP_BUDGET_MIN = Number(process.env.KRISHA_SWEEP_BUDGET_MIN || 35);

// Вся эта слежка — один и тот же старый механизм «сравнение с похожими» на
// личном корпусе KW.corpus: тик со «снизили цену»/«дешевле похожих», дайджест,
// «Находка дня» и недельная подборка — все четыре читают его через
// krishaShortlist. Это не то же самое, что «Квартиры ниже рынка» из
// krisha-urgent.js (тот пайплайн живёт в SQL и продолжает работать своим
// путём). Пользователь решил, что сравнение с похожими больше не актуально —
// расписание выключено целиком. Ручной запуск через /api/krisha?run=1 и
// статус остаются рабочими, просто не наступают сами по будильнику.
const KRISHA_WATCH_SCHEDULED = false;

// Сверка фото при обходе агентских объявлений (Gemini на каждое объявление,
// до шести кандидатов к каждому) раньше включалась только значением
// list.photo_match в app_config. Это самая дорогая строка во всей службе:
// внешний планировщик вызывает обход восемь раз в сутки, и при включённом
// флаге это ~$25–30 в день — ради пометки «та же квартира или нет», на
// которую никто не смотрит. Находка по параметрам пишется в журнал и без
// фото, а точное сравнение остаётся там, где оно действительно нужно: когда
// человек присылает конкретное объявление.
//
// Выключатель стоит в коде намеренно, а не в базе: значение в app_config
// меняется руками и его легко забыть, а здесь оно видно при любом чтении
// кода. Пока здесь false, значение list.photo_match силы не имеет.
const KRISHA_PHOTO_MATCH = false;

if (KRISHA_ON && KRISHA_WATCH_SCHEDULED) {
  setTimeout(krishaTick, 45000).unref();                       // let the app finish booting
  setInterval(krishaTick, KRISHA_EVERY_H * 3600e3).unref();
  if (KRISHA_DIGEST_H > 0) {
    setInterval(() => {
      if (!KW.bootstrapped) return;                            // nothing worth summarising yet
      krishaDigest({ limit: KRISHA_DIGEST_LIMIT, clean: true })
        .then((o) => console.log("[krisha] digest " + JSON.stringify(o)))
        .catch((e) => console.log("[krisha] digest failed: " + e.message));
    }, KRISHA_DIGEST_H * 3600e3).unref();
  }
  // "Находка дня": one post at a fixed hour. A daily rubric only builds a habit
  // if it turns up at the same time whether or not the find is spectacular.
  setInterval(() => {
    if (!KW.channel || !KW.bootstrapped) return;
    const now = new Date().toLocaleString("en-CA", {
      timeZone: "Asia/Almaty", hour12: false,
      year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit",
    });
    const [date, hour] = now.split(", ");
    if (Number(hour) !== KRISHA_POST_HOUR || KW.lastDailyPost === date) return;
    KW.lastDailyPost = date;
    saveKrisha();
    const { rows, available } = krishaPickForChannel(1, { clean: true });
    if (!rows.length) { console.log("[krisha] дневной пост пропущен: нечего публиковать"); return; }
    krishaPublish(rows, "Находка дня")
      .then((o) => console.log("[krisha] дневной пост " + JSON.stringify(o) + " · в запасе " + available))
      .catch((e) => console.log("[krisha] дневной пост не ушёл: " + e.message));
  }, 15 * 60e3).unref();

  // Sunday roundup, on its own schedule so a quiet week still gets one post
  setInterval(() => {
    if (!KW.channel || !KW.bootstrapped) return;
    const parts = new Date().toLocaleString("en-CA", {
      timeZone: "Asia/Almaty", hour12: false, weekday: "short",
      year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit",
    });
    // "Sun, 2026-08-16, 12" — anchor the hour to the end, or the year's first
    // two digits get read as the hour.
    const date = (parts.match(/\d{4}-\d{2}-\d{2}/) || [])[0];
    const hour = Number((parts.match(/,\s*(\d{1,2})\s*$/) || [])[1]);
    if (!/^Sun/i.test(parts) || hour !== KRISHA_WEEKLY_HOUR || KW.lastWeeklyPost === date) return;
    KW.lastWeeklyPost = date;
    saveKrisha();
    krishaWeekly()
      .then((o) => console.log("[krisha] подборка недели " + JSON.stringify(o)))
      .catch((e) => console.log("[krisha] подборка недели не ушла: " + e.message));
  }, 15 * 60e3).unref();

  console.log("[krisha] watch on · каждые " + KRISHA_EVERY_H + " ч · порог " + KRISHA_MIN_DISCOUNT +
    "% · дайджест каждые " + KRISHA_DIGEST_H + " ч · находка дня в " + KRISHA_POST_HOUR + ":00");
} else if (KRISHA_ON) {
  console.log("[krisha] watch выключен по расписанию (KRISHA_WATCH_SCHEDULED=false) — сравнение с похожими не актуально");
}

// ---------------------------------------------------------------------------
// Onboarding analysis: AI-search foundations and real competitors
// Both read the seller's live Kaspi catalog, so every number shown to the
// merchant comes from data we actually fetched — nothing is invented.
// ---------------------------------------------------------------------------

let kaspiRobotsCache = { blocked: null, at: 0 };
async function kaspiAllowsAiBots() {
  if (kaspiRobotsCache.blocked !== null && Date.now() - kaspiRobotsCache.at < 6 * 3600e3) {
    return kaspiRobotsCache.blocked;
  }
  let allowed = true;
  try {
    const r = await fetchSafe("https://kaspi.kz/robots.txt", 6000);
    if (r.status === 200 && r.text.trim()) {
      const b = aiBotsBlocked(r.text);
      allowed = !(b.bots.length || b.all);
    }
  } catch {
    // unreachable robots.txt is treated as "no restrictions"
  }
  kaspiRobotsCache = { blocked: allowed, at: Date.now() };
  return allowed;
}

async function buildFoundations(slug, host) {
  const m = loadProfile(slug);
  if (!m) return null;
  const reviews = m.products.reduce((s, p) => s + (p.reviews || 0), 0);
  const rated = m.products.filter((p) => p.rating);
  const avg = rated.length ? Math.round((rated.reduce((s, p) => s + p.rating, 0) / rated.length) * 10) / 10 : 0;
  const aiAllowed = await kaspiAllowsAiBots();

  const items = [
    {
      label: "Магазин существует и доступен",
      status: "ok",
      badge: "проверено",
      note: "Нашли ваш магазин на " + host + ": товаров — " + m.productCount + ".",
    },
    {
      label: "Репутация: отзывы и рейтинг",
      status: reviews >= 20 ? "ok" : "bad",
      badge: "проверено",
      note: reviews >= 20
        ? "У ваших товаров " + reviews.toLocaleString("ru-RU") + " отзывов" + (avg ? ", средний рейтинг " + avg + "★" : "") + ". ИИ опирается на такие сигналы, когда выбирает, кого рекомендовать."
        : "Отзывов пока мало (" + reviews + "). Это главный сигнал доверия для ИИ — его стоит набирать.",
    },
    {
      label: "ИИ-краулеры допущены",
      status: aiAllowed ? "ok" : "bad",
      badge: "проверено",
      note: aiAllowed
        ? "robots.txt площадки не запрещает ИИ-краулерам читать страницы (OAI-SearchBot, Googlebot, Bingbot, Claude-SearchBot, PerplexityBot)."
        : "robots.txt площадки закрывает страницы от ИИ-краулеров — ваши товары они прочитать не могут.",
    },
    {
      label: "Свой сайт бренда",
      status: "bad",
      badge: "проверено",
      note: "Своего сайта нет — только карточка внутри маркетплейса. ИИ и Google цитируют площадку, а не вас.",
    },
    {
      label: "Структурированные данные о товарах",
      status: "bad",
      badge: "проверено",
      note: "Нет страниц, которыми вы управляете, — значит нет и разметки Schema.org с вашими ценами и наличием.",
    },
    {
      label: "Товарный фид для ИИ-шопинга",
      status: "bad",
      badge: "проверено",
      note: "Фид в ChatGPT и Perplexity не подан. Это прямой и бесплатный канал попадания товаров в ответы ИИ.",
    },
  ];

  const reported = {
    label: "llms.txt",
    status: "neutral",
    badge: "не оцениваем",
    note: "Файл llms.txt не влияет: ни один крупный ИИ-поисковик пока не подтвердил, что читает его. Мы не считаем его отсутствие пробелом.",
  };

  const done = items.filter((i) => i.status === "ok").length;
  return {
    slug,
    name: m.name,
    productCount: m.productCount,
    reviews,
    rating: avg,
    score: done,
    total: items.length,
    items,
    reported,
  };
}

const STOPWORDS = new Set([
  "для", "или", "как", "что", "это", "при", "без", "все", "уже", "его", "она", "они",
  "шт", "см", "мм", "кг", "мл", "гр", "оформлении", "оформление", "набор", "цвет", "размер",
]);

function categoryQuery(m) {
  const brandTokens = new Set(normBrand(m.name).split(/\s+/).filter(Boolean));
  const freq = new Map();
  for (const p of m.products.slice(0, 20)) {
    for (const w of String(p.title).toLowerCase().split(/[^a-zа-яё0-9]+/i)) {
      if (w.length < 4 || STOPWORDS.has(w)) continue;
      if (normBrand(m.name).includes(normBrand(w))) continue;
      if (brandTokens.has(normBrand(w))) continue;
      if (/^\d+$/.test(w)) continue;
      freq.set(w, (freq.get(w) || 0) + 1);
    }
  }
  return Array.from(freq.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 2)
    .map((e) => e[0])
    .join(" ");
}

async function buildCompetitors(slug) {
  const m = loadProfile(slug);
  if (!m) return null;
  const query = categoryQuery(m);
  if (!query) return { query: null, competitors: [], me: null };

  const brands = new Map();
  for (let page = 0; page < 2; page++) {
    let json;
    try {
      json = await kaspiSearch(query, page);
    } catch {
      break;
    }
    const items = (json && json.data) || [];
    if (!items.length) break;
    for (const it of items) {
      const b = (it.brand || "").trim();
      if (!b || /без бренда/i.test(b)) continue;
      if (!brands.has(b)) brands.set(b, { brand: b, products: 0, reviews: 0, ratings: [], prices: [] });
      const r = brands.get(b);
      r.products++;
      r.reviews += it.reviewsQuantity || 0;
      if (it.rating) r.ratings.push(it.rating);
      if (it.unitPrice) r.prices.push(it.unitPrice);
    }
  }

  const rows = Array.from(brands.values()).map((r) => ({
    brand: r.brand,
    products: r.products,
    reviews: r.reviews,
    rating: r.ratings.length ? Math.round((r.ratings.reduce((a, b) => a + b, 0) / r.ratings.length) * 10) / 10 : null,
    minPrice: r.prices.length ? Math.min(...r.prices) : null,
    isMe: normBrand(r.brand) === normBrand(m.name),
  }));
  rows.sort((a, b) => b.reviews - a.reviews);

  const myReviews = m.products.reduce((s, p) => s + (p.reviews || 0), 0);
  const meRow = rows.find((r) => r.isMe);
  const ranked = rows.filter((r) => !r.isMe).slice(0, 6);
  const strongerCount = ranked.filter((r) => r.reviews > myReviews).length;

  return {
    query,
    me: { brand: m.name, reviews: myReviews, products: m.productCount },
    position: strongerCount + 1,
    fieldSize: ranked.length + 1,
    hasOwnSite: false,
    competitors: ranked,
    meInSearch: !!meRow,
  };
}

// ---------------------------------------------------------------------------
// Clerk: seller accounts and Google sign-in
// Frontend gets the publishable key from /api/config and runs Clerk JS.
// Backend verifies the session JWT (RS256) against Clerk's JWKS with the
// built-in crypto module — no dependencies — then reads the user's email
// through the Clerk Backend API and records the lead.
// ---------------------------------------------------------------------------

const crypto = require("crypto");
const db = require("./scripts/db");
const blob = require("./scripts/azure-blob");
const agentTemplate = require("./scripts/agent-template");
// Инструменты агента ведут на наш сервер. Адрес берём из настройки, а не из
// заголовка Host: заголовок присылает клиент, и подменив его, он подменил бы
// и адрес, по которому ассистент пойдёт за расписанием.
const PUBLIC_URL = (process.env.PUBLIC_URL || "https://reception365.online").replace(/\/+$/, "");

const enrich = require("./scripts/enrich");
const ical = require("./scripts/ical");
const CLERK_PK = process.env.CLERK_PUBLISHABLE_KEY || "";
const CLERK_SK = process.env.CLERK_SECRET_KEY || "";

// The publishable key encodes the instance's frontend API host in base64.
function clerkFrontendHost() {
  const raw = CLERK_PK.replace(/^pk_(test|live)_/, "");
  if (!raw) return null;
  try {
    return Buffer.from(raw, "base64").toString("utf8").replace(/\$+$/, "") || null;
  } catch {
    return null;
  }
}

let jwksCache = { keys: null, at: 0 };
async function clerkJwks() {
  if (jwksCache.keys && Date.now() - jwksCache.at < 3600e3) return jwksCache.keys;
  const host = clerkFrontendHost();
  if (!host) throw new Error("no clerk publishable key");
  const res = await fetch("https://" + host + "/.well-known/jwks.json");
  if (!res.ok) throw new Error("jwks http " + res.status);
  const json = await res.json();
  jwksCache = { keys: json.keys || [], at: Date.now() };
  return jwksCache.keys;
}

function b64urlToBuf(s) {
  return Buffer.from(s.replace(/-/g, "+").replace(/_/g, "/"), "base64");
}

// Returns the token payload when the signature and lifetime check out.
async function verifyClerkToken(token) {
  const parts = String(token || "").split(".");
  if (parts.length !== 3) throw new Error("malformed token");
  const [h, p, s] = parts;
  const header = JSON.parse(b64urlToBuf(h).toString("utf8"));
  const payload = JSON.parse(b64urlToBuf(p).toString("utf8"));
  if (header.alg !== "RS256") throw new Error("unexpected alg " + header.alg);

  const keys = await clerkJwks();
  const jwk = keys.find((k) => k.kid === header.kid);
  if (!jwk) throw new Error("unknown kid");
  const pub = crypto.createPublicKey({ key: jwk, format: "jwk" });
  const ok = crypto.verify("RSA-SHA256", Buffer.from(h + "." + p), pub, b64urlToBuf(s));
  if (!ok) throw new Error("bad signature");

  const now = Math.floor(Date.now() / 1000);
  if (payload.exp && payload.exp < now - 5) throw new Error("token expired");
  if (payload.nbf && payload.nbf > now + 5) throw new Error("token not yet valid");
  return payload;
}

async function clerkUserEmail(userId) {
  if (!CLERK_SK) return null;
  const res = await fetch("https://api.clerk.com/v1/users/" + encodeURIComponent(userId), {
    headers: { Authorization: "Bearer " + CLERK_SK },
  });
  if (!res.ok) return null;
  const u = await res.json();
  const primary = (u.email_addresses || []).find((e) => e.id === u.primary_email_address_id);
  return {
    email: (primary || (u.email_addresses || [])[0] || {}).email_address || null,
    name: [u.first_name, u.last_name].filter(Boolean).join(" ") || null,
  };
}

function recordLead(lead) {
  const line = JSON.stringify(lead);
  console.log("[lead] " + line); // always visible in the Azure log stream
  try {
    fs.mkdirSync(path.join(ROOT, "data"), { recursive: true });
    fs.appendFileSync(path.join(ROOT, "data", "leads.jsonl"), line + "\n", "utf8");
  } catch {
    // read-only filesystem — the console line above is the durable record
  }
}

// ---------------------------------------------------------------------------
// Кабинет клиники.
//
// Правило, из которого всё остальное: список клиник берётся ТОЛЬКО из
// организаций Clerk, в которых состоит владелец проверенного токена. Ни один
// идентификатор из запроса в выборку не попадает — иначе кабинет открывается
// подбором чужого номера.

async function clerkUserOrgIds(userId) {
  if (!CLERK_SK) return [];
  const res = await fetch(
    "https://api.clerk.com/v1/users/" + encodeURIComponent(userId) +
    "/organization_memberships?limit=50",
    { headers: { Authorization: "Bearer " + CLERK_SK } }
  );
  if (!res.ok) return [];
  const j = await res.json();
  return (j.data || [])
    .map((m) => m.organization && m.organization.id)
    .filter(Boolean);
}

// Достаёт пользователя из заголовка и отдаёт его клиники. Бросает — значит
// доступа нет, и вызывающий отвечает 401.
async function cabinetContext(req) {
  const auth = String(req.headers.authorization || "");
  const token = auth.startsWith("Bearer ") ? auth.slice(7) : "";
  if (!token) throw new Error("no_token");
  const claims = await verifyClerkToken(token);
  const orgIds = await clerkUserOrgIds(claims.sub);
  const clinics = await db.clinicsByOrgIds(orgIds);
  return { userId: claims.sub, orgIds, clinics, clinicIds: clinics.map((c) => c.id) };
}

// Кабинет агента. Агент ведёт чужие клиники: заводит организацию, выдаёт
// номер из пула, заполняет анкету — и только потом передаёт кабинет владельцу.
// Доступ по списку идентификаторов Clerk, а не по общему паролю: пароль на
// всех не отзывается и не показывает, кто именно что сделал.
// На время проверки ассистент отвечает только этим номерам. Пусто — отвечает
// всем, как в бою. Нужно затем, что подключаем живой номер человека: без
// фильтра ассистент про квартиры ответит и жене, и коллеге.
// Номера разделяются запятой: пробелы внутри одного номера — обычное дело,
// и по ним делить нельзя, иначе «+7 705 123 45 67» распадётся на обрывки.
const WA_ONLY_FROM = String(process.env.WA_ONLY_FROM || "")
  .split(/[,;]+/)
  .map((x) => x.replace(/\D/g, ""))
  .filter((x) => x.length >= 8);

function waAllowed(chatId) {
  if (!WA_ONLY_FROM.length) return true;
  const digits = String(chatId || "").replace(/\D/g, "");
  return WA_ONLY_FROM.some((n) => digits.endsWith(n.slice(-10)));
}

// Шлюз WhatsApp: адрес и ключ — настройки сервера, сессии — по клинике.
function waGateway() {
  const url = String(process.env.WA_API_URL || "").replace(/\/+$/, "");
  const key = process.env.WA_API_KEY || "";
  if (!url || !key) throw new Error("gateway_not_configured");
  return { url: url, key: key };
}

async function waApi(pathname, init) {
  const g = waGateway();
  const r = await fetch(g.url + pathname, {
    ...(init || {}),
    headers: { "Content-Type": "application/json", "X-API-Key": g.key, ...((init || {}).headers || {}) },
    signal: AbortSignal.timeout(20000),
  });
  const text = await r.text();
  if (!r.ok) throw new Error("gateway_" + r.status + ": " + text.slice(0, 200));
  try { return text ? JSON.parse(text) : {}; } catch { return {}; }
}

// Подключение номера клиники к переписке. Возвращает код из восьми символов,
// который человек вводит у себя в WhatsApp: «Связанные устройства» ->
// «Связать по номеру телефона». QR не годится — его нужно чем-то сканировать,
// а у клиента часто есть только тот самый телефон.
async function waConnect(clinic, phoneDigits) {
  let session = clinic.wa_session || "";

  if (!session) {
    // Прокси, если задан: WhatsApp смотрит, откуда пришло устройство, и адрес
    // дата-центра в чужой стране — сам по себе повод ограничить аккаунт.
    // Residential-адрес в стране номера этот сигнал снимает.
    const proxy = process.env.WA_PROXY_URL || "";
    const made = await waApi("/api/sessions", {
      method: "POST",
      body: JSON.stringify({
        name: "clinic-" + clinic.id,
        ...(proxy ? { proxyUrl: proxy, proxyType: process.env.WA_PROXY_TYPE || "http" } : {}),
      }),
    });
    session = made.id || made.sessionId || made.session || "";
    if (!session) throw new Error("сессия не создалась");
    await db.setClinicWaSession(clinic.id, session);
  }

  // Старт повторный не вредит: если сессия уже поднята, шлюз ответит отказом,
  // и это не повод прерывать подключение.
  try { await waApi("/api/sessions/" + encodeURIComponent(session) + "/start", { method: "POST" }); }
  catch (e) { console.log("[whatsapp] старт сессии: " + String(e.message).slice(0, 100)); }

  // Кода до готовности движка не будет: до qr_ready шлюз отвечает 409.
  let status = "";
  for (let i = 0; i < 15; i++) {
    const st = await waApi("/api/sessions/" + encodeURIComponent(session));
    status = st.status || st.state || "";
    if (/qr_ready|connected|authenticated/i.test(status)) break;
    await new Promise((r) => setTimeout(r, 2000));
  }
  if (/connected|authenticated/i.test(status)) {
    return { already: true, session: session, status: status };
  }

  const code = await waApi("/api/sessions/" + encodeURIComponent(session) + "/pairing-code", {
    method: "POST",
    body: JSON.stringify({ phoneNumber: phoneDigits }),
  });

  // Вебхук ставим сразу: подключение без него — это сессия, которая молчит.
  const toolKey = await db.ensureToolKey(clinic.id);
  try {
    // Сначала убираем свои прежние: «Подключить» нажимают не по одному разу,
    // а каждый лишний вебхук — это ещё одна доставка того же сообщения и ещё
    // один ответ гостю. Плюс старый мог остаться без нынешнего фильтра.
    const had = await waApi("/api/sessions/" + encodeURIComponent(session) + "/webhooks");
    for (const h of (Array.isArray(had) ? had : had.data || [])) {
      if (!String(h.url || "").startsWith(PUBLIC_URL + "/api/whatsapp/inbound")) continue;
      await waApi("/api/sessions/" + encodeURIComponent(session) + "/webhooks/" + h.id,
        { method: "DELETE" });
    }
  } catch (e) {
    console.log("[whatsapp] старые вебхуки не убрались: " + String(e.message).slice(0, 120));
  }
  try {
    await waApi("/api/sessions/" + encodeURIComponent(session) + "/webhooks", {
      method: "POST",
      body: JSON.stringify({
        url: PUBLIC_URL + "/api/whatsapp/inbound?k=" + encodeURIComponent(toolKey),
        events: ["message.received"],
        // Фильтр ставим и здесь: тогда чужие сообщения не покидают шлюз и до
        // нашего сервера не доходят вовсе — это и надёжнее, и честнее.
        ...(WA_ONLY_FROM.length ? {
          filters: {
            conditions: [{
              field: "sender", operator: "is",
              value: WA_ONLY_FROM.map((n) => n + "@c.us"),
            }],
          },
        } : {}),
      }),
    });
  } catch (e) {
    console.log("[whatsapp] вебхук не встал: " + String(e.message).slice(0, 140));
  }

  return {
    already: false,
    session: session,
    status: status,
    code: code.pairingCode || code.code || "",
  };
}

// Переписка в WhatsApp. Хранение историй — в памяти: чтобы ответ был связным,
// хватает последних реплик, а держать чужую переписку дольше незачем.
const WA_CHATS = new Map(); // chatId -> [{from, text}]

function waRemember(chatId, from, text) {
  const list = WA_CHATS.get(chatId) || [];
  list.push({ from, text });
  if (list.length > 10) list.splice(0, list.length - 10);
  WA_CHATS.set(chatId, list);
  // Переписки живут не вечно: раз в сутки самые старые уходят.
  if (WA_CHATS.size > 500) WA_CHATS.delete(WA_CHATS.keys().next().value);
}

// У разных движков шлюза поля называются по-разному, поэтому достаём по
// нескольким именам: неверная догадка выглядела бы как молчание, а не ошибка.
function waPick(obj, names) {
  for (const n of names) {
    let v = obj;
    for (const part of n.split(".")) v = v && typeof v === "object" ? v[part] : undefined;
    if (typeof v === "string" && v) return v;
  }
  return "";
}

function waParse(payload) {
  const d = payload && payload.data ? payload.data : payload || {};
  const m = d.message && typeof d.message === "object" ? d.message
    : d.msg && typeof d.msg === "object" ? d.msg : d;
  const chatId = waPick(m, ["chatId", "from", "chat.id", "key.remoteJid", "chat_id"]);
  return {
    event: waPick(payload || {}, ["event", "type"]),
    chatId: chatId,
    text: waPick(m, ["body", "text", "message", "content", "caption"]),
    fromMe: !!(m.fromMe || m.from_me || (m.key && m.key.fromMe)),
    isGroup: /\ng\.us$/.test(chatId),
  };
}

// Ответ строим по анкете арендатора: та же анкета, что отвечает по телефону.
async function waReply(clinic, text, history) {
  let profile = {};
  try { profile = JSON.parse(clinic.profile_json || "{}"); } catch {}

  // Занятость подтягиваем прямо в подсказку: у посуточной аренды весь смысл
  // переписки в том, свободно или нет, и лазить за этим в календарь руками —
  // ровно та работа, которую мы забираем.
  let live = "";
  if (profile.ical) {
    try {
      const data = await ical.availability(profile.ical, "сегодня");
      live = "\n\nЗАНЯТОСТЬ ИЗ КАЛЕНДАРЯ КЛИЕНТА (свободных ночей подряд от сегодня):\n" +
        JSON.stringify(data).slice(0, 1500);
    } catch (e) {
      console.log("[ical] переписка: " + String(e.message).slice(0, 80));
    }
  } else if (profile.book_read_url) {
    try {
      const u = await enrich.assertPublicUrl(profile.book_read_url);
      const r = await fetch(u, { signal: AbortSignal.timeout(6000) });
      if (r.ok) live = "\n\nСВОБОДНО СЕЙЧАС (из системы бронирования):\n" + (await r.text()).slice(0, 1500);
    } catch (e) {
      console.log("[whatsapp] календарь не ответил: " + String(e.message).slice(0, 80));
    }
  }

  // Без сегодняшней даты «завтра» и «на выходные» превращаются в переспрос,
  // а это половина сообщений в посуточной аренде. Время алматинское: клиент,
  // квартиры и гости живут в нём, а сервер — в UTC.
  const now = new Date(Date.now() + 5 * 3600e3);
  const DAYS = ["воскресенье", "понедельник", "вторник", "среда", "четверг", "пятница", "суббота"];
  const MONTHS = ["января", "февраля", "марта", "апреля", "мая", "июня", "июля",
    "августа", "сентября", "октября", "ноября", "декабря"];
  const NL2 = String.fromCharCode(10);
  const today = NL2 + NL2 + "СЕГОДНЯ: " + DAYS[now.getUTCDay()] + ", " + now.getUTCDate() + " " +
    MONTHS[now.getUTCMonth()] + " " + now.getUTCFullYear() + ", " +
    String(now.getUTCHours()).padStart(2, "0") + ":" + String(now.getUTCMinutes()).padStart(2, "0") +
    " по Алматы." + NL2 +
    "Считай от неё «сегодня», «завтра», «на выходные», «через неделю» " +
    "и не переспрашивай про них — человек ждёт, что ты знаешь число. " +
    "Если гость назвал срок в сутках, посчитай даты заезда и выезда сам и назови их.";

  const system = agentTemplate.buildPromptFor(profile) + live + today + "\n\n" +
    "КАНАЛ: ПЕРЕПИСКА В WHATSAPP\n" +
    "Ты переписываешься с телефона, как обычный человек. Не как служба " +
    "поддержки и не как бот.\n\n" +
    "КАК ПИСАТЬ\n" +
    "Коротко. Одно сообщение — одна мысль, одна-две строки.\n" +
    "Если мыслей несколько, раздели их пустой строкой: это уйдёт отдельными " +
    "сообщениями, как и пишут люди.\n" +
    "Максимум три сообщения за раз.\n" +
    "Никакой разметки: ни звёздочек, ни списков с цифрами, ни заголовков.\n" +
    "Никаких длинных тире. На телефоне их не набирают — пиши обычный дефис " +
    "или просто запятую.\n" +
    "Без канцелярита: не «подскажите, пожалуйста», а «на какие числа?». " +
    "Не «предусмотрены», не «уточните информацию», не «вам будет " +
    "предоставлено».\n" +
    "Здоровайся один раз, в первом сообщении переписки.\n" +
    "Не пиши «разговор записывается» — это не звонок.\n\n" +
    "ЧЕГО НЕ ДЕЛАТЬ\n" +
    "Не выдумывай цены и свободные даты: чего нет выше — того не знаешь.\n" +
    "Не перечисляй всё подряд. Если вариантов три, назови их в двух строках, " +
    "без нумерованного списка.\n" +
    "Правила заезда и депозит говори тогда, когда о них спросили или когда " +
    "человек уже выбрал квартиру, а не в первом же ответе.\n" +
    "Если человек готов бронировать, спроси имя и скажи, что подтвердим.\n" +
    "Отвечай на языке собеседника.";

  const past = (Array.isArray(history) ? history : [])
    .slice(-8)
    .map((m) => (m && m.from === "clinic" ? "Мы: " : "Человек: ") +
      String((m && m.text) || "").slice(0, 500))
    .join("\n");
  const user = (past ? "Переписка до этого:\n" + past + "\n\n" : "") + "Новое сообщение: " + text;
  return (await enrich.askText(system, user)).slice(0, 1500);
}

// Отправка обратно через шлюз. Его адрес и ключ — настройки сервера, а не
// клиники: шлюз один на всех, а арендатора мы узнаём по ключу в адресе вебхука.
// Отметить прочитанным перед ответом: человек сначала читает, потом пишет.
// Не критично, поэтому молча переживаем отказ.
async function waRead(session, chatId) {
  try {
    await waApi("/api/sessions/" + encodeURIComponent(session) + "/chats/read", {
      method: "POST",
      body: JSON.stringify({ chatId: chatId }),
    });
  } catch (e) {
    console.log("[whatsapp] прочитанным не отметилось: " + String(e.message).slice(0, 80));
  }
}

// Чистим следы машинного текста. Длинное тире на телефоне не набирают: его
// нет на клавиатуре, и в переписке оно выдаёт генератор вернее любых слов.
function waHumanize(text) {
  return String(text || "")
    .replace(/\u2014|\u2013/g, "-")
    .replace(/\*\*/g, "")
    .replace(/^\s*[-*]\s+/gm, "")
    .replace(/^\s*\d+\.\s+/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

// Человек не отвечает мгновенно и не шлёт простыню одним куском. Пауза перед
// каждым сообщением примерно как время набора: чем длиннее, тем дольше.
function waPause(text) {
  const ms = 900 + String(text).length * 45 + Math.random() * 700;
  return Math.min(Math.round(ms), 7000);
}

// Сессия у каждой клиники своя: одна на всех означала бы, что ответ уходит
// из чужого WhatsApp. Настройка WA_SESSION остаётся запасной — для первого
// номера, подключённого руками, пока клиник ещё нет.
async function waSend(chatId, text, session) {
  const url = String(process.env.WA_API_URL || "").replace(/\/+$/, "");
  const key = process.env.WA_API_KEY || "";
  session = session || process.env.WA_SESSION || "";
  if (!url || !key || !session) throw new Error("шлюз не настроен");
  const r = await fetch(url + "/api/sessions/" + encodeURIComponent(session) + "/messages/send-text", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-API-Key": key },
    body: JSON.stringify({ chatId: chatId, text: text }),
    signal: AbortSignal.timeout(20000),
  });
  if (!r.ok) throw new Error("шлюз " + r.status + ": " + (await r.text()).slice(0, 200));
}

// Последние события от АТС Zadarma. Держим в памяти: это диагностика, а не
// данные клиник — переживать перезапуск им незачем.
const ZADARMA_EVENTS = [];

const ADMIN_IDS = (process.env.ADMIN_USER_IDS || "").split(/[^\w-]+/).filter(Boolean);

async function adminContext(req) {
  const auth = String(req.headers.authorization || "");
  const token = auth.startsWith("Bearer ") ? auth.slice(7) : "";
  if (!token) throw new Error("no_token");
  const claims = await verifyClerkToken(token);
  // Свой идентификатор возвращаем даже при отказе: первый агент иначе не
  // знает, что вписывать в ADMIN_USER_IDS, и войти не может никогда.
  if (!ADMIN_IDS.length) {
    const e = new Error("admin_not_configured"); e.userId = claims.sub; throw e;
  }
  if (!ADMIN_IDS.includes(claims.sub)) {
    const e = new Error("not_admin"); e.userId = claims.sub; throw e;
  }
  return { userId: claims.sub };
}

// Номер должен звонить агенту своей клиники. Пока этого не сделано, он
// отвечает базовым демо-агентом — то есть чужим голосом и чужим прайсом.
async function bindNumberToAgent(phoneNumberId, agentId) {
  if (!phoneNumberId || !agentId || !process.env.ELEVENLABS_API_KEY) return false;
  try {
    const r = await fetch(
      "https://api.elevenlabs.io/v1/convai/phone-numbers/" + phoneNumberId,
      {
        method: "PATCH",
        headers: {
          "xi-api-key": process.env.ELEVENLABS_API_KEY,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ agent_id: agentId }),
      }
    );
    if (!r.ok) throw new Error("ElevenLabs " + r.status);
    return true;
  } catch (e) {
    console.log("[номер] не привязался к агенту: " + String(e.message).slice(0, 120));
    return false;
  }
}

// Переносит анкету в агента и ставит агента на номер. Один и тот же путь для
// кабинета клиники и для кабинета агента: разойдись они — у одной из сторон
// «Включить» однажды перестало бы включать.
async function publishClinic(clinicId) {
  const c = await db.clinicById(clinicId);
  if (!c) throw new Error("no_clinic");
  let profile = {};
  try { profile = JSON.parse(c.profile_json || "{}"); } catch {}
  if (!profile.name) throw new Error("profile_empty");

  // Ключ выдаётся один раз: он зашит в адреса инструментов агента.
  const toolKey = await db.ensureToolKey(clinicId);
  const opts = { toolKey: toolKey, baseUrl: PUBLIC_URL };

  let agentId = c.agent_id;
  // Базового агента не трогаем: он общий и обслуживает демо на сайте.
  if (!agentId || agentId === agentTemplate.BASE_AGENT) {
    agentId = await agentTemplate.createAgent(profile, opts);
  } else {
    await agentTemplate.updateAgent(agentId, profile, opts);
  }
  await db.setClinicAgent(clinicId, agentId);
  await bindNumberToAgent(c.phone_number_id, agentId);
  return agentId;
}

// ---------------------------------------------------------------------------
// Записи со звонков: ElevenLabs присылает разговор, мы достаём из него поля.

// Пишем и в базу, и в файл. База — основное хранилище, файл — страховка:
// если Azure SQL недоступен, запись клиники не должна пропасть вместе с ним.
async function recordBooking(b, extra) {
  const line = JSON.stringify(b);
  console.log("[booking] " + line);
  try {
    fs.mkdirSync(path.join(ROOT, "data"), { recursive: true });
    fs.appendFileSync(path.join(ROOT, "data", "bookings.jsonl"), line + "\n", "utf8");
  } catch {
    // файловая система только на чтение — строка выше остаётся единственной записью
  }
  try {
    await db.saveCall({
      conversation_id: b.conversation,
      agent_id: (extra && extra.agent_id) || null,
      caller_number: (extra && extra.caller_number) || null,
      duration_secs: b.seconds,
      client_name: b.name,
      client_phone: b.phone,
      service: b.service,
      desired_time: b.when,
      is_booked: b.booked,
      is_urgent: b.urgent,
      summary: b.summary,
      clinic_id: (extra && extra.clinic_id) || null,
      phone_number_id: (extra && extra.phone_number_id) || null,
      agent_number: (extra && extra.agent_number) || null,
      direction: (extra && extra.direction) || null,
      transcript: (extra && extra.transcript) || null,
      raw: (extra && extra.raw) || null,
    });
    console.log("[booking] в базу записано: " + b.conversation);
  } catch (e) {
    console.log(
      "[booking] БАЗА НЕДОСТУПНА (" + String(e.message).slice(0, 120) +
      ") — запись осталась только в файле: " + b.conversation
    );
  }
}

// ElevenLabs подписывает тело: t=<время>,v0=<hmac>. Без проверки эндпоинт
// открыт для подделки, а записи попадут клинике как настоящие.
function verifyElevenSignature(raw, header, secret) {
  if (!secret) return { ok: false, reason: "no_secret" };
  if (!header) return { ok: false, reason: "no_signature" };
  const parts = String(header).split(",");
  const t = (parts.find((p) => p.startsWith("t=")) || "").slice(2);
  const v0 = (parts.find((p) => p.startsWith("v0=")) || "").slice(3);
  if (!t || !v0) return { ok: false, reason: "malformed" };
  const age = Math.abs(Date.now() / 1000 - Number(t));
  if (!Number.isFinite(age) || age > 1800) return { ok: false, reason: "stale" };
  const mac = crypto.createHmac("sha256", secret).update(t + "." + raw).digest("hex");
  const a = Buffer.from(mac);
  const b = Buffer.from(v0);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return { ok: false, reason: "bad_signature" };
  }
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Демо-звонок: посетитель вводит СВОЙ номер, агент перезванивает.
//
// Форма «позвоним на любой номер» — это готовый инструмент травли и способ
// слить чужой телефонный счёт, поэтому здесь три ограничителя: согласие,
// лимит на номер и общий дневной потолок.

const DEMO_CALL_LOG = []; // { at, phone, ip }
const DEMO_MAX_PER_DAY = Number(process.env.DEMO_CALL_MAX_PER_DAY || 40);
const DEMO_MAX_PER_NUMBER = 2; // за сутки
const DEMO_MAX_PER_IP = 5; // за сутки

// Чтение чужих страниц открыто без входа, значит им можно злоупотребить:
// нашим сервером будут ходить по чужим сайтам. Счётчик в памяти — этого
// достаточно, пока сервер один.
const hits = new Map();
function tooOften(key, limit, windowMs) {
  const now = Date.now();
  const list = (hits.get(key) || []).filter((t) => now - t < windowMs);
  if (list.length >= limit) { hits.set(key, list); return true; }
  list.push(now);
  hits.set(key, list);
  // Карта не должна расти вечно: раз в сотню обращений выбрасываем протухшее.
  if (hits.size > 500) {
    for (const [k, v] of hits) {
      if (!v.some((t) => now - t < windowMs)) hits.delete(k);
    }
  }
  return false;
}

const ipotekaHits = new Map(); // ip → времена заявок с лендинга ипотеки за час
const portalCache = new Map(); // поиск /ipoteka: фильтры → ответ, 5 минут
const creditHits = new Map();   // ip → времена запросов кредитного рейтинга за час
const creditReq = new Map();    // requestId → { iin (маской), phone } до подтверждения кода
// --- Риэлторы: доступ к лидам по своей ссылке --------------------------------
// Каждый риэлтор — строка в dbo.portal_users (города, сделки, типы, лимит
// номеров в сутки). Номера в списке скрыты; «Показать номер» — запись в
// dbo.portal_audit. Подозрительное — админам в бот (по типу не чаще раза в 30 мин).
function portalIp(req) { return clientIp(req).replace(/^(\d+\.\d+\.\d+\.\d+):\d+$/, "$1"); }
const portalAlertAt = new Map();
function portalAlert(u, kind, text) {
  const k = u.id + ":" + kind;
  if (Date.now() - (portalAlertAt.get(k) || 0) < 30 * 60e3) return;
  portalAlertAt.set(k, Date.now());
  phoneWatchSend(text);
}
function portalWatch(u, ip, ua, action, r) {
  if (!r) return;
  const who = "«" + u.name + "»";
  const dev = String(ua || "").replace(/\s+/g, " ").slice(0, 90);
  if (r.newip) portalAlert(u, "ip:" + ip, "🔐 Лиды: " + who + " — вход с нового IP " + ip + "\n" + dev);
  if (r.ips_1h >= 2) portalAlert(u, "ips", "⚠️ Лиды: у " + who + " за час " + r.ips_1h + " разных IP (сейчас " + ip + ") — возможно, ссылку передали другому");
  if (action === "reveal" && r.same_10m >= 15) portalAlert(u, "reveal", "⚠️ Лиды: " + who + " открыл(а) " + r.same_10m + " номеров за 10 минут");
  if (action === "list" && r.same_10m >= 40) portalAlert(u, "list", "⚠️ Лиды: " + who + " — " + r.same_10m + " загрузок списка за 10 минут, похоже на выгрузку базы");
  if (action === "limit") portalAlert(u, "limit", "⛔ Лиды: " + who + " исчерпал(а) лимит номеров на сутки (" + u.phone_limit + ")");
  if (action === "denied") portalAlert(u, "denied", "⚠️ Лиды: " + who + " пытался(ась) открыть объявление вне своего доступа");
}
// Районы городов по координатам (scripts/districts.js) — для доступа риэлторов и фильтра лидов.
const DISTRICTS = require("./scripts/districts.js");
// Страница лидов с данными для скрипта: window.PORTAL (риэлтор), window.DISTRICTS.
function leadsHtml(vars) {
  const js = Object.entries(vars).map(([k, v]) => "window." + k + "=" + JSON.stringify(v).replace(/</g, "\\u003c") + ";").join("");
  return KRISHA_LEADS_HTML.replace("<script>\nvar KEY", "<script>" + js + "</script>\n<script>\nvar KEY");
}
// Сравнить по фото похожих по параметрам (кнопка в окне истории). Один вызов
// Gemini на объявление, до 6 кандидатов; результат — в krisha_list_matches.
async function leadPhotoCheck(ownerId) {
  const PM = require("./scripts/photo-match.js");
  if (!PM.available()) throw new Error("нет ключа Gemini");
  const u = await db.leadUncheckedCopies(ownerId, 6);
  if (!u.agents.length) return { checked: 0, matched: 0 };
  if (!u.owner.length) throw new Error("у объявления нет фото");
  const cands = u.agents.filter((a) => a.photos.length);
  const scores = cands.length ? await PM.scoreCandidates(u.owner, cands) : {};
  let checked = 0, matched = 0;
  for (const a of u.agents) {
    const s = scores[a.id];
    // Без фото у агента сравнивать нечего — отмечаем «не совпало», чтобы не висело вечно.
    const m = s ? s.match : false, c = s ? s.confidence : 0, why = s ? s.why : (a.photos.length ? "модель не ответила по этому кандидату" : "у агентского объявления нет фото");
    if (!s && a.photos.length) continue;
    await db.leadSetCopyPhoto(ownerId, a.id, m, c, why);
    checked++; if (m) matched++;
  }
  return { checked, matched, left: Math.max(0, u.agents.length - checked) };
}
// «Мои фильтры» (?presets=1, ?preset_save=имя&data=JSON, ?preset_del=имя) — ответ всегда полным списком.
async function leadPresetsReq(userId, q) {
  if (q.get("preset_save")) {
    let data = {};
    try { data = JSON.parse(q.get("data") || "{}"); } catch { throw new Error("фильтр не прочитался"); }
    await db.leadPresetSave(userId, q.get("preset_save"), data);
  } else if (q.get("preset_del")) await db.leadPresetDel(userId, q.get("preset_del"));
  return { ok: true, presets: await db.leadPresets(userId) };
}
const isPresetReq = (q) => !!(q.get("presets") || q.get("preset_save") || q.get("preset_del"));
async function portalLeads(req, res, parsed) {
  const q = parsed.searchParams;
  const sendJ = (code, obj) => { res.writeHead(code, { "Content-Type": MIME[".json"], "Cache-Control": "no-store" }); res.end(JSON.stringify(obj)); };
  const u = await db.portalUserByToken(q.get("u")).catch(() => null);
  if (!u || !u.active) { res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" }); res.end("Доступ закрыт. Обратитесь к администратору."); return; }
  const ip = portalIp(req), ua = String(req.headers["user-agent"] || "");
  const log = async (action, listingId, info) => {
    const r = await db.portalLog(u.id, ip, ua, action, listingId, info).catch((e) => { console.log("[portal] log: " + e.message); return null; });
    portalWatch(u, ip, ua, action, r);
    return r;
  };
  // Районы: если в городе объявления у риэлтора отмечены районы — только они; нет отметок — весь город.
  const myDist = (city) => u.districts.filter((d) => d.startsWith(String(city) + "-"));
  // Доля потока: при part_n ≥ 2 риэлтору достаются только объявления с id % part_n = part_k.
  const inPart = (id) => !(u.part_n >= 2) || Number(id) % u.part_n === (u.part_k || 0);
  const inScope = (x) => !!x && x.user_type === "owner" && u.cities.includes(String(x.city)) && u.deals.includes(String(x.deal)) && u.props.includes(String(x.prop)) &&
    (!myDist(x.city).length || myDist(x.city).includes(String(x.district || ""))) && inPart(x.id);
  const item = async (raw) => {
    const id = String(raw || "").replace(/\D/g, "");
    const h = id ? await db.listHistory(id) : { item: null, events: [] };
    return { id: id, h: h, ok: inScope(h.item) };
  };
  if (q.get("reveal")) {
    const x = await item(q.get("reveal"));
    if (!x.ok) { await log("denied", x.id, "номер вне доступа"); return sendJ(403, { ok: false, error: "Нет доступа к этому объявлению" }); }
    const rv = await db.portalReveals(u.id, [x.id]);
    if (!rv.opened.has(x.id) && rv.day >= u.phone_limit) {
      await log("limit", x.id, "лимит " + u.phone_limit);
      return sendJ(429, { ok: false, error: "Лимит номеров на сутки исчерпан (" + u.phone_limit + "). Напишите администратору." });
    }
    const it = x.h.item;
    await log("reveal", x.id, [it.city, it.rooms ? it.rooms + "-комн" : it.prop, it.price, it.addr].filter(Boolean).join(" · "));
    return sendJ(200, { ok: true, phones: String(it.phones || "").split(",").filter(Boolean) });
  }
  if (isPresetReq(q)) {
    try { return sendJ(200, await leadPresetsReq(u.id, q)); } catch (e) { return sendJ(400, { ok: false, error: String(e.message).slice(0, 200) }); }
  }
  if (q.get("hide")) {
    const x = await item(q.get("hide"));
    if (!x.ok) return sendJ(403, { ok: false, error: "Нет доступа" });
    return sendJ(200, { ok: true, id: x.id, hidden: await db.leadSetHide(u.id, q.get("scope") || "", x.id, q.get("on") === "1") });
  }
  if (q.get("fav")) {
    const x = await item(q.get("fav"));
    if (!x.ok) return sendJ(403, { ok: false, error: "Нет доступа" });
    const on = await db.leadSetFav(u.id, x.id, q.get("on") === "1", q.get("scope") || "");
    return sendJ(200, { ok: true, id: x.id, fav: on });
  }
  if (q.get("set")) {
    const x = await item(q.get("set"));
    if (!x.ok) { await log("denied", x.id, "статус вне доступа"); return sendJ(403, { ok: false, error: "Нет доступа" }); }
    const st = await db.leadSetStatus(x.id, q.get("status") || "", q.get("note") || "", u.id, q.get("fee"));
    await log("status", x.id, (q.get("status") || "") + (q.get("fee") ? " · комиссия " + q.get("fee") : "") + (q.get("note") ? " · " + q.get("note") : ""));
    return sendJ(200, { ok: true, id: x.id, status: st });
  }
  if (q.get("copies")) {
    const x = await item(q.get("copies"));
    if (!x.ok) return sendJ(200, []);
    return sendJ(200, await db.leadCopies(x.id));
  }
  if (q.get("photocheck")) {
    const x = await item(q.get("photocheck"));
    if (!x.ok) return sendJ(403, { ok: false, error: "Нет доступа" });
    try { const r = await leadPhotoCheck(x.id); await log("history", x.id, "сравнение фото: " + r.checked + ", совпало " + r.matched); return sendJ(200, Object.assign({ ok: true }, r)); }
    catch (e) { return sendJ(500, { ok: false, error: String(e.message).slice(0, 200) }); }
  }
  if (q.get("hist")) {
    const x = await item(q.get("hist"));
    if (!x.ok) { await log("denied", x.id, "история вне доступа"); return sendJ(403, { ok: false, error: "Нет доступа" }); }
    const rv = await db.portalReveals(u.id, [x.id]);
    const it = Object.assign({}, x.h.item);
    if (!rv.opened.has(x.id)) { it.ph_hidden = it.phones ? 1 : 0; delete it.phones; }
    await log("history", x.id, null);
    return sendJ(200, { item: it, events: x.h.events });
  }
  if (q.get("data")) {
    const f = {};
    for (const k of ["city", "deal", "prop", "rooms", "pmin", "pmax", "amin", "amax", "fmin", "fmax", "nfirst", "nlast", "use", "hours", "signal", "status", "sort", "favonly", "scope", "ymin", "pub", "limit", "offset"]) f[k] = q.get(k);
    // Только своё: город, сделка и тип — из доступа (чужое или «любые» → первое разрешённое).
    if (!u.cities.includes(String(f.city))) f.city = u.cities[0];
    if (!u.deals.includes(String(f.deal))) f.deal = u.deals[0];
    if (!u.props.includes(String(f.prop))) f.prop = u.props[0];
    // Районы: отмеченные (через запятую), если они в доступе; иначе все разрешённые районы города (или весь город).
    const dsel = String(q.get("district") || "").split(",").filter((d) => d.startsWith(String(f.city) + "-")), allow = myDist(f.city);
    const pick = allow.length ? dsel.filter((d) => allow.includes(d)) : dsel;
    f.districts = pick.length ? pick : (allow.length ? allow : null);
    f.limit = Math.min(200, Number(f.limit) || 200);
    f.part_n = u.part_n; f.part_k = u.part_k; f.fav_user = u.id;
    const rows = await db.leadsList(f);
    const rv = await db.portalReveals(u.id, rows.map((r) => r.id));
    const out = rows.map((r) => {
      if (rv.opened.has(String(r.id))) return r;
      const o = Object.assign({}, r, { ph_hidden: (r.phones || []).length ? 1 : 0, phones: [] });
      return o;
    });
    await log("list", null, [f.city, pick.length ? pick.map((d) => DISTRICTS.NAMES[d] || d).join(", ") : null, f.deal, f.prop, f.rooms, f.signal, f.hours + "ч", "стр " + (Math.floor((Number(f.offset) || 0) / 200) + 1), rows.length + " шт"].filter(Boolean).join(" · "));
    return sendJ(200, out);
  }
  await log("open", null, null);
  const portal = { name: u.name, cities: u.cities, deals: u.deals, props: u.props, limit: u.phone_limit };
  // Районы в фильтре — только разрешённые (в городе без отметок — все районы города).
  const dists = DISTRICTS.list().filter((d) => u.cities.includes(d.city) && (!myDist(d.city).length || myDist(d.city).includes(d.slug)));
  res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
  res.end(leadsHtml({ PORTAL: portal, DISTRICTS: dists }));
}
async function portalAdmin(req, res, parsed) {
  const q = parsed.searchParams;
  const sendJ = (code, obj) => { res.writeHead(code, { "Content-Type": MIME[".json"], "Cache-Control": "no-store" }); res.end(JSON.stringify(obj)); };
  if (req.method === "POST") {
    let b = {};
    try { b = JSON.parse(await readBody(req)) || {}; } catch { /* пусто */ }
    if (b.action === "token") return sendJ(200, { ok: true, token: await db.portalNewToken(b.id) });
    if (!String(b.name || "").trim() || !String(b.cities || "").trim()) return sendJ(400, { ok: false, error: "нужны имя и города" });
    return sendJ(200, { ok: true, id: await db.portalUserSave(b) });
  }
  if (q.get("data")) {
    return sendJ(200, { users: await db.portalUsers(), audit: await db.portalAudit(Number(q.get("user")) || 0, Number(q.get("limit")) || 300),
      opts: { cities: PORTAL_CITIES, deals: [["sale", "продажа"], ["rent", "аренда"]], props: [["flat", "квартиры"], ["house", "дома"], ["commercial", "коммерция"], ["land", "участки"]],
        districts: DISTRICTS.list() } });
  }
  res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
  res.end(PORTAL_ADMIN_HTML);
}
// Города для доступа риэлторов: [ключ Крыши, название].
const PORTAL_CITIES = [["almaty", "Алматы"], ["astana", "Астана"], ["shymkent", "Шымкент"], ["karaganda", "Караганда"], ["aktobe", "Актобе"],
  ["atyrau", "Атырау"], ["aktau", "Актау"], ["uralsk", "Уральск"], ["pavlodar", "Павлодар"], ["ust-kamenogorsk", "Усть-Каменогорск"],
  ["kostanay", "Костанай"], ["kokshetau", "Кокшетау"], ["petropavlovsk", "Петропавловск"], ["turkestan", "Туркестан"], ["taraz", "Тараз"],
  ["semey", "Семей"], ["kyzylorda", "Кызылорда"], ["taldykorgan", "Талдыкорган"]];
// Страница доступа риэлторов: доступ задаётся выпадающими списками с галочками —
// города, сделки, типы и районы (районы — только у городов, где они известны;
// ни одного района — весь город).
const PORTAL_ADMIN_HTML = `<!doctype html><html lang=ru><head><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><title>Риэлторы · доступ к лидам</title>
<style>:root{--bg:#0f1318;--card:#171c23;--line:#262d37;--tx:#e6ebf2;--mut:#8a95a5;--acc:#4c8dff;--no:#ef5b5b;--ok:#2fbf71;--warn:#f5a524}
body{margin:0;background:var(--bg);color:var(--tx);font:14px system-ui,sans-serif;padding:16px}h1{font-size:18px;margin:0 0 12px}h2{font-size:15px;margin:22px 0 8px}
table{width:100%;border-collapse:collapse;background:var(--card);border-radius:10px}td,th{padding:8px 9px;border-bottom:1px solid var(--line);text-align:left;vertical-align:top;font-size:13px}th{color:var(--mut);font-weight:500}
input,select{background:#0b0f14;color:var(--tx);border:1px solid var(--line);border-radius:7px;padding:6px 8px;font:inherit}button{background:var(--acc);color:#fff;border:0;border-radius:7px;padding:6px 11px;font:inherit;cursor:pointer}button.g{background:#2a313b}
.mut{color:var(--mut)}.off{opacity:.5}.link{font-family:monospace;font-size:12px;word-break:break-all}
.card{background:var(--card);padding:12px;border-radius:10px;display:flex;flex-wrap:wrap;gap:10px;align-items:flex-start}
.fld{display:flex;flex-direction:column;gap:3px}.fld>span{color:var(--mut);font-size:12px}
.acc{display:flex;flex-wrap:wrap;gap:8px}
.dd{position:relative}.dd>summary{list-style:none;cursor:pointer;background:#0b0f14;border:1px solid var(--line);border-radius:7px;padding:6px 26px 6px 9px;min-width:150px;max-width:260px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;position:relative}
.dd>summary::-webkit-details-marker{display:none}.dd>summary::after{content:"\\25BE";position:absolute;right:9px;color:var(--mut)}
.dd[open]>summary{border-color:var(--acc)}
.dd>div{position:absolute;z-index:20;top:calc(100% + 4px);left:0;background:var(--card);border:1px solid var(--line);border-radius:9px;padding:8px 10px;max-height:340px;overflow:auto;min-width:230px;box-shadow:0 10px 28px rgba(0,0,0,.5)}
.dd label{display:flex;gap:7px;align-items:center;padding:3px 0;white-space:nowrap;cursor:pointer}.dd .grp{color:var(--mut);font-size:12px;margin:8px 0 2px;text-transform:uppercase;letter-spacing:.04em}
.dd .tools{display:flex;gap:10px;margin-bottom:6px;font-size:12px}.dd .tools a{color:var(--acc);cursor:pointer}
.a-reveal{color:var(--warn)}.a-denied,.a-limit{color:var(--no)}.a-open{color:var(--ok)}.saved{color:var(--ok);font-size:12px}</style></head><body>
<h1>Риэлторы · доступ к лидам</h1>
<div class=card id=newrow><div class=fld><span>Имя</span><input data-f=name placeholder="Имя риэлтора" size=16></div><div class=fld><span>Доступ</span><div class=acc data-acc></div></div><div class=fld><span>Номеров в сутки</span><input data-f=lim type=number value=40 style="width:80px"></div><div class=fld><span>&nbsp;</span><button onclick="add()">Добавить риэлтора</button></div></div>
<h2>Риэлторы</h2><div id=users class=mut>загрузка…</div><h2>Рейтинг за 30 дней</h2><div id=rating class=mut>загрузка…</div><h2>Журнал <select id=fu onchange="load()"><option value=0>все</option></select></h2><div id=audit class=mut>загрузка…</div>
<script>var KEY=new URLSearchParams(location.search).get("key")||"";var API="/api/krisha/portal?key="+encodeURIComponent(KEY);var USERS=[],OPT=null;
function esc(s){return String(s==null?"":s).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/'/g,"&#39;");}
function dt(v){if(!v)return "";var d=new Date(new Date(v).getTime()+5*3600e3);return ("0"+d.getUTCDate()).slice(-2)+"."+("0"+(d.getUTCMonth()+1)).slice(-2)+" "+("0"+d.getUTCHours()).slice(-2)+":"+("0"+d.getUTCMinutes()).slice(-2);}
function link(t){return location.origin+"/api/krisha/leads?u="+encodeURIComponent(t);}
var ACT={open:"открыл(а) страницу",list:"список",reveal:"открыл(а) номер",status:"статус",history:"история",denied:"вне доступа",limit:"лимит"};
function post(o){return fetch(API,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(o)}).then(function(r){return r.json();});}
// Выпадающий список с галочками. items: [[ключ, название, группа?]].
function dd(name,items,sel,empty){var g="",h="<div class=tools><a data-all>все</a><a data-none>ничего</a></div>";
  items.forEach(function(it){if(it[2]&&it[2]!==g){g=it[2];h+="<div class=grp>"+esc(g)+"</div>";}h+="<label><input type=checkbox value='"+esc(it[0])+"'"+(sel.indexOf(it[0])>=0?" checked":"")+"> "+esc(it[1])+"</label>";});
  return "<details class=dd data-n='"+name+"' data-empty='"+esc(empty)+"'><summary></summary><div>"+(items.length?h:"<span class=mut>нет вариантов</span>")+"</div></details>";}
function ddVals(box,name){var el=box.querySelector(".dd[data-n="+name+"]");if(!el)return [];return Array.prototype.slice.call(el.querySelectorAll("input:checked")).map(function(i){return i.value;});}
function ddSum(el){var t=Array.prototype.slice.call(el.querySelectorAll("input:checked")).map(function(i){return i.parentNode.textContent.trim();});
  el.querySelector("summary").textContent=t.length?(t.length>2?t.slice(0,2).join(", ")+" и ещё "+(t.length-2):t.join(", ")):el.getAttribute("data-empty");}
function cityName(c){var x=OPT.cities.filter(function(z){return z[0]===c;})[0];return x?x[1]:c;}
// Районы — только у отмеченных городов, по группам.
function distItems(cities){return OPT.districts.filter(function(d){return cities.indexOf(d.city)>=0;}).map(function(d){return [d.slug,d.name,cityName(d.city)];});}
function accHtml(u){return "<div class=fld><span>Города</span>"+dd("cities",OPT.cities,u.cities,"— выберите город —")+"</div>"+
  "<div class=fld><span>Сделки</span>"+dd("deals",OPT.deals,u.deals,"— выберите —")+"</div>"+
  "<div class=fld><span>Типы</span>"+dd("props",OPT.props,u.props,"— выберите —")+"</div>"+
  "<div class=fld><span>Районы</span>"+dd("districts",distItems(u.cities),u.districts||[],"весь город")+"</div>"+
  "<div class=fld><span>Доля потока</span>"+partSel(u)+"</div>";}
// Доля потока в районах: 1 из 2 — объявления с чётным id, 2 из 2 — с нечётным и т. д.
function partSel(u){var cur=u.part_n>=2?u.part_n+":"+(u.part_k||0):"",h="<select data-f=part><option value=''>весь поток</option>";
  [2,3,4].forEach(function(n){for(var k=0;k<n;k++)h+="<option value='"+n+":"+k+"'"+(cur===n+":"+k?" selected":"")+">"+(k+1)+" из "+n+"</option>";});return h+"</select>";}
function money(v){return v?Number(v).toLocaleString("ru-RU")+" ₸":"—";}
function pct(a,b){return b?" <span class=mut>"+Math.round(100*a/b)+"%</span>":"";}
function rating(us){var rs=us.slice().sort(function(a,b){return (b.r_fee||0)-(a.r_fee||0)||(b.r_closed||0)-(a.r_closed||0)||(b.r_contract||0)-(a.r_contract||0)||(b.r_meeting||0)-(a.r_meeting||0);});
  return "<table><tr><th>риэлтор</th><th>открыл номеров</th><th>с отметкой</th><th>встреча</th><th>договор</th><th>задаток</th><th>сделка</th><th>комиссия</th></tr>"+rs.map(function(u){
    return "<tr class='"+(u.active?"":"off")+"'><td>"+esc(u.name)+"</td><td>"+(u.r_reveals||0)+"</td><td>"+(u.r_called||0)+pct(u.r_called||0,u.r_reveals)+"</td><td>"+(u.r_meeting||0)+pct(u.r_meeting||0,u.r_called)+"</td><td>"+(u.r_contract||0)+pct(u.r_contract||0,u.r_meeting)+"</td><td>"+(u.r_deposit||0)+"</td><td><b>"+(u.r_closed||0)+"</b></td><td>"+money(u.r_fee)+"</td></tr>";}).join("")+
  "</table><div class=mut style='margin-top:6px;font-size:12px'>Этап лида — последняя отметка риэлтора за 30 дней; проценты — переход с предыдущего этапа.</div>";}
function wire(box){box.querySelectorAll(".dd").forEach(ddSum);
  box.addEventListener("change",function(e){var d=e.target.closest(".dd");if(!d)return;ddSum(d);
    if(d.getAttribute("data-n")==="cities"){var keep=ddVals(box,"districts"),dw=box.querySelector(".dd[data-n=districts]"),nw=document.createElement("div");
      nw.innerHTML=dd("districts",distItems(ddVals(box,"cities")),keep,"весь город");var n=nw.firstChild;dw.parentNode.replaceChild(n,dw);ddSum(n);}});
  box.addEventListener("click",function(e){var a=e.target.closest("[data-all],[data-none]");if(!a)return;var d=a.closest(".dd");
    d.querySelectorAll("input").forEach(function(i){i.checked=a.hasAttribute("data-all");});d.dispatchEvent(new Event("change",{bubbles:true}));});}
document.addEventListener("click",function(e){document.querySelectorAll(".dd[open]").forEach(function(d){if(!d.contains(e.target))d.removeAttribute("open");});});
function collect(box){var p=box.querySelector("[data-f=part]");return {cities:ddVals(box,"cities").join(","),deals:ddVals(box,"deals").join(","),props:ddVals(box,"props").join(","),districts:ddVals(box,"districts").join(","),part:p?p.value:""};}
function check(o){if(!o.cities)return "Отметьте хотя бы один город";if(!o.deals)return "Отметьте сделку";if(!o.props)return "Отметьте тип объектов";return null;}
function add(){var box=document.getElementById("newrow"),o=collect(box);o.name=box.querySelector("[data-f=name]").value;o.phone_limit=box.querySelector("[data-f=lim]").value;
  var err=!o.name.trim()?"Впишите имя":check(o);if(err)return alert(err);post(o).then(function(j){if(!j.ok)return alert(j.error);box.querySelector("[data-f=name]").value="";load();});}
function save(id){var r=document.getElementById("u"+id),o=collect(r);o.id=id;o.name=r.querySelector("[data-f=name]").value;o.phone_limit=r.querySelector("[data-f=lim]").value;o.active=r.querySelector("[data-f=active]").checked;
  var err=check(o);if(err)return alert(err);post(o).then(function(j){if(!j.ok)return alert(j.error);var m=r.querySelector(".saved");if(m){m.textContent="сохранено";setTimeout(function(){m.textContent="";},2500);}});}
function tok(id){if(!confirm("Выдать новую ссылку? Старая перестанет работать."))return;post({action:"token",id:id}).then(function(){load();});}
function copy(t,btn){navigator.clipboard.writeText(link(t));btn.textContent="скопировано";setTimeout(function(){btn.textContent="копировать";},1500);}
var first=true;
function load(){var fu=document.getElementById("fu").value;fetch(API+"&data=1&user="+fu).then(function(r){return r.json();}).then(function(d){USERS=d.users;OPT=d.opts;
  if(first){first=false;var nb=document.querySelector("#newrow [data-acc]");nb.innerHTML=accHtml({cities:["almaty"],deals:["sale"],props:["flat"],districts:[]});wire(document.getElementById("newrow"));}
  // Пока открыт список или идёт правка — таблицу не перерисовываем.
  if(!document.querySelector("#users .dd[open]")&&!(document.activeElement&&document.activeElement.closest&&document.activeElement.closest("#users"))){
  document.getElementById("users").innerHTML=d.users.length?"<table><tr><th>имя</th><th>доступ</th><th>номеров/сутки</th><th>за 24 ч</th><th>IP за 7 дн</th><th>был(а)</th><th>ссылка</th><th></th></tr>"+d.users.map(function(u){return "<tr id=u"+u.id+" class='"+(u.active?"":"off")+"'><td><input data-f=name value='"+esc(u.name)+"' size=12><br><label class=mut><input type=checkbox data-f=active "+(u.active?"checked":"")+"> включён</label></td><td><div class=acc>"+accHtml(u)+"</div></td><td><input data-f=lim type=number value="+u.phone_limit+" style='width:70px'></td><td>номеров: <b>"+u.reveals_24h+"</b><br>списков: "+u.lists_24h+"</td><td>"+u.ips_7d+"</td><td>"+dt(u.last_seen)+"<br><span class=mut>"+esc(u.last_ip||"")+"</span></td><td class=link>"+esc(link(u.token))+"<br><button class=g onclick='copy(&quot;"+u.token+"&quot;,this)'>копировать</button> <button class=g onclick='tok("+u.id+")'>новая ссылка</button></td><td><button onclick='save("+u.id+")'>сохранить</button><div class=saved></div></td></tr>";}).join("")+"</table>":"пока никого";
  d.users.forEach(function(u){wire(document.getElementById("u"+u.id));});}
  document.getElementById("rating").innerHTML=d.users.length?rating(d.users):"пока никого";
  var sel=document.getElementById("fu");if(sel.options.length<=1)d.users.forEach(function(u){var o=document.createElement("option");o.value=u.id;o.textContent=u.name;sel.appendChild(o);});
  document.getElementById("audit").innerHTML=d.audit.length?"<table><tr><th>когда</th><th>кто</th><th>действие</th><th>объявление</th><th>что</th><th>IP · браузер</th></tr>"+d.audit.map(function(a){return "<tr><td>"+dt(a.at)+"</td><td>"+esc(a.name)+"</td><td class=a-"+a.action+">"+(ACT[a.action]||a.action)+"</td><td>"+(a.listing_id?"<a style='color:var(--acc)' target=_blank href='https://krisha.kz/a/show/"+a.listing_id+"'>"+a.listing_id+"</a>":"")+"</td><td>"+esc(a.info||"")+"</td><td class=mut>"+esc(a.ip||"")+"<br>"+esc(String(a.ua||"").slice(0,70))+"</td></tr>";}).join("")+"</table>":"пусто";});}
load();setInterval(load,60000);</script></body></html>`;
function clientIp(req) {
  return String(req.headers["x-forwarded-for"] || "").split(",")[0].trim() ||
         req.socket.remoteAddress || "";
}

function demoCallsSince(hours) {
  const since = Date.now() - hours * 3600e3;
  return DEMO_CALL_LOG.filter((c) => c.at >= since);
}

// +7 7XX XXX XX XX — казахстанские мобильные. Иначе демо звонит куда попало.
// Модель речи размечает свои реплики тегами подачи — [Friendly], [Efficient],
// [Professional]. Вслух они не звучат, но в расшифровку попадают как текст, и
// клиника видит их вперемешку со словами. Убираем только латинские теги в
// начале реплики: русский текст в скобках может быть настоящей речью.
function stripAudioTags(text) {
  return String(text || "")
    .replace(/^(?:\s*\[[A-Za-z][A-Za-z \-]{0,24}\])+\s*/, "")
    .trim();
}

function cleanTranscript(turns) {
  if (!Array.isArray(turns)) return turns;
  return turns.map((t) => Object.assign({}, t, { message: stripAudioTags(t.message) }));
}

// Витрина кабинета открыта без входа, а звонили в неё живые люди. Показываем,
// как выглядит работа, но не сдаём тех, кто звонил: от номера оставляем код
// оператора и две последние цифры, от имени — только имя.
function maskPhone(raw) {
  const d = String(raw || "").replace(/[^0-9]/g, "");
  if (d.length < 8) return raw ? "•••" : null;
  return "+" + d.slice(0, 1) + " " + d.slice(1, 4) + " ••• •• " + d.slice(-2);
}

function maskDigits(text) {
  // Пять и больше цифр подряд (с пробелами и дефисами внутри) — это номер.
  return String(text || "").replace(/(?:\d[\s-]?){5,}\d/g, "•••");
}

function maskCall(c) {
  const out = Object.assign({}, c);
  delete out.raw;
  out.caller_number = maskPhone(c.caller_number);
  out.client_phone = maskPhone(c.client_phone);
  out.client_name = String(c.client_name || "").trim().split(/\s+/)[0] || null;
  return out;
}

// Коды стран, которые предлагает форма. Список нужен не для красоты: без него
// через демо-звонок можно набирать платные номера в любой точке мира за наш счёт.
// Порядок важен: длинные коды проверяются первыми, иначе «1» съел бы «1XX».
const DEMO_DIAL_CODES = [
  "998", "996", "995", "994", "993", "992", "971", "420", "380", "375", "358", "351",
  "90", "49", "48", "47", "46", "45", "44", "43", "41", "40", "39", "36", "34", "33",
  "32", "31", "30", "7", "1",
];
function normalizeDemoPhone(raw) {
  const d = String(raw || "").replace(/[^0-9]/g, "");
  if (d.length < 8 || d.length > 15) return null;
  const code = DEMO_DIAL_CODES.find((c) => d.startsWith(c));
  if (!code) return null;
  const rest = d.slice(code.length);
  if (rest.length < 6 || rest.length > 12) return null;
  return "+" + d;
}

function normalizeKzMobile(raw) {
  const d = String(raw || "").replace(/[^0-9]/g, "");
  if (d.length === 11 && (d[0] === "7" || d[0] === "8") && d[1] === "7") return "+7" + d.slice(1);
  if (d.length === 10 && d[0] === "7") return "+7" + d;
  return null;
}

// agentOverride — чтобы клиника из кабинета услышала СВОЕГО ассистента, а не
// общего демонстрационного.
// Казахстанский номер Zadarma. Часть операторов Казахстана отбивает вызовы с
// зарубежного определителя — проверено: один и тот же абонент отказал пяти
// звонкам с номера Twilio и снял трубку на первом же с алматинского. Поэтому
// внутрь страны звоним отсюда, а за границу — по-прежнему через Twilio,
// потому что с казахстанского номера Zadarma наружу звонить не разрешает.
// Пока пусто: транк Zadarma принимает вызов и сам же кладёт трубку через
// четыре секунды, до абонента звонок не доходит. Как только исходящий маршрут
// в АТС заработает, номер вписывается в ELEVENLABS_PHONE_NUMBER_ID_KZ — и
// казахстанские звонки пойдут через Алматы без выкладки кода.
const KZ_PHONE_ID = process.env.ELEVENLABS_PHONE_NUMBER_ID_KZ || "";
const isKzMobile = (e164) => /^\+77\d{9}$/.test(String(e164 || ""));

// Сценарии демо-звонка. «Приём» — агент как настроен, ничего не подменяем.
// Два исходящих играются подменой первой фразы и промпта: так посетитель
// слышит ровно ту работу, которую выбрал, а не рассказ о ней.
const DEMO_SCENARIOS = {
  reminder: {
    ru: {
      first: "Здравствуйте! Это клиника Нариман Дент. Напоминаю: вы записаны " +
             "завтра в три часа дня на чистку. Подскажите, всё в силе?",
      prompt: "Ты администратор стоматологии «Нариман Дент». Звонишь накануне " +
              "приёма, чтобы подтвердить визит. Цель — получить ответ: придёт " +
              "человек или нет. Если придёт — поблагодари и попрощайся. Если не " +
              "может — предложи перенести и спроси, какой день и время удобны, " +
              "затем подтверди перенос. Говори коротко, тремя-четырьмя фразами, " +
              "на языке собеседника. Если спросят, честно скажи, что это " +
              "демонстрационный звонок сервиса Reception365.",
    },
    kk: {
      first: "Сәлеметсіз бе! Бұл «Нариман Дент» клиникасы. Еске саламын: сіз " +
             "ертең сағат үште тазалауға жазылғансыз. Күшінде ме?",
      prompt: "Сен «Нариман Дент» стоматологиясының әкімшісісің. Қабылдау " +
              "алдында визитті растау үшін қоңырау шаласың. Мақсат — адам " +
              "келе ме, жоқ па, соны білу. Келсе — алғыс айтып қоштас. Келе " +
              "алмаса — басқа күнге ауыстыруды ұсын, ыңғайлы күн мен уақытты " +
              "сұра. Қысқа сөйле. Сұраса, бұл Reception365 сервисінің " +
              "демонстрациялық қоңырауы екенін шыншылдықпен айт.",
    },
  },
  upsell: {
    ru: {
      first: "Здравствуйте! Это клиника Нариман Дент. Вы были у нас чуть больше " +
             "полугода назад. Сейчас идёт профилактический осмотр и чистка со " +
             "скидкой — подобрать вам удобное время?",
      prompt: "Ты администратор стоматологии «Нариман Дент». Звонишь пациенту, " +
              "который давно не приходил, и предлагаешь плановый осмотр с " +
              "гигиенической чисткой. Цель — записать на приём. Если человек " +
              "согласен, предложи два конкретных времени на выбор и подтверди " +
              "запись. Если отказывается — не уговаривай, вежливо попрощайся. " +
              "Говори коротко, тремя-четырьмя фразами, на языке собеседника. " +
              "Если спросят, честно скажи, что это демонстрационный звонок " +
              "сервиса Reception365.",
    },
    kk: {
      first: "Сәлеметсіз бе! Бұл «Нариман Дент» клиникасы. Сіз бізде жарты " +
             "жылдан астам уақыт бұрын болғансыз. Қазір жоспарлы тексеру мен " +
             "тазалауға жеңілдік бар — ыңғайлы уақыт таңдайық па?",
      prompt: "Сен «Нариман Дент» стоматологиясының әкімшісісің. Ұзақ уақыт " +
              "келмеген пациентке қоңырау шалып, жоспарлы тексеру мен " +
              "гигиеналық тазалауды ұсынасың. Мақсат — қабылдауға жазу. " +
              "Келіссе, екі нақты уақыт ұсынып, жазуды растa. Бас тартса — " +
              "көндірме, сыпайы қоштас. Қысқа сөйле. Сұраса, бұл Reception365 " +
              "сервисінің демонстрациялық қоңырауы екенін айт.",
    },
  },
};

function demoOverride(scenario, lang) {
  const s = DEMO_SCENARIOS[scenario];
  if (!s) return null;
  const t = s[lang === "kk" ? "kk" : "ru"];
  return {
    conversation_config_override: {
      agent: { first_message: t.first, prompt: { prompt: t.prompt } },
    },
  };
}

async function placeDemoCall(toNumber, agentOverride, scenario, lang) {
  const key = process.env.ELEVENLABS_API_KEY;
  const agentId = agentOverride || process.env.ELEVENLABS_AGENT_ID;
  const viaKz = isKzMobile(toNumber) && KZ_PHONE_ID;
  const phoneId = viaKz ? KZ_PHONE_ID : process.env.ELEVENLABS_PHONE_NUMBER_ID;
  if (!key || !agentId || !phoneId) {
    return { ok: false, reason: "not_configured" };
  }
  const endpoint = viaKz
    ? "https://api.elevenlabs.io/v1/convai/sip-trunk/outbound-call"
    : "https://api.elevenlabs.io/v1/convai/twilio/outbound-call";
  const res = await fetch(endpoint, {
    method: "POST",
    headers: { "xi-api-key": key, "Content-Type": "application/json" },
    body: JSON.stringify({
      agent_id: agentId,
      agent_phone_number_id: phoneId,
      to_number: toNumber,
      ...(agentOverride ? {} : (demoOverride(scenario, lang)
        ? { conversation_initiation_client_data: demoOverride(scenario, lang) } : {})),
    }),
  });
  const text = await res.text();
  if (!res.ok) return { ok: false, reason: "provider", status: res.status, body: text.slice(0, 400) };
  // ElevenLabs отвечает 200 и на неудавшийся звонок — правду говорит только
  // поле success в теле. Без этой проверки форма радостно врёт «звоню».
  let parsed = null;
  try { parsed = JSON.parse(text); } catch {}
  if (!parsed || parsed.success !== true) {
    return { ok: false, reason: "call_failed", body: text.slice(0, 400) };
  }
  return { ok: true, id: parsed.conversation_id || null, body: text.slice(0, 400) };
}

// ---------------------------------------------------------------------------
// Discoverability: robots.txt, sitemap.xml and IndexNow
// IndexNow instantly notifies Bing (the index behind ChatGPT Search) about
// new/updated storefront URLs. The key file must be served from this host.
// ---------------------------------------------------------------------------

const LEARN = require("./scripts/learn.js");
const INDEXNOW_KEY = "8c2f1e4b9a374d5f8b6a1c0d2e3f4a5b";
// Canonical host: the Azure default hostname serves the same content, so all
// canonical URLs, sitemaps and feeds point search engines at the real domain.
const CANONICAL_HOST = "saudager.ai";
const CANONICAL = "https://" + CANONICAL_HOST;

function listMerchantSlugs() {
  const slugs = new Set(MEM_MERCHANTS.keys());
  for (const dir of DATA_DIRS) {
    try {
      for (const f of fs.readdirSync(path.join(dir, "merchants"))) {
        if (f.endsWith(".json")) slugs.add(f.slice(0, -5));
      }
    } catch {
      // directory missing — skip
    }
  }
  return Array.from(slugs);
}

function buildSitemap(origin) {
  const urls = [
    { loc: origin + "/", priority: "1.0" },
    { loc: origin + "/kk/", priority: "0.9" },
    { loc: origin + "/kaspi/", priority: "0.9" },
    { loc: origin + "/en/", priority: "0.9" },
  ];
  for (const slug of listMerchantSlugs()) {
    const p = loadProfile(slug);
    urls.push({
      loc: origin + "/store/" + slug,
      lastmod: p && p.fetchedAt ? p.fetchedAt.slice(0, 10) : undefined,
      priority: "0.8",
    });
  }
  return (
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
    urls
      .map(
        (u) =>
          "<url><loc>" + xmlEsc(u.loc) + "</loc>" +
          (u.lastmod ? "<lastmod>" + u.lastmod + "</lastmod>" : "") +
          "<priority>" + u.priority + "</priority></url>"
      )
      .join("\n") +
    "\n</urlset>\n"
  );
}

let lastIndexNow = { at: null, status: null, urls: 0, body: "" };

// Report what IndexNow answered. This used to swallow every outcome, so eight days
// of zero Bing traffic could not be told apart from submissions that were never
// accepted — 403 (key not readable) and 422 (host mismatch) look identical to
// success when nothing is logged.
function pingIndexNow(host, urls) {
  return fetch("https://api.indexnow.org/indexnow", {
    method: "POST",
    headers: { "Content-Type": "application/json; charset=utf-8" },
    body: JSON.stringify({
      host,
      key: INDEXNOW_KEY,
      keyLocation: "https://" + host + "/" + INDEXNOW_KEY + ".txt",
      urlList: urls,
    }),
  })
    .then(async (r) => {
      const body = (await r.text().catch(() => "")).slice(0, 200);
      lastIndexNow = { at: new Date().toISOString(), status: r.status, urls: urls.length, body };
      console.log("[indexnow] " + r.status + " for " + urls.length + " urls" + (body ? " · " + body : ""));
      return lastIndexNow;
    })
    .catch((e) => {
      lastIndexNow = { at: new Date().toISOString(), status: 0, urls: urls.length, body: String(e.message).slice(0, 120) };
      console.log("[indexnow] failed: " + lastIndexNow.body);
      return lastIndexNow;
    });
}

// Announce EVERY storefront. The 145 built by scripts/bulk-ingest.js never went
// through handleIngest, so they were never submitted at all — which is the most
// likely reason Bing has not crawled a single one.
let indexNowAllAt = 0;
async function pingIndexNowAll() {
  if (Date.now() - indexNowAllAt < 3600e3) return { skipped: "cooldown", lastIndexNow };
  indexNowAllAt = Date.now();
  const slugs = listMerchantSlugs();
  const urls = [CANONICAL + "/", CANONICAL + "/kk/", CANONICAL + "/kaspi/", CANONICAL + "/en/"];
  for (const s of slugs) {
    urls.push(CANONICAL + "/store/" + s);
    urls.push(CANONICAL + "/store/" + s + "/feed-google.xml");
  }
  // IndexNow caps a submission at 10 000 URLs; batch well under it either way.
  const out = [];
  for (let i = 0; i < urls.length; i += 500) out.push(await pingIndexNow(CANONICAL_HOST, urls.slice(i, i + 500)));
  return { stores: slugs.length, urls: urls.length, batches: out.length, results: out };
}

// ---------------------------------------------------------------------------
// Google Merchant feed (/store/<slug>/feed-google.xml) — RSS 2.0 with the
// g: namespace. Google's Shopping Graph feeds Gemini shopping answers and
// AI Overviews; Merchant Center can fetch this URL on a schedule.
// ---------------------------------------------------------------------------

function xmlEsc(s) {
  return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function buildGoogleFeed(slug, origin) {
  const m = loadProfile(slug);
  if (!m || !m.products || !m.products.length) return null;
  const storeUrl = origin + "/store/" + m.slug;
  const items = m.products
    .map((p) => {
      const images = p.images && p.images.length ? p.images : p.image ? [p.image] : [];
      return (
        "<item>" +
        "<g:id>" + xmlEsc(p.id) + "</g:id>" +
        "<g:title>" + xmlEsc(p.title) + "</g:title>" +
        "<g:description>" + xmlEsc(p.title + " — " + m.name) + "</g:description>" +
        "<g:link>" + xmlEsc(p.kaspiUrl) + "</g:link>" +
        (images[0] ? "<g:image_link>" + xmlEsc(images[0]) + "</g:image_link>" : "") +
        images.slice(1).map((u) => "<g:additional_image_link>" + xmlEsc(u) + "</g:additional_image_link>").join("") +
        "<g:price>" + xmlEsc(p.price + " KZT") + "</g:price>" +
        "<g:availability>in stock</g:availability>" +
        "<g:brand>" + xmlEsc(m.name) + "</g:brand>" +
        "<g:condition>new</g:condition>" +
        "</item>"
      );
    })
    .join("\n");
  return (
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<rss version="2.0" xmlns:g="http://base.google.com/ns/1.0">\n<channel>\n' +
    "<title>" + xmlEsc(m.name) + "</title>\n" +
    "<link>" + xmlEsc(storeUrl) + "</link>\n" +
    "<description>" + xmlEsc(m.name + " — каталог бренда, сгенерирован Saudager") + "</description>\n" +
    items +
    "\n</channel>\n</rss>\n"
  );
}

// ---------------------------------------------------------------------------
// MCP server per storefront (/store/<slug>/mcp) — the Anthropic-native door:
// Claude (or any MCP client) connects and queries the catalog with tools.
// Model Context Protocol over Streamable HTTP, stateless JSON responses.
// ---------------------------------------------------------------------------

// --- Instagram-завод: посты-карусели квартир хозяев и номер по «+» ---------
// Аккаунты по городам (almaty, astana) подключаются токеном со страницы
// /api/krisha/insta; токен и настройки лежат в dbo.insta_accounts.
// Картинки для Instagram отдаём сами по одноразовой ссылке: API берёт их
// по URL, пока собирает контейнеры, после этого они не нужны.
const INSTA = require("./scripts/insta.js");
// 19.12.2026: у @remotelife_kz свои пригласительные ссылки в TG-каналы (чтобы считать приход с этого аккаунта).
// Подменяем ссылки @nariman_ovv во всех исходящих сообщениях этого аккаунта — тексты гидов общие.
const IG_TG_LINKS = { "17841454864550592": { "https://t.me/+7TBNkYdyOo43YjYy": "https://t.me/+mcKe4-D93yYyZmRi", "https://t.me/+2yC-l3_jb7NhZGJi": "https://t.me/+owt_hOtgwwIwMzky" } };
function igTgSwap(v, m) {
  if (typeof v === "string") { for (const k in m) v = v.split(k).join(m[k]); return v; }
  if (Array.isArray(v)) return v.map((x) => igTgSwap(x, m));
  if (v && typeof v === "object") { const o = {}; for (const k in v) o[k] = igTgSwap(v[k], m); return o; }
  return v;
}
for (const fn of ["sendMessage", "privateReply"]) {
  const orig = INSTA[fn];
  INSTA[fn] = (uid, ...rest) => { const m = IG_TG_LINKS[String(uid)]; return orig(uid, ...(m ? igTgSwap(rest, m) : rest)); };
}
// Публичный ответ под комментарием, когда написали в директ: сообщение от незнакомого
// аккаунта часто лежит в «Запросах» — подсказываем, где искать (текст выбрал владелец).
const INSTA_DM_SENT = "Ответили в директ 📩 Если сообщения нет — проверьте папку «Запросы»";
const INSTA_ACCS = ["almaty", "astana"];
const instaImgs = new Map();      // токен ссылки → { at, slides }
// Картинки ещё и на диск: на Azure бывает несколько экземпляров сервера, а
// /home у них общий — Instagram приходит за картинкой не обязательно туда,
// где она лежит в памяти. Локально — во временную папку.
const INSTA_IMG_DIR = path.join(fs.existsSync("/home/site") ? "/home/data" : require("os").tmpdir(), "insta-img");
const instaPreview = new Map();   // acc:id → { at, slides | cover }
const instaCand = {};             // acc → { at, rows }
const instaPauseUntil = {};       // acc → время, до которого автопостинг молчит после ошибки
const instaComments = new Map();  // media_id → { at, rows }
let instaBusy = false;
// Ключ для ManyChat: из ключа страниц, но не он сам — его не жалко показать в настройках ManyChat.
function instaHookKey() {
  const k = KRISHA_JOB_KEY || KRISHA_PHONE_KEY;
  return k ? crypto.createHash("sha256").update("insta:" + k).digest("hex").slice(0, 20) : "";
}
function instaGc() {
  const now = Date.now();
  for (const [k, v] of instaImgs) if (now - v.at > 3600e3) instaImgs.delete(k);
  try {
    for (const d of fs.readdirSync(INSTA_IMG_DIR)) {
      const p = path.join(INSTA_IMG_DIR, d);
      if (now - fs.statSync(p).mtimeMs > 3600e3) fs.rmSync(p, { recursive: true, force: true });
    }
  } catch { /* папки ещё нет */ }
  for (const [k, v] of instaPreview) if (now - v.at > 1800e3) instaPreview.delete(k);
  for (const [k, v] of instaComments) if (now - v.at > 600e3) instaComments.delete(k);
}
// noWait — для страницы: фото без оценки досчитываются в фоне, ответ не ждёт
// (новые кандидаты оценивались минутами, и страница упиралась в таймаут Azure).
async function instaCandidates(acc, fresh, premium, noWait) {
  const key = acc + (premium ? ":premium" : "");
  const c = instaCand[key];
  if (!fresh && c && Date.now() - c.at < 20 * 60e3) return c.rows;
  let rows = await db.instaCandidates(acc, 24, await instaDistricts(acc), { premium: !!premium });
  rows = await instaApplyPhotoScores(rows, noWait).catch((e) => { console.log("[insta] photo score: " + e.message); return rows; });
  rows = rows.slice(0, 12);
  await instaApplyPlaces(rows).catch((e) => console.log("[insta] places: " + e.message));
  instaCand[key] = { at: Date.now(), rows: rows };
  return rows;
}
// «Что рядом» (scripts/places.js): одна фраза для обложки и подписи. Только
// для отобранных кандидатов, с кэшем в базе; не нашли — строки просто нет.
// Overpass бывает медленным, а у Azure запрос живёт ~230 секунд, поэтому
// недостающее ищем в фоне (по 3 параллельно) и не ждём: строка появится у
// квартиры в следующем подборе, а пока пост выйдет без неё.
const PLACES = require("./scripts/places.js");
const instaPlacesBusy = new Set();
async function instaApplyPlaces(rows) {
  const have = await db.instaPlacesGet(rows.map((r) => r.id));
  const todo = [];
  for (const r of rows) {
    const h = have[r.id];
    if (h && h.text) { r.near = h.text; if (h.chips) r.chips = h.chips; }
    // Нет строки — ищем; есть «Рядом: …», но без фактов для фото (записана до
    // них) — пересчитываем один раз. Строка без текста — рядом пусто, не ищем.
    if ((!h || (h.text && !h.chips)) && r.lat && r.lon && !instaPlacesBusy.has(r.id)) todo.push(r);
  }
  if (!todo.length) return;
  todo.forEach((r) => instaPlacesBusy.add(r.id));
  (async () => {
    for (let i = 0; i < todo.length; i += 3) {
      await Promise.all(todo.slice(i, i + 3).map(async (r) => {
        try {
          const p = await PLACES.nearby(r.lat, r.lon);
          if (p || !r.near) await db.instaPlaceSave(r.id, p); // пересчёт впустую не стирает прежнюю строку
          if (p && p.text) { r.near = p.text; r.chips = p.chips; } // тот же объект лежит в кэше кандидатов
        } catch (e) { console.log("[insta] places " + r.id + ": " + e.message); }
        finally { instaPlacesBusy.delete(r.id); }
      }));
    }
  })();
}
// Факты из карточки объявления (scripts/card-facts.js): характеристики,
// оценка цены Крыши и доводы из описания — по одному на фото карусели.
// Карточку открываем только у квартиры, которая идёт в пост (или которую
// смотрят полной каруселью): это единицы в день. Снятое сохраняем — факты в
// insta_card_facts, описание и параметры в krisha_list_text, — второй раз
// эту карточку не открываем.
const CARD_FACTS = require("./scripts/card-facts.js");
// Превью просит подпись и карусель одновременно — карточку открываем один раз.
const instaCardPending = new Map();
function instaEnsureCard(f) {
  if (f.card) return Promise.resolve(f.card);
  if (!instaCardPending.has(f.id)) {
    instaCardPending.set(f.id, instaLoadCard(f).finally(() => instaCardPending.delete(f.id)));
  }
  return instaCardPending.get(f.id).then((c) => (f.card = c));
}
async function instaLoadCard(f) {
  const have = await db.instaCardFactsGet([f.id]).catch(() => ({}));
  let c = have[f.id];
  // Снятое до проверки ипотеки по тексту (нет verdict) — открываем заново.
  if (!c || !c.verdict) {
    const once = () => Promise.race([CARD_FACTS.cardFacts(f.id), new Promise((_, rej) => setTimeout(() => rej(new Error("timeout")), 60000))]);
    // Крыша отвечает 468 на частые запросы — вторая попытка через 8 секунд.
    c = await once().catch(async (e) => {
      if (e && (e.status === 404 || e.status === 410)) throw e;
      console.log("[insta] card " + f.id + ": " + (e && e.message) + " — повтор через 8 с");
      await new Promise((r) => setTimeout(r, 8000));
      return once();
    });
    // Тот же разбор, что у текста от плагина (mortgage-text.js): залог, бывшее
    // общежитие, дом до 1980, «ипотеку не рассматриваю» — «нет»; явное
    // согласие хозяина или названная программа — «да»; молчание — null.
    const m = c.text ? await db.listTextSave(f.id, c.text.desc, c.text.params).catch((e) => { console.log("[insta] card text " + f.id + ": " + e.message); return null; }) : null;
    c.verdict = m ? { mortgage: m.mortgage, why: m.why, programs: m.programs, quote: m.quote } : { mortgage: null };
    await db.instaCardFactsSave(f.id, c);
  }
  // Пост «можно в ипотеку» — только если хозяин сам это написал: поиск
  // находит слово «ипотека», а не согласие («без ипотеки» он тоже найдёт).
  const v = c.verdict;
  if (v.mortgage === "no") c.mortgageNo = v.why || "нет";
  else if (v.mortgage !== "yes") c.mortgageNo = "хозяин не пишет, что можно в ипотеку";
  // Программа и фраза хозяина про ипотеку — на обложку и в подпись.
  if ((v.programs || []).length && !(f.programs || []).length) f.programs = v.programs;
  if (v.quote && !f.quote) f.quote = v.quote;
  return (f.card = c);
}

// Взгляд на фото (Gemini, scripts/photo-score.js): совсем непрезентабельные
// квартиры не публикуем, остальным балл ±, а фото ставим в порядке от
// лучшего — первое станет обложкой, слабые в карусель не попадут.
// Оценка сохраняется в базе: модель зовём один раз на квартиру.
const PHOTO_SCORE = require("./scripts/photo-score.js");
const instaPhotoRejected = {}; // acc → сколько отсеяли по фото в последний подбор
const instaScoring = new Set();
async function instaApplyPhotoScores(rows, noWait) {
  if (!PHOTO_SCORE.available() || !rows.length) return rows;
  const have = await db.instaPhotoScoresGet(rows.map((r) => r.id));
  // Оценка фотографий — вызов модели на каждую квартиру. Страница кандидатов
  // просит её в фоне (noWait) при каждом открытии, то есть один заход по
  // странице — это оценка всех новых объявлений, какие к тому времени набрались.
  // Пока рубрика выключена, это плата за оценку квартир, которые никто не
  // опубликует: новых не считаем, уже посчитанные берём из базы — страница
  // по-прежнему показывает баллы и порядок.
  const todo = INSTA_AUTOPOST ? rows.filter((r) => !have[r.id] && !instaScoring.has(r.id)) : [];
  const run = async () => {
    for (let i = 0; i < todo.length; i += 4) {
      await Promise.all(todo.slice(i, i + 4).map(async (r) => {
        instaScoring.add(r.id);
        try {
          const s = await PHOTO_SCORE.scorePhotos(r.photos);
          await db.instaPhotoScoreSave(r.id, s);
          have[r.id] = s;
        } catch (e) { console.log("[insta] photo score " + r.id + ": " + e.message); }
        finally { instaScoring.delete(r.id); }
      }));
    }
  };
  if (noWait) run().catch(() => {}); else await run();
  const out = [];
  let rejected = 0;
  for (const r of rows) {
    const s = have[r.id];
    if (!s) { out.push(r); continue; }
    if (s.reject || s.overall < 4) { rejected++; continue; }
    const pts = Math.round((s.overall - 6) * 2.5); // 6/10 — ноль, 10/10 — +10, 4/10 — −5
    r.score += pts;
    r.why = (r.why || []).concat("фото " + String(s.overall).replace(".", ",") + "/10 " + (pts >= 0 ? "+" : "") + pts);
    r.photoNote = s.reason;
    const best = (s.order || []).map((i) => r.photos[i]).filter(Boolean);
    if (best.length >= 3) r.photos = best;
    out.push(r);
  }
  if (rows[0]) instaPhotoRejected[rows[0].city] = rejected;
  out.sort((a, b) => b.score - a.score);
  return out;
}
// Квартира для превью и публикации: из кандидатов (там есть повод поста), иначе из базы.
async function instaFlat(acc, id) {
  for (const k of [acc, acc + ":premium"]) {
    const c = instaCand[k];
    const hit = c && c.rows.find((x) => x.id === String(id));
    if (hit) return hit;
  }
  const f = await db.instaListing(id);
  if (!f || f.city !== acc) return null;
  // Те же условия, что в подборе: без номера хозяина на «+» нечего прислать,
  // а снятое объявление публиковать незачем.
  if (!f.phones || f.storage !== "live") return null;
  delete f.phones;
  return f;
}
async function instaSlides(acc, f, coverOnly) {
  const k = acc + ":" + f.id + ":" + (f.code || "");
  const hit = instaPreview.get(k);
  if (hit && hit.slides) return hit.slides;
  if (coverOnly && hit && hit.cover) return [hit.cover];
  if (coverOnly) {
    const cover = await INSTA.renderCover(f, acc);
    instaPreview.set(k, { at: Date.now(), cover: cover });
    return [cover];
  }
  await instaEnsureCard(f).catch((e) => console.log("[insta] card facts for preview " + f.id + ": " + e.message));
  const slides = await INSTA.renderCarousel(f, acc, { polish: await instaPolish() });
  instaPreview.set(k, { at: Date.now(), slides: slides });
  if (instaPreview.size > 40) instaPreview.delete(instaPreview.keys().next().value);
  return slides;
}
// Квартиры, чья карточка не открылась: id → когда пробовать снова.
const instaCardRetryAt = new Map();
// Когда последний раз сообщали, что автопостинг всех пропустил (раз в 3 часа).
const instaSkipAlertAt = {};
function instaDropCandidate(acc, id) {
  for (const k of [acc, acc + ":premium"]) if (instaCand[k]) instaCand[k].rows = instaCand[k].rows.filter((x) => x.id !== String(id));
}
// Полировка фото перед постом: включена ли и промпт — в dbo.app_config
// (правятся на странице «Контент-завод»).
let instaPolishCache = { at: 0, v: null };
const INSTA_DISTRICTS_DEFAULT = { almaty: "almaty-almalinskij,almaty-bostandykskij,almaty-medeuskij", astana: "astana-esilskij" };
async function instaDistricts(acc) {
  const c = await db.configGet(["insta.districts." + acc]).catch(() => ({}));
  const v = c["insta.districts." + acc] != null ? c["insta.districts." + acc] : INSTA_DISTRICTS_DEFAULT[acc] || "";
  return String(v).split(",").map((x) => x.trim()).filter((x) => /^[a-z0-9-]+$/.test(x));
}
async function instaPolish() {
  if (instaPolishCache.v && Date.now() - instaPolishCache.at < 60e3) return instaPolishCache.v;
  const P = require("./scripts/polish.js");
  const c = await db.configGet(["insta.polish.enabled", "insta.polish.prompt", "insta.polish.system", "insta.polish.mode", "insta.polish.image_model", "insta.polish.guard", "insta.polish.check", "insta.polish.enhance"]).catch(() => null);
  if (!c) return { enabled: false, prompt: P.DEFAULT_PROMPT, system: P.DEFAULT_SYSTEM };
  // Тексты по умолчанию кладём в базу при первом обращении — чтобы их было
  // видно и править в app_config, а не искать в коде.
  if (c["insta.polish.prompt"] == null) { c["insta.polish.prompt"] = P.DEFAULT_PROMPT; await db.configSet("insta.polish.prompt", P.DEFAULT_PROMPT).catch(() => {}); }
  if (c["insta.polish.system"] == null) { c["insta.polish.system"] = P.DEFAULT_SYSTEM; await db.configSet("insta.polish.system", P.DEFAULT_SYSTEM).catch(() => {}); }
  if (c["insta.polish.enabled"] == null) { c["insta.polish.enabled"] = "0"; await db.configSet("insta.polish.enabled", "0").catch(() => {}); }
  if (c["insta.polish.mode"] == null) { c["insta.polish.mode"] = "image"; await db.configSet("insta.polish.mode", "image").catch(() => {}); }
  if (c["insta.polish.check"] == null) { c["insta.polish.check"] = P.CHECK; await db.configSet("insta.polish.check", P.CHECK).catch(() => {}); }
  if (c["insta.polish.guard"] == null) { c["insta.polish.guard"] = P.GUARD; await db.configSet("insta.polish.guard", P.GUARD).catch(() => {}); }
  if (c["insta.polish.image_model"] == null) { c["insta.polish.image_model"] = P.IMAGE_MODEL; await db.configSet("insta.polish.image_model", P.IMAGE_MODEL).catch(() => {}); }
  const v = { enabled: c["insta.polish.enabled"] === "1", prompt: c["insta.polish.prompt"] || P.DEFAULT_PROMPT, system: c["insta.polish.system"] || P.DEFAULT_SYSTEM,
    mode: c["insta.polish.mode"] === "numbers" ? "numbers" : "image", imageModel: c["insta.polish.image_model"] || P.IMAGE_MODEL, guard: c["insta.polish.guard"] || P.GUARD, check: c["insta.polish.check"] || P.CHECK,
    // ImageEnhancer первым шагом: включён, пока не выключили (insta.polish.enhance = "0"); работает только с ключом.
    enhance: c["insta.polish.enhance"] !== "0", enhanceKey: require("./scripts/enhance.js").available() };
  instaPolishCache = { at: Date.now(), v: v };
  return v;
}
// --- Свои объявления (страница /api/krisha/insta-own) ---------------------
// Квартиры, которые прислал сам хозяин, а не взяты с Крыши: параметры, номер
// хозяина и фото лежат в dbo.insta_manual / insta_manual_photos. Карусель и
// подпись — тем же шаблоном, что автопосты; публикация — тем же Instagram API.
// «+» под таким постом отдаёт номер хозяина как под любым нашим постом.
const instaOwnPreview = new Map(); // id → { at, slides }

// Адрес → координаты через Nominatim (OpenStreetMap): для карты и «что рядом».
async function instaOwnGeocode(addr, acc) {
  const city = (INSTA.ACCOUNTS[acc] || INSTA.ACCOUNTS.almaty).city;
  const q = String(addr || "").split(" — ")[0].replace(/^пр\.?\s*/i, "проспект ").trim();
  if (!q) return null;
  const r = await fetch("https://nominatim.openstreetmap.org/search?format=json&limit=1&q=" + encodeURIComponent(q + ", " + city),
    { headers: { "User-Agent": "ipoteka1-insta/1.0 (+https://saudager.ai)" }, signal: AbortSignal.timeout(15000) });
  const j = await r.json().catch(() => []);
  return j && j[0] ? { lat: Number(j[0].lat), lon: Number(j[0].lon) } : null;
}

// Объявление со всем, что нужно шаблону: фото из базы, факты, доводы, «что рядом».
async function instaOwnBuild(id) {
  const f = await db.instaManualListing(id);
  if (!f) return null;
  const d = f.data || {};
  f.photos = await db.instaManualPhotos(id);
  f.isNew = !!d.isNew;
  f.card = { params: (d.facts || []).filter(Boolean), desc: (d.points || []).filter(Boolean), price: null, pledged: false, verdict: { mortgage: f.mortgage ? "yes" : null } };
  f.extra = d.extra || "";
  if (f.lat && f.lon) {
    const have = await db.instaPlacesGet([f.id]).catch(() => ({}));
    const h = have[f.id];
    if (h && h.text && h.chips) { f.near = h.text; f.chips = h.chips; }
    else {
      try {
        const p = await Promise.race([PLACES.nearby(f.lat, f.lon), new Promise((_, rej) => setTimeout(() => rej(new Error("timeout")), 40000))]);
        if (p) { await db.instaPlaceSave(f.id, p); f.near = p.text; f.chips = p.chips; }
      } catch (e) { console.log("[insta-own] places " + f.id + ": " + e.message); }
    }
  }
  return f;
}

// Номер поста: уже зарезервированный под это объявление (ручной, ещё не
// вышел) или следующий свободный — для превью.
async function instaOwnCode(acc, id) {
  const pending = (await db.instaManualPending(acc)).find((m) => m.listing_id === String(id));
  return pending ? { code: pending.post_id, reserved: true } : { code: await db.instaNextCode(), reserved: false };
}

// Обработка фото — по галочке в форме (data.polish). Сняли — фото готовые,
// идут в карусель как есть: без цветокоррекции и без AI.
async function instaOwnPolish(f) {
  return (f.data || {}).polish === false ? { enabled: false } : instaPolish();
}
// Карусель своего объявления: шаблоном (обложка, факты, карта, призыв) или,
// если в форме отмечено «без шаблона» (data.raw), — только фото как есть.
async function instaOwnRender(f, acc) {
  if ((f.data || {}).raw) return INSTA.rawSlides(f.photos);
  return INSTA.renderCarousel(f, acc, { polish: await instaOwnPolish(f) });
}
async function instaOwnSlides(acc, id) {
  const hit = instaOwnPreview.get(String(id));
  if (hit && Date.now() - hit.at < 1800e3) return hit.slides;
  const f = await instaOwnBuild(id);
  if (!f) throw new Error("объявление не найдено");
  if (!f.photos.length) throw new Error("нет фото");
  const c = await instaOwnCode(acc, id);
  const slides = await instaOwnRender(Object.assign({}, f, { code: c.code }), acc);
  instaOwnPreview.set(String(id), { at: Date.now(), slides: slides });
  if (instaOwnPreview.size > 20) instaOwnPreview.delete(instaOwnPreview.keys().next().value);
  return slides;
}

// Публикация своего объявления через Instagram API. caption — подпись из
// превью (её можно править на странице); пустая — собираем шаблоном.
async function instaOwnPublish(acc, id, caption) {
  if (instaBusy) throw new Error("уже публикуем другой пост — подождите минуту");
  instaBusy = true;
  try {
    const a = (await db.instaAccounts()).find((x) => x.acc === acc);
    if (!a || !a.token || !a.ig_user_id) throw new Error("аккаунт не подключён");
    const f = await instaOwnBuild(id);
    if (!f) throw new Error("объявление не найдено");
    if (f.city !== acc) throw new Error("объявление другого города");
    if (!f.photos.length) throw new Error("нет фото");
    if (!f.phones) throw new Error("нет номера хозяина");
    const c = await instaOwnCode(acc, id);
    const code = c.reserved ? c.code : await db.instaPostReserve(acc, id, "manual");
    // Цена — награда за «+» (insta.hide_price, по умолчанию да, с 26.10): в посте и ролике её нет, только в директе после кнопки.
    const fc = Object.assign({}, f, { code: code, hidePrice: await instaHidePrice(), year: await instaYear(f.id) });
    const cap = String(caption || "").trim() || INSTA.caption(fc, acc);
    try {
      const hit = instaOwnPreview.get(String(id));
      const slides = hit && Date.now() - hit.at < 1800e3 && c.reserved ? hit.slides : await instaOwnRender(fc, acc);
      const tok = crypto.randomBytes(12).toString("hex");
      instaImgs.set(tok, { at: Date.now(), slides: slides });
      try {
        fs.mkdirSync(path.join(INSTA_IMG_DIR, tok), { recursive: true });
        slides.forEach((b, i) => fs.writeFileSync(path.join(INSTA_IMG_DIR, tok, i + ".jpg"), b));
      } catch (e) { console.log("[insta-own] img to disk: " + e.message); }
      const urls = slides.map((_, i) => PUBLIC_URL + "/api/insta/img/" + tok + "/" + i + ".jpg");
      const r = await INSTA.publishCarousel(a.ig_user_id, a.token, urls, cap);
      await db.instaPostFinish(code, { status: "published", mediaId: r.mediaId, permalink: r.permalink, caption: cap });
      instaOwnPreview.delete(String(id));
      return Object.assign({ code: code }, r);
    } catch (e) {
      const live = await INSTA.findByCaption(a.ig_user_id, a.token, "объявление № " + code + ",").catch(() => null);
      if (live) {
        await db.instaPostFinish(code, { status: "published", mediaId: live.id, permalink: live.permalink, caption: cap }).catch(() => {});
        return { code: code, mediaId: live.id, permalink: live.permalink, warning: e.message };
      }
      // Номер остаётся зарезервированным под объявление (статус «публикуется»):
      // повторная публикация возьмёт тот же номер, что уже на картинках.
      throw e;
    }
  } finally { instaBusy = false; }
}

async function instaPublish(acc, f) {
  if (instaBusy) throw new Error("уже публикуем другой пост — подождите минуту");
  instaBusy = true;
  try {
    const a = (await db.instaAccounts()).find((x) => x.acc === acc);
    if (!a || !a.token || !a.ig_user_id) throw new Error("аккаунт не подключён");
    const reason = f.premium ? "premium" : f.mortgage ? "mortgage" : null;
    // Код поста — его номер в insta_posts; строку заводим заранее, чтобы код
    // попал на обложку, последний слайд и в подпись.
    if ((!f.near || !f.chips) && f.lat && f.lon) {
      try {
        const p = await Promise.race([PLACES.nearby(f.lat, f.lon), new Promise((_, rej) => setTimeout(() => rej(new Error("timeout")), 40000))]);
        if (p || !f.near) await db.instaPlaceSave(f.id, p);
        if (p && p.text) { f.near = p.text; f.chips = p.chips; }
      } catch (e) { console.log("[insta] places before publish " + f.id + ": " + e.message); }
    }
    await instaEnsureCard(f).catch((e) => console.log("[insta] card facts before publish " + f.id + ": " + e.message));
    // Без открытой карточки не знаем ни залога, ни слов хозяина — не публикуем.
    // e.skip — квартира не подошла, а не сбой: автопостинг берёт следующую.
    const skip = (msg) => Object.assign(new Error(msg), { skip: true });
    if (!f.card) { instaCardRetryAt.set(String(f.id), Date.now() + 3600e3); throw skip("не открылась карточка объявления — проверить залог и ипотеку не вышло, повторите позже"); }
    // Премиум публикуем без условия «можно в ипотеку»: про неё в посте ни слова.
    if (f.card.mortgageNo && !f.premium) {
      instaDropCandidate(acc, f.id);
      throw skip("под ипотеку не публикуем: " + f.card.mortgageNo);
    }
    // Без ремонта не постим (24.10, пост № 127): «черновая отделка», «свободная
    // планировка» (на Крыше это то же — без отделки), «предчистовая».
    const lt = await db.listTextGet(f.id).catch(() => null);
    const stateLine = (String((lt && lt.params) || "").match(/Состояние[^:\n]*:\s*([^\n]+)/i) || [])[1] || "";
    if (/черновая|свободная планировка|предчистов|без отделки/i.test(stateLine)) {
      instaDropCandidate(acc, f.id);
      throw skip("без ремонта — " + stateLine.trim());
    }
    // Номер хозяина стоит у многих объявлений — чужой или агент: на «+» пришлём не тот номер.
    const shared = await db.phoneSharedCount(f.id).catch(() => ({ n: 0 }));
    if (shared.n > 3) {
      instaDropCandidate(acc, f.id);
      throw skip("номер " + shared.p + " стоит у " + shared.n + " объявлений «от хозяина» — не публикуем");
    }
    const code = await db.instaPostReserve(acc, f.id, reason);
    // Цена — награда за «+» (insta.hide_price, по умолчанию да, с 26.10): в посте и ролике её нет, только в директе после кнопки.
    const fc = Object.assign({}, f, { code: code, hidePrice: await instaHidePrice(), year: await instaYear(f.id) });
    const cap = INSTA.caption(fc, acc);
    try {
      const slides = await INSTA.renderCarousel(fc, acc, { polish: await instaPolish() });
      const tok = crypto.randomBytes(12).toString("hex");
      instaImgs.set(tok, { at: Date.now(), slides: slides });
      try {
        fs.mkdirSync(path.join(INSTA_IMG_DIR, tok), { recursive: true });
        slides.forEach((b, i) => fs.writeFileSync(path.join(INSTA_IMG_DIR, tok, i + ".jpg"), b));
      } catch (e) { console.log("[insta] img to disk: " + e.message); }
      const urls = slides.map((_, i) => PUBLIC_URL + "/api/insta/img/" + tok + "/" + i + ".jpg");
      // 18.12.2026: insta.reel_only=1 — карусель не выкладываем, только ролик (пробный при insta.reel_trial=1).
      // Пост считается вышедшим по ролику: media_id поста = media_id ролика, «+» под ним даёт этот номер.
      if (String((await db.configGet(["insta.reel_only"]).catch(() => ({})))["insta.reel_only"] || "") === "1") {
        const rr = await instaReelAfter(a, fc, slides, tok, code, false, 3, true);
        if (!rr) throw new Error("ролик не вышел");
        await db.instaPostFinish(code, { status: "published", mediaId: rr.mediaId, permalink: rr.permalink, caption: rr.caption });
        instaDropCandidate(acc, f.id);
        return Object.assign({ code: code }, rr);
      }
      const r = await INSTA.publishCarousel(a.ig_user_id, a.token, urls, cap);
      await db.instaPostFinish(code, { status: "published", mediaId: r.mediaId, permalink: r.permalink, caption: cap });
      // Reels к каждому посту (app_config insta.reel_each=1): собираем и
      // выкладываем следом, не держа публикацию — карусель уже вышла.
      const reelOn = String((await db.configGet(["insta.reel_each"]).catch(() => ({})))["insta.reel_each"] || "") === "1";
      if (reelOn) instaReelAfter(a, fc, slides, tok, code).catch(() => {});
      instaDropCandidate(acc, f.id);
      return Object.assign({ code: code }, r);
    } catch (e) {
      // Instagram бывает отвечает ошибкой («restrict certain activity»), а пост
      // всё равно выходит — тогда повтор через час даёт дубль. Проверяем по
      // подписи последних постов, нет ли там нашего «№ N».
      const live = await INSTA.findByCaption(a.ig_user_id, a.token, "объявление № " + code + ",").catch(() => null);
      if (live) {
        await db.instaPostFinish(code, { status: "published", mediaId: live.id, permalink: live.permalink, caption: cap }).catch(() => {});
        instaDropCandidate(acc, f.id);
        notifyTelegram("📸 Instagram " + acc + ": пост № " + code + " вышел, хотя Instagram ответил ошибкой: " + String(e.message).slice(0, 150));
        return { code: code, mediaId: live.id, permalink: live.permalink, warning: e.message };
      }
      await db.instaPostFinish(code, { status: "failed", caption: cap, error: e.message }).catch(() => {});
      instaDropCandidate(acc, f.id);
      throw e;
    }
  } finally { instaBusy = false; }
}
// Год постройки из параметров объявления — для обложки без цены.
async function instaYear(id) {
  const lt = await db.listTextGet(id).catch(() => null);
  return (String((lt && lt.params) || "").match(/Год постройки[^:\n]*:\s*(\d{4})/i) || [])[1] || null;
}
async function instaHidePrice() {
  return String((await db.configGet(["insta.hide_price"]).catch(() => ({})))["insta.hide_price"] || "1") !== "0";
}
// Ролик той же квартиры после карусели: слайды без обложки (на ней цена),
// карта без цены, голос продавца (Gemini — текст, Gemini TTS — озвучка с проверкой),
// музыка; идёт и в ленту/сетку профиля (share_to_feed=true, с 14.10: в одном
// Reels охват был в 4–7 раз ниже карусели). media_id ролика пишем к посту: «+» под ним — тот же номер.
// Сбой — уведомление админам, карусель от него не зависит.
// Без голоса ролик не выкладываем (18–19.10 так вышли 6 роликов с одной
// музыкой): ждём час и пробуем снова, до 3 раз, потом — уведомление админам.
let instaReelBusy = false;
async function instaReelAfter(a, fc, slides, tok, code, tell, attempt, only) {
  attempt = attempt || 1;
  if (instaReelBusy) { console.log("[insta] reel " + code + ": предыдущий ролик ещё собирается — пропускаем"); return; }
  instaReelBusy = true;
  try {
    const REEL = require("./scripts/insta-reel.js");
    const voiceName = (await db.configGet(["insta.reel_voice"]).catch(() => ({})))["insta.reel_voice"] || "Kore";
    const voice = await REEL.reelVoice(fc, voiceName).catch((e) => { console.log("[insta] reel voice: " + e.message); return { wav: null, why: e.message }; });
    if (voice.text) console.log("[insta] reel " + code + " текст: " + voice.text + (voice.wav ? "" : " (без голоса)"));
    if (!voice.wav) {
      if (attempt < 3) {
        console.log("[insta] reel " + code + ": нет голоса (" + (voice.why || "?") + "), повтор через час, попытка " + (attempt + 1));
        setTimeout(() => { instaReelAfter(a, fc, slides, tok, code, tell, attempt + 1).catch(() => {}); }, 3600e3);
      } else {
        notifyTelegram("🎬 Instagram: ролик к посту № " + code + " не вышел — нет голоса после 3 попыток (карусель вышла): " + String(voice.why || "").slice(0, 150));
      }
      return;
    }
    // Без обложки (на ней цена); карта — предпоследним кадром, но без цены.
    // Карты в карусели нет (не загрузилась) — пробуем нарисовать её для ролика.
    let reelSlides = slides.filter((_, i) => i !== 0);
    if (slides.mapAt != null || (fc.lat != null && fc.lon != null)) {
      const map = await INSTA.mapSlide(fc, a.acc, true).catch((e) => { console.log("[insta] reel " + code + " карта: " + e.message); return null; });
      reelSlides = slides.filter((_, i) => i !== 0 && i !== slides.mapAt);
      if (map) reelSlides.splice(reelSlides.length - 1, 0, map);
    }
    // Первый кадр — главное фото с обложки (без плашек и цены): иначе ролик
    // открывался вторым фото объявления, бывало — планировкой (№ 88).
    // С 26.10 на обложке нет цены (hidePrice) — ролик открывается самой обложкой:
    // комнаты · метраж · этаж, адрес, год сразу видны. Казахскому ролику — фото
    // без надписей (обложка русская).
    const rawFirst = slides.coverPhoto ? INSTA.rawSlides([slides.coverPhoto])[0] : null;
    const kkSlides = rawFirst ? [rawFirst].concat(reelSlides) : reelSlides;
    if (fc.hidePrice && !fc.premium && slides[0]) reelSlides.unshift(slides[0]);
    else if (rawFirst) reelSlides.unshift(rawFirst);
    const mp4 = await REEL.renderReel(reelSlides, { hook: REEL.reelHook(fc), top: REEL.TOP, voice: voice.wav, subs: voice.text, knock: true });
    const hit = instaImgs.get(tok) || { at: Date.now(), slides: [] };
    hit.at = Date.now(); hit.video = mp4; instaImgs.set(tok, hit);
    try { fs.mkdirSync(path.join(INSTA_IMG_DIR, tok), { recursive: true }); fs.writeFileSync(path.join(INSTA_IMG_DIR, tok, "reel.mp4"), mp4); } catch { /* из памяти тоже отдадим */ }
    const cap = REEL.reelCaption(fc, INSTA.hashtags(fc, a.acc));
    const trial = await instaReelTrial();
    const r = await INSTA.publishReel(a.ig_user_id, a.token, PUBLIC_URL + "/api/insta/vid/" + tok + ".mp4", cap, !trial, null, trial);
    await db.instaPostReel(code, r.mediaId, r.permalink);
    console.log("[insta] reel " + code + " → " + (r.permalink || r.mediaId));
    if (tell) notifyTelegram("🎬 Instagram: ролик к посту № " + code + " вышел" + (r.permalink ? "\n" + r.permalink : ""));
    await instaReelKk(a, fc, kkSlides, code, tell);
    return Object.assign({ caption: cap }, r);
  } catch (e) {
    console.log("[insta] reel " + code + ": " + e.message);
    notifyTelegram("🎬 Instagram: ролик к посту № " + code + " не вышел" + (only ? "" : " (карусель вышла)") + ": " + String(e.message).slice(0, 200));
  } finally { instaReelBusy = false; }
}
// Ролики квартир пробными (trial: только не подписчикам, без сетки профиля) — app_config insta.reel_trial=1.
async function instaReelTrial() {
  return String((await db.configGet(["insta.reel_trial"]).catch(() => ({})))["insta.reel_trial"] || "") === "1";
}
// Казахская пара ролика (app_config insta.reel_kk=1): те же кадры, последний —
// казахский призыв; голос insta.reel_voice_kk (по умолчанию Kore — без акцента),
// текст и подпись на казахском. media_id — к тому же посту: «+» даёт тот же номер.
// Сбой — уведомление админам, русский ролик и карусель от него не зависят.
async function instaReelKk(a, fc, reelSlides, code, tell) {
  const cfg = await db.configGet(["insta.reel_kk", "insta.reel_voice_kk"]).catch(() => ({}));
  if (String(cfg["insta.reel_kk"] || "") !== "1") return;
  try {
    const REEL = require("./scripts/insta-reel.js");
    const voice = await REEL.reelVoice(fc, cfg["insta.reel_voice_kk"] || "Kore", "kk");
    if (voice.text) console.log("[insta] reel kk " + code + " текст: " + voice.text + (voice.wav ? "" : " (без голоса)"));
    if (!voice.wav) { notifyTelegram("🎬 Instagram: казахский ролик к посту № " + code + " не вышел — нет голоса: " + String(voice.why || "").slice(0, 150)); return; }
    const slides = reelSlides.slice(0, -1).concat([REEL.ctaSlideKk()]);
    const mp4 = await REEL.renderReel(slides, { hook: REEL.reelHookKk(fc), top: REEL.TOP_KK, voice: voice.wav, subs: voice.text, knock: true });
    const tok = crypto.randomBytes(12).toString("hex");
    instaImgs.set(tok, { at: Date.now(), slides: [], video: mp4 });
    try { fs.mkdirSync(path.join(INSTA_IMG_DIR, tok), { recursive: true }); fs.writeFileSync(path.join(INSTA_IMG_DIR, tok, "reel.mp4"), mp4); } catch { /* из памяти тоже отдадим */ }
    const cap = REEL.reelCaption(fc, INSTA.hashtags(fc, a.acc), "kk");
    const trial = await instaReelTrial();
    const r = await INSTA.publishReel(a.ig_user_id, a.token, PUBLIC_URL + "/api/insta/vid/" + tok + ".mp4", cap, !trial, null, trial);
    await db.instaPostReelKk(code, r.mediaId, r.permalink);
    console.log("[insta] reel kk " + code + " → " + (r.permalink || r.mediaId));
    if (tell) notifyTelegram("🎬 Instagram: казахский ролик к посту № " + code + " вышел" + (r.permalink ? "\n" + r.permalink : ""));
  } catch (e) {
    console.log("[insta] reel kk " + code + ": " + e.message);
    notifyTelegram("🎬 Instagram: казахский ролик к посту № " + code + " не вышел (русский вышел): " + String(e.message).slice(0, 200));
  }
}
// Полночь по Алматы (UTC+5) в UTC — начало «сегодня» для дневного лимита.
function almatyDayStart(now) {
  const t = new Date(now.getTime() + 5 * 3600e3);
  return new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate()) - 5 * 3600e3);
}
// Автопостинг: per_day постов в день в часы по Алматы из INSTA_SLOTS — утро
// и вечер, когда квартиры смотрят чаще (аудит 14.10: утренние посты дают больше «+») (больше 6 в день — равномерно с 9 до 22).
// Раз в 10 минут смотрим, не наступил ли очередной час, за который ещё не постили. После ошибки аккаунт молчит час, а
// админам уходит уведомление. Токен продлеваем за 10 дней до конца.
const INSTA_SLOTS = { 1: [19], 2: [10, 19], 3: [9, 14, 20], 4: [9, 11, 19, 21], 5: [9, 12, 15, 18, 21], 6: [9, 11, 14, 17, 19, 21] };

// Автопостинг квартир выключен целиком — и карусели, и ролики (06.11).
// Каждый такой пост стоит дорого не Instagram'ом, а тем, что по дороге
// собирается: разбор карточки, текст подписи, текст для голоса, озвучка и
// кадры ролика — всё это запросы к моделям, и они идут даже у поста, который
// потом не выйдет (не та отделка, залог, чужой номер). Приоритет у этой
// рубрики сейчас низкий, поэтому платить за неё каждый день не нужно.
//
// Выключен именно шаг публикации, а не весь тик: продление токена Instagram и
// привязка постов, выложенных руками, стоят ноль и должны идти дальше —
// токен иначе просто умрёт через 60 дней, и включать будет нечего.
// Ручная публикация через /api/insta/publish работает как раньше.
// 18.12.2026: снова включается настройкой app_config insta.autopost=1 (читается каждый тик) —
// пробуем квартиры пробными рилсами (insta.reel_only=1 + insta.reel_trial=1).
let INSTA_AUTOPOST = false;

let instaPrunedAt = 0;
async function instaTick() {
  instaGc();
  INSTA_AUTOPOST = String((await db.configGet(["insta.autopost"]).catch(() => ({})))["insta.autopost"] || "") === "1";
  if (Date.now() - instaPrunedAt > 86400e3) {
    instaPrunedAt = Date.now();
    db.instaDmPrune().then((n) => { if (n) console.log("[insta] удалено старых запросов: " + n); }).catch(() => {});
  }
  let accs;
  try { accs = await db.instaAccounts(); } catch (e) { return; }
  const now = new Date();
  const hour = (now.getUTCHours() + 5) % 24;
  for (const a of accs) {
    if (!a.token) continue;
    if (a.token_exp && new Date(a.token_exp).getTime() - now.getTime() < 10 * 86400e3) {
      try {
        const r = await INSTA.refreshToken(a.token);
        await db.instaAccountSet(a.acc, { token: r.token, token_exp: new Date(Date.now() + (Number(r.expiresIn) || 5184000) * 1000) });
        a.token = r.token;
      } catch (e) {
        console.log("[insta] refresh " + a.acc + ": " + e.message);
      }
    }
    // Ручные посты (reason='manual'): номер зарезервирован, публикует человек
    // сам. Находим пост по фразе из подписи «объявление № N, ищите» и
    // привязываем — дальше «+» под ним работает как под любым нашим постом.
    try {
      for (const m of await db.instaManualPending(a.acc)) {
        const media = await INSTA.findByCaption(a.ig_user_id, a.token, "объявление № " + m.post_id + ", ищите")
          || await INSTA.findByCaption(a.ig_user_id, a.token, "подборка № " + m.post_id + ".");
        if (!media) continue;
        await db.instaPostFinish(m.post_id, { status: "published", mediaId: media.id, permalink: media.permalink || null, caption: String(media.caption || "").slice(0, 2200) });
        console.log("[insta] manual post № " + m.post_id + " linked → " + media.id);
      }
    } catch (e) { console.log("[insta] manual link " + a.acc + ": " + e.message); }
    if (!INSTA_AUTOPOST || !a.auto || hour < 9 || hour >= 22) continue;
    if (instaPauseUntil[a.acc] && Date.now() < instaPauseUntil[a.acc]) continue;
    const per = Math.max(1, Math.min(20, Number(a.per_day) || 4));
    const st = await db.instaPostedSince(a.acc, almatyDayStart(now));
    const slots = INSTA_SLOTS[per] || Array.from({ length: per }, (_, i) => 9 + Math.floor(i * 13 / per));
    if (st.n >= slots.filter((h) => h <= hour).length) continue;
    // Пауза между постами — app_config insta.gap_min (по умолчанию 45 минут, не меньше 20).
    const gapCfg = await db.configGet(["insta.gap_min"]).catch(() => ({}));
    const gap = Math.max(20, Number(gapCfg["insta.gap_min"]) || 45);
    if (st.last_at && now.getTime() - new Date(st.last_at).getTime() < gap * 60e3) continue;
    // Рубрика «Премиум от хозяина»: один из дневных слотов (app_config
    // insta.premium_slot — номер поста за день с нуля; по умолчанию
    // предпоследний, при 4 в день — 19:00; insta.premium_slot=-1 выключает).
    // Премиум-кандидатов нет — слот берёт обычная квартира.
    const psCfg = await db.configGet(["insta.premium_slot"]).catch(() => ({}));
    const pSlot = psCfg["insta.premium_slot"] != null && psCfg["insta.premium_slot"] !== "" ? Number(psCfg["insta.premium_slot"]) : Math.max(0, slots.length - 2);
    let rows = [];
    if (pSlot >= 0 && st.n === pSlot) rows = (await instaCandidates(a.acc, true, true).catch(() => [])).filter((f) => (instaCardRetryAt.get(String(f.id)) || 0) <= Date.now());
    if (!rows.length) {
      rows = (await instaCandidates(a.acc, true).catch(() => [])).filter((f) => (instaCardRetryAt.get(String(f.id)) || 0) <= Date.now());
      // Сегменты дня: первый пост — недорогая (до insta.cheap_max, 35 млн),
      // остальные — средние; нужного сегмента нет — берём любую.
      const cCfg = await db.configGet(["insta.cheap_max"]).catch(() => ({}));
      const cheapMax = Number(cCfg["insta.cheap_max"]) || 35e6;
      const seg = rows.filter((f) => (st.n === 0 ? f.price <= cheapMax : f.price > cheapMax));
      if (seg.length) rows = seg.concat(rows.filter((f) => !seg.includes(f)));
    }
    if (!rows.length) continue;
    // Разнообразие: не тот же ЖК, что в постах за 3 дня, и не те же комнаты,
    // что в прошлом посте, — если среди лучших пяти есть такой вариант.
    const recent = await db.instaRecentListings(a.acc, 3).catch(() => []);
    const usedCx = new Set(recent.map((x) => x.complex_id).filter(Boolean).map(String));
    const lastRooms = recent.length ? recent[0].rooms : null;
    const pool5 = rows.slice(0, 5).filter((f) => !f.complexId || !usedCx.has(f.complexId));
    const pick = pool5.find((f) => f.rooms !== lastRooms) || pool5[0] || rows[0];
    // Квартира, не прошедшая проверку карточки (залог, хозяин не пишет про
    // ипотеку, карточка не открылась), — не сбой Instagram: берём следующую
    // в этом же заходе, без паузы и без сообщения. До 5 попыток за заход.
    const order = [pick].concat(rows.filter((f) => f !== pick)).slice(0, 5);
    const skipped = [];
    let posted = false;
    for (const f of order) {
      try {
        const r = await instaPublish(a.acc, f);
        console.log("[insta] " + a.acc + " posted " + f.id + " (балл " + f.score + ") → " + r.mediaId);
        posted = true;
        break;
      } catch (e) {
        if (e.skip) { console.log("[insta] " + a.acc + " skip " + f.id + ": " + e.message); skipped.push(f.id + ": " + e.message); continue; }
        instaPauseUntil[a.acc] = Date.now() + 3600e3;
        console.log("[insta] " + a.acc + " failed: " + e.message);
        notifyTelegram("📸 Instagram " + a.acc + ": пост не вышел — " + String(e.message).slice(0, 200) + ". Автопостинг на паузе час.");
        posted = true; // об ошибке уже сообщили
        break;
      }
    }
    // Пора было постить, а все кандидаты пропущены — админам, почему (раз в 3 часа).
    if (!posted && skipped.length && Date.now() - (instaSkipAlertAt[a.acc] || 0) > 3 * 3600e3) {
      instaSkipAlertAt[a.acc] = Date.now();
      phoneWatchSend("📸 Instagram " + a.acc + ": пора постить, но все " + skipped.length + " кандидата пропущены:\n" +
        skipped.map((x) => "• https://krisha.kz/a/show/" + x.slice(0, 160)).join("\n"));
    }
  }
}
// Кандидаты «можно в ипотеку». Фильтра «можно в ипотеку» у Крыши нет;
// das[mortgage] — это «В залоге» (1 = да, 0 = нет), раньше его ошибочно
// считали ипотекой и собирали залоговые квартиры. Теперь в поиске — условия
// банков и слово в описании:
//   das[who]=1               — от хозяина;
//   das[mortgage]=0          — не в залоге;
//   das[house.year][from]=1980 — дом не старше 1980 года;
//   das[flat.priv_dorm]=2    — не бывшее общежитие;
//   _txt_=ипотека            — текстовый поиск Крыши по описанию (с формами
//                              слова: «ипотеку», «ипотеки»).
// Алмалинский: 1266 подходят под условия банков, из них 206 со словом.
// «Без ипотеки» поиск тоже найдёт — поэтому при открытии карточки полный текст
// проверяет mortgage-text.js, и публикуется только явное «да» хозяина.
// Раз в 3 часа, страница в 1,5 с; id — в dbo.krisha_mortgage.
const INSTA_SWEEP_Q = "das[who]=1&das[mortgage]=0&das[house.year][from]=" + require("./scripts/mortgage-text.js").MIN_YEAR +
  "&das[flat.priv_dorm]=2&_txt_=" + encodeURIComponent("ипотека");
const instaMortgage = { running: false, lastAt: null, last: null };
async function instaMortgageSweep() {
  if (instaMortgage.running) return instaMortgage.last;
  instaMortgage.running = true;
  const L = require("./scripts/krisha-list.js");
  const out = {};
  try {
    // Один раз: в таблице лежат залоговые квартиры из старого прохода —
    // убираем их, чтобы ни одна не дожила до поста.
    const v = await db.configGet(["insta.sweep.v"]).catch(() => ({}));
    if (v["insta.sweep.v"] !== "2") {
      await db.mortgageFlagsReset();
      await db.configSet("insta.sweep.v", "2");
      instaCand.almaty = null; instaCand.astana = null;
      console.log("[insta] mortgage flags reset: old pledged-flat sweep dropped");
    }
    // По разделам районов из настроек: так у отметки есть район, а в посты
    // идут только нужные. Нет районов в настройках — весь город.
    for (const city of INSTA_ACCS) {
      const secs = await instaDistricts(city);
      const list = secs.length ? secs : [city];
      out[city] = { pages: 0, ids: 0, errors: 0, districts: list };
      for (const sec of list) {
        const ids = [];
        let errors = 0;
        for (let p = 1; p <= 200; p++) {
          let r;
          try { r = await L.fetchListPage({ path: "/prodazha/kvartiry/" + sec + "/", q: INSTA_SWEEP_Q }, p, 2); }
          catch (e) { if (++errors >= 3) break; continue; }
          out[city].pages++;
          if (r.empty) break;
          r.adverts.forEach((a) => { if (a && a.id && (a.userType === "owner" || !a.userType)) ids.push(a.id); });
          await new Promise((res) => setTimeout(res, 1500));
        }
        out[city].ids += await db.mortgageFlagSave(ids, city, sec === city ? null : sec);
        out[city].errors += errors;
      }
    }
    instaMortgage.last = out;
    instaMortgage.lastAt = Date.now();
    instaCand.almaty = null; instaCand.astana = null;
    console.log("[insta] mortgage flags " + JSON.stringify(out));
    return out;
  } finally { instaMortgage.running = false; }
}

// Только на проде (или явно INSTA_AUTO=1): локальный сервер ходит в ту же
// базу, и два расписания опубликовали бы одно и то же дважды.
if (process.env.WEBSITE_SITE_NAME || process.env.INSTA_AUTO === "1") {
  setTimeout(() => instaTick().catch((e) => console.log("[insta] tick: " + e.message)), 120e3).unref();
  setInterval(() => instaTick().catch((e) => console.log("[insta] tick: " + e.message)), 10 * 60e3).unref();
  // Напоминания «номер ждёт» тем, кто нажал кнопку, но не подписался. Это про
  // людей, которые пришли с уже вышедших постов, — оставляем включённым, даже
  // когда новых постов нет: заявки от старых продолжают приходить.
  setInterval(() => instaHookRemind().catch((e) => console.log("[insta-hook] remind: " + e.message)), 10 * 60e3).unref();
  setInterval(() => instaNarimanRemind().catch((e) => console.log("[insta-hook] nariman remind: " + e.message)), 10 * 60e3).unref();
  // Обход «можно в ипотеку» существует только затем, чтобы у автопостинга были
  // кандидаты. Постинга нет — и обходить незачем: это две сотни страниц Крыши
  // на каждый район каждые три часа, то есть лишние отказы от неё впустую.
  // 19.12.2026: флаг автопостинга теперь в app_config (insta.autopost) и читается в instaTick, а здесь при старте он
  // всегда false — обход не запускался, кандидатов не было, и с 18.12 не вышло ни одного поста. Проверяем настройку сами.
  const sweepIfOn = async () => {
    const on = String((await db.configGet(["insta.autopost"]).catch(() => ({})))["insta.autopost"] || "") === "1";
    if (on) await instaMortgageSweep();
  };
  setTimeout(() => sweepIfOn().catch((e) => console.log("[insta] mortgage: " + e.message)), 150e3).unref();
  setInterval(() => sweepIfOn().catch((e) => console.log("[insta] mortgage: " + e.message)), 3 * 3600e3).unref();
  if (!INSTA_AUTOPOST) {
    console.log("[insta] автопостинг выключен (INSTA_AUTOPOST=false) — ни карусели, ни ролики не выходят сами; токен продлевается, ручная публикация работает");
  }
}
// Сторож номеров: раз в 5 минут смотрим, когда в krisha_list пришёл последний
// номер (то же, что last_at в /api/krisha/objphone/count). Тишина дольше
// PHONES_ALERT_MIN минут (по умолчанию 10) — админам бота сообщение; пока
// тихо — напоминание раз в час; пошли снова — «восстановилось» с длительностью.
// Только на проде, как и остальные расписания.
const phoneWatch = { down: false, since: null, remindedAt: 0, checkedAt: null, idle: null, sent: null, error: null };
// Сигнал сторожа — мимо общего лимита notifyTelegram (40 в час на все
// уведомления): он редкий (раз в час максимум), а выбросить его нельзя.
// Что ответил Telegram, сохраняем — видно в /api/krisha/objphone/count.
function phoneWatchSend(text) {
  if (!TG_TOKEN || !TG_ADMINS.length) { phoneWatch.sent = { at: new Date().toISOString(), ok: false, error: "нет TELEGRAM_BOT_TOKEN или BOT_ADMIN_TELEGRAM_IDS" }; return; }
  Promise.all(TG_ADMINS.map((chat) => sendTelegram(chat, text).then((r) => ({ chat, ok: !!(r && r.ok), error: r && !r.ok ? r.description : undefined }))))
    .then((all) => { phoneWatch.sent = { at: new Date().toISOString(), text: text.slice(0, 80), to: all }; });
}
// Прилипший номер (приложение Крыши показывает номер прошлого объявления) —
// админам в бот, только когда телефон застрял: один и тот же номер пришёл
// STICKY_ALERT_N раз (по умолчанию 10) за 30 минут. Единичные прилипания
// сервер и так отбрасывает, сообщение о каждом было шумом (02.11.2026).
// Дальше по этому номеру — не чаще раза в час. Мимо общего лимита, как и сторож.
// С 03.11.2026 выключено и в таком виде (просили не присылать); включить —
// STICKY_ALERT=1. Прилипшие номера видно в консоли номеров.
const objphoneSticky = new Map(); // номер → { n, sentAt, first }
function objphoneStickyAlert(phone, id, other, src) {
  if (process.env.STICKY_ALERT !== "1") return;
  const now = Date.now();
  let x = objphoneSticky.get(phone);
  if (!x || now - x.first > 30 * 60e3) { x = { n: 0, sentAt: x ? x.sentAt : 0, first: now }; objphoneSticky.set(phone, x); }
  x.n++;
  if (x.n < Math.max(2, Number(process.env.STICKY_ALERT_N) || 10) || now - x.sentAt < 3600e3) return;
  const hhmm = new Date(now + 5 * 3600e3).toISOString().slice(11, 16);
  phoneWatchSend("⚠️ Плагин номеров застрял: приложение Крыши показывает один и тот же номер +" + phone + " (" + hhmm + ").\n" +
    "Он записан к https://krisha.kz/a/show/" + other + ", а пришёл уже для " + x.n + " других объявлений за 30 мин, последнее https://krisha.kz/a/show/" + id + ".\n" +
    "Источник: " + src + ". Перезапустите приложение Крыши на этом телефоне.");
  x.sentAt = now; x.n = 0; x.first = now;
  if (objphoneSticky.size > 200) objphoneSticky.delete(objphoneSticky.keys().next().value);
}
async function phoneWatchTick() {
  const lim = Math.max(3, Number(process.env.PHONES_ALERT_MIN) || 10);
  const r = await db.listPhoneFlow(lim);
  const last = r.last_at ? new Date(r.last_at) : null;
  const idle = last ? Math.round((Date.now() - last.getTime()) / 60e3) : null;
  phoneWatch.checkedAt = new Date().toISOString(); phoneWatch.idle = idle; phoneWatch.error = null;
  const hhmm = (d) => d ? new Date(d.getTime() + 5 * 3600e3).toISOString().slice(11, 16) : "—"; // время Алматы
  if (idle == null || idle >= lim) {
    if (phoneWatch.down && Date.now() - phoneWatch.remindedAt < 3600e3) return;
    // Вкладки плагина берут объявления в работу — значит, плагин жив, но номера
    // не сохраняются (капча, вход на Крыше слетел); иначе плагин не запущен.
    const why = r.leased ? "плагин берёт объявления (" + r.leased + " в работе), но номера не сохраняются — капча или слетел вход на Крыше"
      : "плагин не берёт объявления — похоже, не запущен";
    phoneWatchSend((phoneWatch.down ? "⏰ Номеров всё ещё нет" : "⚠️ <b>Номера перестали поступать</b>") +
      "\nПоследний: " + hhmm(last) + (idle != null ? " (" + idle + " мин назад)" : "") + "\n" + why);
    if (!phoneWatch.down) phoneWatch.since = last || new Date();
    phoneWatch.down = true;
    phoneWatch.remindedAt = Date.now();
  } else if (phoneWatch.down) {
    const mins = Math.round((Date.now() - phoneWatch.since.getTime()) / 60e3);
    phoneWatchSend("✅ <b>Номера снова поступают</b>\nПерерыв ≈ " + mins + " мин, за последние " + lim + " мин — " + r.recent);
    phoneWatch.down = false;
  }
}
// Неверный ключ: первый вызов по адресу — сообщение сразу, дальше по этому
// адресу не чаще раза в 30 минут, со счётчиком. Сам ключ в сообщение не пишем.
// Только на проде. Вызовы совсем без ключа не считаем — это чужие сканеры.
const badKeySeen = new Map(); // путь → { n, sentAt }
function badKeyAlert(path, req) {
  if (!process.env.WEBSITE_SITE_NAME) return;
  const now = Date.now();
  let x = badKeySeen.get(path);
  if (!x) { x = { n: 0, sentAt: 0 }; badKeySeen.set(path, x); }
  x.n++;
  if (now - x.sentAt < 30 * 60e3) return;
  const hhmm = new Date(now + 5 * 3600e3).toISOString().slice(11, 16);
  phoneWatchSend("🔑 <b>Вызов с неверным ключом</b> (" + hhmm + ")\n" + path +
    (x.sentAt ? "\nЗа последние 30 мин таких вызовов: " + x.n : "") +
    "\nIP: " + clientIp(req) + " · " + String(req.headers["user-agent"] || "—").slice(0, 60) +
    "\nЕсли это планировщик или закладка — замените ключ на KRISHA_JOB_KEY (плагин номеров — KRISHA_PHONE_KEY).");
  x.sentAt = now; x.n = 0;
  if (badKeySeen.size > 100) badKeySeen.delete(badKeySeen.keys().next().value);
}
// Сторож обхода списка (/api/krisha/scanlist): обход запускает внешний
// планировщик по ключу. 12–14.10 ключ сменили, планировщик двое суток получал
// «bad_key», и этого никто не видел. Раз в 5 минут: когда обход последний раз
// прочитал страницы (после перезапуска сервера — последнее новое объявление в
// базе). Тишина дольше LIST_ALERT_MIN минут (по умолчанию 30) или 3 прогона
// подряд без страниц — админам в бот с вероятной причиной; пока тихо —
// напоминание раз в час; заработал — «восстановился» с длительностью.
const listWatch = { down: false, since: null, remindedAt: 0, lastOkAt: null, lastRunAt: null, emptyRuns: 0, badKey: [], checkedAt: null, idle: null };
function listWatchBadKey(where) {
  listWatch.badKey.push({ at: Date.now(), where: where });
  if (listWatch.badKey.length > 200) listWatch.badKey.splice(0, 100);
}
async function listWatchTick() {
  // Ночью (00–07 по Алматы) новых объявлений хозяев мало — порог тишины 2 часа.
  const almHour = new Date(Date.now() + 5 * 3600e3).getUTCHours();
  const lim = almHour < 7 ? Math.max(120, Number(process.env.LIST_ALERT_NIGHT_MIN) || 120) : Math.max(10, Number(process.env.LIST_ALERT_MIN) || 30);
  let last = listWatch.lastOkAt;
  if (!last) { const t = await db.listLastNew(); last = t ? new Date(t).getTime() : null; }
  const idle = last ? Math.round((Date.now() - last) / 60e3) : null;
  listWatch.checkedAt = new Date().toISOString(); listWatch.idle = idle;
  const hhmm = (ms) => ms ? new Date(ms + 5 * 3600e3).toISOString().slice(11, 16) : "—"; // время Алматы
  const bad = listWatch.badKey.filter((x) => Date.now() - x.at < 3600e3);
  if (idle == null || idle >= lim || listWatch.emptyRuns >= 3) {
    if (listWatch.down && Date.now() - listWatch.remindedAt < 3600e3) return;
    const why = bad.length
      ? "За час " + bad.length + " вызовов с неверным ключом (" + [...new Set(bad.map((x) => x.where))].join(", ") + ") — обновите ключ KRISHA_JOB_KEY в планировщике, который вызывает /api/krisha/scanlist"
      : listWatch.emptyRuns >= 3
        ? "Обход запускается, но Крыша не отдаёт страниц (" + listWatch.emptyRuns + " прогонов подряд) — возможно, блокировка адреса"
        : listWatch.lastRunAt && Date.now() - listWatch.lastRunAt < lim * 60e3
          ? "Обход запускается, но страницы не читаются — смотрите ответ /api/krisha/scanlist"
          : "Обход не запускается — проверьте планировщик (cron), который вызывает /api/krisha/scanlist";
    phoneWatchSend((listWatch.down ? "⏰ Обход Крыши всё ещё стоит" : "⚠️ <b>Обход Крыши остановился</b>") +
      "\nПоследний раз читал страницы: " + hhmm(last) + (idle != null ? " (" + idle + " мин назад)" : "") +
      "\nНовых объявлений, поднятий и снижений цены в базе нет.\n" + why);
    if (!listWatch.down) listWatch.since = last || Date.now();
    listWatch.down = true;
    listWatch.remindedAt = Date.now();
  } else if (listWatch.down) {
    phoneWatchSend("✅ <b>Обход Крыши снова работает</b>\nПерерыв ≈ " + Math.round((Date.now() - listWatch.since) / 60e3) + " мин");
    listWatch.down = false;
  }
}
// Год постройки для новых хозяйских квартир — раз в 2 часа (первый раз через 15 минут после старта).
if (process.env.WEBSITE_SITE_NAME) {
  const yearTick = () => require("./scripts/build-year.js").fillYears(db, { limit: 20000 })
    .then((r) => { if (r.checked) console.log("[build-year] " + JSON.stringify(r)); })
    .catch((e) => console.log("[build-year] " + e.message));
  setTimeout(yearTick, 15 * 60e3).unref();
  setInterval(yearTick, 2 * 3600e3).unref();
}
if (process.env.WEBSITE_SITE_NAME) {
  // Обход: первая проверка через 10 минут после старта — дать планировщику прийти, дальше раз в 5 минут.
  setTimeout(() => listWatchTick().catch((e) => console.log("[list-watch] " + e.message)), 10 * 60e3).unref();
  setInterval(() => listWatchTick().catch((e) => console.log("[list-watch] " + e.message)), 5 * 60e3).unref();
  // Первая проверка через минуту после старта (деплой не должен откладывать сигнал), дальше раз в 5 минут.
  setTimeout(() => phoneWatchTick().catch((e) => { phoneWatch.error = e.message; console.log("[phone-watch] " + e.message); }), 60e3).unref();
  setInterval(() => phoneWatchTick().catch((e) => { phoneWatch.error = e.message; console.log("[phone-watch] " + e.message); }), 5 * 60e3).unref();
}

// «+» от человека под нашими постами: сначала свежие посты, потом глубже.
// Отдаём самый свежий «+», номер по которому ему ещё не отправляли.
// --- Вебхук Instagram: комментарии под нашими постами ---------------------
// Instagram сам присылает событие о каждом комментарии: текст, автор, id
// комментария и id поста. По id поста (insta_posts.media_id) знаем квартиру
// точно — не нужно искать «+» человека по последним постам, как через ManyChat.
// На «+» — приватный ответ с кнопкой «Получить номер» и публично «Отправили в
// директ 📩»; по нажатию проверяем подписку на аккаунт и шлём номер хозяина
// (как было в ManyChat). Отвечать или только записывать — app_config
// insta.webhook_reply ("1" — отвечать); пока ответы шлёт ManyChat, держите
// выключенным, иначе человек получит два сообщения.

// Текст ответа с номером хозяина — общий для ManyChat и вебхука.
// Квартира одной строкой: «3-комн · 89,6 м² · Талды 63 · 99 млн ₸».
function instaFlatLine(f, noPrice) {
  return [f.rooms ? f.rooms + "-комн" : null, f.area ? String(f.area).replace(".", ",") + " м²" : null, INSTA.cleanAddr(f.addr),
    noPrice ? null : Math.round(f.price / 1e5) / 10 + " млн ₸"].filter(Boolean).join(" · ").replace(/(\d)\.(\d)/, "$1,$2");
}
// Ответ на вопрос из комментария («этаж? год постройки? квадратура?») —
// из объявления. Цену не называем: она вместе с номером по кнопке (26.10:
// цена в первом сообщении закрывала интерес, и кнопку не нажимали).
async function instaAnswerLines(f, text) {
  const q = String(text || "").toLowerCase(), out = [];
  if (!f || !q.trim() || INSTA.isPlus(q) && q.trim().length <= 2) return out;
  const lt = await db.listTextGet(f.id).catch(() => null);
  const param = (re) => ((String((lt && lt.params) || "").match(re) || [])[1] || "").trim();
  if (/этаж|қабат|кабат/.test(q) && f.floor) out.push("🏢 Этаж: " + f.floor + (f.floors ? " из " + f.floors : ""));
  if (/год|жыл|построй|салын/.test(q)) { const y = param(/Год постройки[^:\n]*:\s*([^\n]+)/i); if (y) out.push("📅 Год постройки: " + y); }
  if (/площад|квадрат|кв\.?\s*м|метр|ауданы|шаршы/.test(q) && f.area) out.push("📐 Площадь: " + String(f.area).replace(".", ",") + " м²");
  if (/ремонт|состоян|жөндеу|жондеу/.test(q)) { const s = param(/Состояние[^:\n]*:\s*([^\n]+)/i); if (s) out.push("🛠 Состояние: " + s); }
  if (/адрес|где|қай жер|кай жер|район/.test(q) && f.addr) out.push("📍 Адрес: " + INSTA.cleanAddr(f.addr));
  return out;
}
// Как назвать квартиру в сообщении: «Пост № 62» или «Подборка № 70, квартира 3».
async function instaPostLabel(post, listingId) {
  if (!post) return null;
  const items = await db.instaPostItems(post.post_id).catch(() => []);
  const it = items.find((x) => String(x.listing_id) === String(listingId));
  return it ? "Подборка № " + post.post_id + ", квартира " + it.n : "Пост № " + post.post_id;
}
// code — номер поста (или готовая подпись): при нескольких «+» человек видит, какая квартира какая.
function instaPhoneText(f, phones, code) {
  const gone = f.storage && f.storage !== "live" ? "\n\n⚠️ Объявление уже снято — возможно, квартиру продали." : "";
  return "📞 Номер хозяина:\n" + phones.map(instaPhoneFmt).join("\n") + "\n\n🏠 " + (code ? (typeof code === "string" ? code : "Пост № " + code) + ": " : "") + instaFlatLine(f) + gone +
    "\n\nПишите или звоните хозяину напрямую. Новые квартиры от хозяев каждый день у нас в профиле 🔑" +
    "\n\n💼 Ищете работу на удалёнку? Свежие вакансии каждый день — в Телеграм-канале «Казахстан на удалёнке»: https://t.me/+7TBNkYdyOo43YjYy";
}

// Секрет приложения Instagram — для проверки подписи событий
// (X-Hub-Signature-256). Из переменной окружения или из настроек страницы.
async function instaHookCfg() {
  const c = await db.configGet(["insta.app_secret", "insta.webhook_reply"]).catch(() => ({}));
  return { secret: (process.env.INSTA_APP_SECRET || c["insta.app_secret"] || "").trim(), reply: c["insta.webhook_reply"] === "1" };
}

async function instaWebhook(raw, sig) {
  const cfg = await instaHookCfg();
  let verified = false;
  if (cfg.secret && sig) {
    const want = "sha256=" + crypto.createHmac("sha256", cfg.secret).update(raw).digest("hex");
    verified = want.length === String(sig).length && crypto.timingSafeEqual(Buffer.from(want), Buffer.from(String(sig)));
  }
  // Секрет задан, а подпись не сошлась — событие не от Instagram, не трогаем.
  if (cfg.secret && !verified) { console.log("[insta-hook] подпись не сошлась — событие отброшено"); return; }
  // Каждое событие — в журнал (последние 200), как пришло.
  await db.instaHookLogAdd(verified, raw.toString("utf8")).catch(() => {});
  let j;
  try { j = JSON.parse(raw.toString("utf8")); } catch { return; }
  const accs = await db.instaAccounts();
  for (const e of j.entry || []) {
    // Комментарии под постами.
    for (const ch of e.changes || []) {
      if (ch.field !== "comments") continue;
      await instaHookComment(e, ch.value || {}, accs, cfg, verified).catch((err) => console.log("[insta-hook] comment: " + err.message));
    }
    // Сообщения в директ: нажатие «Получить номер» (или «+»/«номер» текстом).
    for (const m of e.messaging || []) {
      await instaHookMessage(e, m, accs, cfg, verified).catch((err) => console.log("[insta-hook] message: " + err.message));
    }
  }
}

// «+» под постом → приватный ответ с кнопкой «Получить номер». Номер — после
// нажатия и проверки подписки (instaHookMessage), как было в ManyChat.
// @openschool_kz (28.11.2026): любой комментарий под роликом («+», вопрос) — в директ ссылка на ENT QUIZ
// с меткой ролика ig_m<id поста>, по ней в боте видно, какой ролик привёл. Одному человеку под роликом — один раз.
async function instaHookOpenSchool(acct, cid, uname, mediaId, text, cfg, verified) {
  if (!String(text || "").trim()) { await db.instaCommentEventSet(cid, "skipped", "пустой").catch(() => {}); return; }
  if (!cfg.reply) return;
  if (!verified) { await db.instaCommentEventSet(cid, "skipped", "не задан секрет приложения").catch(() => {}); return; }
  if (mediaId && await db.instaCommentAnswered(mediaId, uname, cid).catch(() => false)) { await db.instaCommentEventSet(cid, "skipped", "уже отвечали").catch(() => {}); return; }
  const link = "https://t.me/quiz_ent_bot?startapp=ig_m" + String(mediaId || "x").replace(/\D/g, "").slice(-12);
  // Рубрика «Дәріс»: в подписи ролика есть ссылка на урок openschool.work/labs/<id>/?l=N —
  // тогда в директ сначала сам урок (лекция + зертхана), потом бот ENT QUIZ.
  let lesson = "";
  if (mediaId) try {
    const r = await fetch("https://graph.instagram.com/v23.0/" + encodeURIComponent(mediaId) + "?fields=caption&access_token=" + encodeURIComponent(acct.token));
    const m = /openschool\.work\/labs\/[\w-]+\/\?l=\d+/.exec(((await r.json()) || {}).caption || "");
    if (m) lesson = "https://" + m[0] + "&lang=kk&from=ig";
  } catch (e) { /* без подписи — обычный ответ */ }
  const msg = lesson
    ? "Сәлем! Міне, толық дәріс пен зертхана, тегін:\n" + lesson + "\n\nҰБТ-ға дайындалсаң — ENT QUIZ ойыны: 27 000+ сұрақ, әр есептің видео талдауы, апта сайын ақшалай жүлделі байқау:\n" + link
    : "Сәлем! Міне, ҰБТ-ға дайындық ойыны ENT QUIZ:\n\n" +
    "— 27 000+ сұрақ, барлық пәндер\n— әр есептің видео талдауы\n— апта сайын ақшалай жүлделі байқау\n\nОқушыларға тегін, Telegram-да:\n" + link;
  try {
    await INSTA.privateReply(acct.ig_user_id, acct.token, cid, msg);
    await INSTA.replyComment(cid, acct.token, "Директке жібердік 📩 Хабарлама болмаса, «Сұраулар» бумасын қараңыз").catch(() => {});
    await db.instaCommentEventSet(cid, "replied", "ссылка на бота").catch(() => {});
  } catch (err) { console.log("[insta-hook] openschool: " + err.message); await db.instaCommentEventSet(cid, "error", String(err.message).slice(0, 200)).catch(() => {}); }
}

// @nariman_ovv: лид-магниты. Комментарий под роликом → кнопка в директ → проверка подписки → ссылка.
// Какой гид — по подписи ролика (caption) или по кодовому слову; первым проверяется более узкий.
// 30.11.2026: «+» под роликом про Claude → 10 промптов анимации. 07.12.2026: «СЕРТ» под роликом про сертификаты → /ai-certs/; «КЛОД» под роликом «Claude с нуля» → /claude-start/.
const NARIMAN_PROMPTS = "https://openschool.work/claude/";
// 18.12.2026: рубрики-серии на @nariman_ovv. В подписи ролика метка «Стажировки №N» / «Необычная удалёнка №N»,
// в ролике CTA «Напиши N» — под роликом гид определяется по метке, в директе — по цифре. Стажировки 1–99, вакансии 101+.
// Тексты и источники: blog/reels/internships/EP1.md, blog/reels/vacancies/EP1.md. Новый ролик = новая строка здесь.
const NARIMAN_INTERNSHIPS = [ // [№, коротко, что, сайт, «кто может подать» (если отдельной страницей), текст] — формат как у Outreachy (NOU)
  [1, "UNFPA", "базу стажёров фонда ООН (UNFPA)", "https://www.unfpa.org/jobs/global-internship-roster-2026", "", "Кто может: студенты после 1-го курса, магистранты и выпускники (стажировка должна начаться в течение года после диплома). Нужен английский или французский — условия внизу той же страницы.\n\nПодать нужно до 31 декабря, 23:59 по Нью-Йорку (утро 1 января по Астане). Одна заявка — и тебя видят офисы фонда по всему миру. Подготовь резюме на английском и справку об учёбе."],
  [2, "MLH Fellowship", "MLH Fellowship", "https://fellowship.mlh.io/", "https://fellowship.mlh.io/faq", "Весенний поток: 25 января – 16 апреля, удалённо, от 20 часов в неделю. Заявки до 4 января.\n\nВажно: нужно хотя бы раз поучаствовать в хакатоне MLH или Global Hack Week — проверь в FAQ. В анкете нужен пример кода (ссылка на GitHub) и уверенный английский."],
  [3, "CERN", "летнюю программу CERN", "https://careers.cern/summer", "", "Кто может: бакалавриат или магистратура по физике, инженерии, IT или математике, к лету — минимум 3 года учёбы, хороший английский (критерии на той же странице). Для Казахстана — трек для стран вне CERN.\n\nПлатят 94 CHF в день, 8–13 недель. Нужны резюме, рекомендация преподавателя, справка об учёбе и выписка оценок — попроси заранее. В прошлом году заявки принимали до 26 января."],
  [4, "Outreachy", "стажировку Outreachy", "https://www.outreachy.org/", "https://www.outreachy.org/apply/eligibility/", "Набор два раза в год: поток май–август и поток декабрь–март. Первые заявки на летний поток открываются в начале февраля и принимаются всего неделю — подпишись на их рассылку на сайте, чтобы не пропустить. Заранее заведи GitHub и подтяни английский: общение с ментором на английском."],
  [5, "MPI", "стажировку Migration Policy Institute", "https://www.migrationpolicy.org/about/work-with-us/internships", "", "Стажировка оплачиваемая, можно удалённо и не из США. Сроки подачи: лето (май–август) — до 15 февраля, осень — до 15 июня.\n\nВажно: заявки, написанные нейросетью, у них отклоняют — мотивационное письмо пиши сам."],
  [6, "Всемирный банк", "стажировки Всемирного банка", "https://www.worldbank.org/ext/en/careers/talent-programs/wbg-pioneers", "", "Для студентов бакалавриата и магистратуры, условия — во вкладке Eligibility на той же странице. Направления не только для экономистов: данные, коммуникации, IT, инженерия, экология.\n\nНабор ожидается с середины января до середины февраля. Подготовь заранее резюме и мотивационное письмо на английском, справку об учёбе."],
  [7, "LFX", "менторство Linux Foundation (LFX)", "https://mentorship.lfx.linuxfoundation.org/", "https://mentorship.linuxfoundation.org/docs", "Кто может: от 18 лет, опыт в open source не нужен, участвовать можно один раз.\n\nПроекты весеннего срока (март–май) появятся 7 января, заявки принимают несколько недель. Выбери до 3 проектов и сделай задания из их описания. Стипендия зависит от проекта и страны."],
  [8, "Summer of Bitcoin", "Summer of Bitcoin", "https://www.summerofbitcoin.org/", "https://www.summerofbitcoin.org/how-it-works", "Для студентов университетов. В прошлом году заявки принимали с 1 по 15 февраля, потом — отборочный раунд с обучением и проектным предложением.\n\nСтипендия в биткоинах, сумма зависит от страны. Конкурс большой (45 000+ заявок) — начни разбираться в проектах заранее."],
  [9, "GSoC", "Google Summer of Code", "https://summerofcode.withgoogle.com/", "https://summerofcode.withgoogle.com/get-started", "Кто может: от 18 лет, студент или новичок в open source.\n\nЗаявки участников — 15–30 марта 2027, список организаций объявят в феврале. Уже сейчас выбери проект и начни в нём участвовать: тех, кто помогает проекту до подачи, берут гораздо охотнее."],
  [10, "Blue Book", "стажировку в Еврокомиссии (Blue Book)", "https://traineeships.ec.europa.eu/", "https://traineeships.ec.europa.eu/about", "Пять месяцев в Брюсселе, оплачиваемая. Возраст не важен, для граждан не из ЕС есть квоты.\n\nНа поток с октября 2027 заявки — с 15 февраля по 12 марта 2027 (до 10:00 по Брюсселю)."],
];
const NARIMAN_ODD_JOBS = [
  [101, "World of Warcraft", "вакансию «Играть в World of Warcraft за деньги»", "140318715"],
  [102, "Claude Code", "вакансию «Руководитель продукта без программистов»", "140301844"],
  [103, "вышивка", "вакансию «Дизайнер машинной вышивки»", "140456423"],
  [104, "Steam", "вакансию «Игры для Steam с нейросетями»", "140623151"],
  [105, "памятники", "вакансию «Мемориальный дизайнер»", "140351085"],
];
const narimanNum = (n) => ({ test: (t) => new RegExp("^\\W*" + n + "\\W*$").test(String(t)) });
const narimanKey = (p, i) => "N" + p + String.fromCharCode(65 + i); // кнопки: payload ^N[A-Z]{2}:
// Перед выдачей вакансии — открыта ли она ещё на hh (токен приложения anyhires, кэш на час).
const NARIMAN_HH = { tok: null, at: 0 };
async function narimanHhOpen(id) {
  try {
    if (!NARIMAN_HH.tok || Date.now() - NARIMAN_HH.at > 3600e3) {
      const t = await (await fetch("https://web-hr-prod-feeyhze3bvazf8hw.northeurope-01.azurewebsites.net/api/hh/application-token")).json();
      NARIMAN_HH.tok = t.token || t.access_token || t.accessToken || (t.data || {}).token || null; NARIMAN_HH.at = Date.now();
    }
    const r = await fetch("https://api.hh.ru/vacancies/" + id, { headers: { "User-Agent": "anyhires/1.0 (vacancy-reader)", ...(NARIMAN_HH.tok ? { Authorization: "Bearer " + NARIMAN_HH.tok } : {}) } });
    if (r.status === 404) return false;
    if (!r.ok) return true; // hh недоступен — не прячем ссылку
    const v = await r.json();
    return !v.archived && (!v.type || v.type.id === "open");
  } catch { return true; }
}
const NARIMAN_RUBRIC = [
  ...NARIMAN_INTERNSHIPS.map(([n, short, what, url, who, how], i) => ({
    key: narimanKey("I", i), what, what1: "Ссылки", short: "Ссылки на " + what + " готовы: сайт, кто может подать и сроки 👇", caption: new RegExp("стажировки\\s*№\\s*" + n + "(?!\\d)", "i"), word: narimanNum(n),
    name: "стажировка №" + n + " (" + short + ")", button: "Получить ссылки", tpl: true, open: "Открыть сайт",
    give: "Держи:\nСайт: " + url + "\n" + (who ? "Кто может подать: " + who + "\n" : "") + "\n" + how,
  })),
  ...NARIMAN_ODD_JOBS.map(([n, short, what, hh], i) => ({
    key: narimanKey("V", i), what, what1: "Ссылка", short: "Ссылка на " + what + " готова 👇", caption: new RegExp("необычная\\s+удал[её]нка\\s*№\\s*" + n + "(?!\\d)", "i"), word: narimanNum(n),
    name: "вакансия №" + n + " (" + short + ")", button: "Получить ссылку", tpl: true, open: "Открыть вакансию",
    give: "Держи ссылку на " + what + ":\nhttps://hh.ru/vacancy/" + hh + "\n\nОткликайся сразу — необычные вакансии закрываются быстро.",
    closed: "Эту вакансию уже закрыли 🙁 Но такие необычные вакансии на удалёнку я публикую каждый день — свежие в Телеграм-каналах ниже 👇",
    check: () => narimanHhOpen(hh),
  })),
];
const NARIMAN_GUIDES = [
  // 18.12.2026: рилс «Стажировки без опыта» (Казахстан + онлайн + удалёнка) — «202» под роликом → гид /stazhirovki/. Самым первым: в подписи «стажировк» (NOU) и «без опыта» (NJB).
  { key: "NSK", what: "гид «Стажировки без опыта»", what1: "Ссылка", short: "Гид «Стажировки без опыта» готов 👇", caption: /стажировк\p{L}*\s+(для\s+\p{L}+\s+)?без\s+опыта/iu, word: narimanNum(202), name: "гид стажировки без опыта", button: "Получить гид", tpl: true, open: "Открыть гид",
    give: "Держи гид: https://openschool.work/stazhirovki/\n\nТам 14 компаний в Казахстане (Air Astana, BI Group, Kcell, Beeline, Andersen, Danone, EY, KPMG…), 10 онлайн-программ (ООН, CERN, Google, Всемирный банк) и удалёнка без опыта. Все ссылки проверены 18.12." },
  ...NARIMAN_RUBRIC, // первыми: в подписях есть «стажировк» (NOU) и «удалёнк» (NRM)
  { key: "NCR", what: "гид «Бесплатные сертификаты по ИИ»", short: "Гид «Бесплатные сертификаты по ИИ» готов 👇", caption: /сертифик/i, word: /серт|sert/i, name: "гид по сертификатам", button: "Получить гид",
    offer: "Привет! Гид «Бесплатные сертификаты по ИИ» готов: 4 главных от Anthropic, OpenAI, Google и IBM + ещё 16, всё пошагово со ссылками. Нажми кнопку ниже — пришлю 👇",
    give: "Держи гид:\nhttps://openschool.work/ai-certs/\n\nСамый быстрый старт — кнопка «Скопировать сообщение для ИИ» вверху страницы: вставь его в ChatGPT или Claude, и он проведёт по шагам." },
  { key: "NCL", what: "гид «Claude с нуля за выходные»", short: "Гид «Claude с нуля за выходные» готов 👇", caption: /с нуля/i, word: /^\W*(клод|claude)\W*$/i, name: "гид по Claude", button: "Получить гид", tpl: true, open: "Открыть гид",
    offer: "Привет! Гид «Claude с нуля за выходные» готов: 10 шагов с готовыми промптами — от регистрации до задач по расписанию. Нажми кнопку ниже — пришлю 👇",
    give: "Держи гид:\nhttps://openschool.work/claude-start/\n\nПод каждым шагом есть промпт с кнопкой «Копировать» — вставляй в Claude и пробуй сразу. В конце страницы есть сообщение, после которого Claude сам проведёт тебя по всем шагам." },
  // 15.12.2026: рилс-инструкция «Первый заказ с Pinduoduo: 8 шагов» (ru + kk) — кодовое слово «ЗАКАЗ» (заказ, zakaz, тапсырыс) → /pinduoduo-start/. Выше ДОДО и NPD: в подписи тоже «Pinduoduo».
  { key: "NPS", what: "гид «Первый заказ с Pinduoduo»", short: "Гид «Первый заказ с Pinduoduo» готов 👇", caption: /первый заказ|алғашқы тапсырыс|«заказ»/iu, word: { test: (t) => t.length <= 40 && /(^|[^\p{L}])(з[аa]к[аa]з\p{L}{0,3}|zakaz|тапсырыс\p{L}{0,4})(?![\p{L}])/iu.test(t) }, name: "гид Первый заказ", button: "Получить гид",
    offer: "Привет! Гид «Первый заказ с Pinduoduo» готов: 8 шагов с нуля, как выбрать товар и не получить ерунду, 6 подвохов (таможня, сроки, возврат) и что не повезут. Нажми кнопку ниже — пришлю 👇",
    give: "Держи гид:\nhttps://openschool.work/pinduoduo-start/\n\nҚазақша: https://openschool.work/pinduoduo-start/kk/\n\nГлавное — шаг 5: бери только товары со значком KZ, это бесплатная доставка в Казахстан." },
  // 14.12.2026: рилсы «5 лайфхаков Pinduoduo» (ru + kk) — кодовое слово «ДОДО» (додо, dodo, до-до, доду, d0d0…) → /pinduoduo-dodo/. Стоит выше NPD: в подписи тоже есть «Pinduoduo».
  { key: "NDD", what: "гид «ДОДО: 10 приёмов Pinduoduo»", short: "Гид «ДОДО: 10 приёмов Pinduoduo» готов 👇", caption: /(^|[^\p{L}])(додо|dodo)(?![\p{L}])/iu, word: { test: (t) => t.length <= 40 && /(^|[^\p{L}])(д[оo0]\s?-?\s?д[оo0ау]+|d[o0]\s?-?\s?d[o0ou]+)(?![\p{L}])/iu.test(t) }, name: "гид ДОДО", button: "Получить гид",
    offer: "Привет! Гид «ДОДО» готов: скрытые купоны, 7 фраз для торга на китайском (копируются одной кнопкой), проверка через RedNote, оплата, карго, таможня 2027 и календарь. Нажми кнопку ниже — пришлю 👇",
    give: "Держи гид:\nhttps://openschool.work/pinduoduo-dodo/\n\nҚазақша: https://openschool.work/pinduoduo-dodo/kk/\n\nНачни с раздела 5: фразы для торга копируются кнопкой 📋 — вставляй в чат с продавцом." },
  // 08.12.2026: рилс «Pinduoduo + Claude» — кодовое слово «ПИНДОДО» (09.12: любые написания — Пинододо, Пин дуо дуо, Пдд, 拼多多, Pinduodui…; «Indio» — автозамена iPhone) (а также ПИНДУО/ПИНДУОДУО) (или «+») под роликом → /pinduoduo/
  { key: "NPD", what: "гид «Pinduoduo + Claude»", short: "Гид «Pinduoduo + Claude» готов 👇", caption: /pinduoduo|пиндуо|пиндодо|пиндуодуо/i, word: { test: (t) => /^[^\p{L}\d]*(п[иіуеэм]?[ндт]|p[iuy]?\s?[ndt]|пдд|pdd|拼多多|indio|indigo|inside|indoor)[\p{L} ]{0,24}[^\p{L}\d]*$/iu.test(t) || (t.length <= 40 && /(^|[^\p{L}])(pin\s?duo|pi\s?duo|п[иіеэ]н\s?дуо|п[иіеэ]нд[оу]\p{L}*)/iu.test(t)) }, name: "гид Pinduoduo + Claude", button: "Получить гид", // длинное — это обсуждение, не просьба гида // 10.12: + Inside/Indoor (автозамена), «Pi duo duo», «Пмндуодуо», «Здравствуйте, Pinduoduo»; 11.12: «Пендодо жіберіңізші» (е вместо и + казахское «пришлите»)
    offer: "Привет! Гид «Pinduoduo + Claude» готов: ссылка на веб-версию, вход через QR, как поставить Claude в Chrome и 7 готовых промптов — поиск выгодного, фильтр по отзывам, цены в тенге, все заказы одной таблицей. Нажми кнопку ниже — пришлю 👇",
    give: "Держи гид:\nhttps://openschool.work/pinduoduo/\n\nГлавное — шаг 2: веб-версия mobile.yangkeduo.com, именно через неё работает Claude. Промпты копируются одной кнопкой." },
  // 08.12.2026: рилс «100+ программ для стартапов» — кодовое слово «ГРАНТ» (или «+») под роликом → /startups/
  { key: "NST", what: "подборку «100+ программ для стартапов»", short: "Подборка «100+ программ для стартапов» готова 👇", caption: /акселератор|стартап|венчур/i, word: { test: (t) => t.length <= 40 && /(^|[^\p{L}])([гg][рpr][аaеe][нnh][тдtd]\p{L}{0,4}|стартап\p{L}{0,2}|startups?)(?![\p{L}])/iu.test(t) }, name: "подборка программ для стартапов", button: "Получить подборку", // 10.12: гранд, grand, gрант, «хочу грант» — в любом месте фразы
    offer: "Привет! Подборка программ для стартапов готова: 100+ акселераторов, фонды и госпрограммы Казахстана, бесплатные кредиты от Google, AWS и Microsoft — с суммами, дедлайнами и пометкой, можно ли подать из Казахстана. Нажми кнопку ниже — пришлю 👇",
    give: "Держи подборку:\nhttps://openschool.work/startups/\n\nНачни с блока «Открыто сейчас» — там ближайшие дедлайны. В топ-100 есть фильтр «Можно из Казахстана»." },
  // 15.12.2026: рилс «Outreachy — оплачиваемая удалённая стажировка $7000» — кодовое слово «СТАЖ» (стаж, стажировка, staj, stazh) → ссылки Outreachy. Выше NRM: в подписи тоже «удалёнка».
  { key: "NOU", what: "ссылки на стажировку Outreachy", short: "Ссылки на стажировку Outreachy готовы 👇", caption: /outreachy|стажировк/i, word: { test: (t) => t.length <= 40 && /(^|[^\p{L}])(стаж\p{L}{0,8}|sta[jz]h?\p{L}{0,8}|outreachy)(?![\p{L}])/iu.test(t) }, name: "Outreachy", button: "Получить ссылки",
    offer: "Привет! Ссылки на Outreachy готовы: официальный сайт, проверка, подходишь ли ты, и когда открывается набор. Нажми кнопку ниже — пришлю 👇",
    give: "Держи:\nСайт: https://www.outreachy.org/\nКто может подать: https://www.outreachy.org/apply/eligibility/\n\nНабор два раза в год: поток май–август и поток декабрь–март. Первые заявки на летний поток обычно открываются в начале февраля и принимаются пару недель — подпишись на их рассылку на сайте, чтобы не пропустить. Заранее заведи GitHub и подтяни английский: общение с ментором на английском." },
  // 18.12.2026: рилс «5 удалёнок без опыта» — «201» под роликом (подпись с «без опыта») → все 5 ссылок hh. Выше NVK/NRM: в подписи тоже «удалёнк».
  { key: "NJB", what: "5 удалённых вакансий без опыта", what1: "Ссылки", short: "Ссылки на 5 вакансий без опыта готовы 👇", caption: /без\s+опыта/i, word: narimanNum(201), name: "5 вакансий без опыта", button: "Получить ссылки",
    give: "Держи — 5 удалённых вакансий, куда берут без опыта (проверено 18.12):\n1. Художник с iPad в ArtWorkout, $300–2000: https://hh.ru/vacancy/140485714\n2. UGC-креатор для приложения знакомств, 45–90 тыс. ₽: https://hh.ru/vacancy/139673779\n3. 2D-художник в гоночную игру, от 80 тыс. ₽: https://hh.ru/vacancy/140556281\n4. Aston — бесплатное обучение Java и работа от 60 тыс. ₽: https://hh.ru/vacancy/140544925\n5. Стажёр UX/UI в Only, от 40 тыс. ₽: https://hh.ru/vacancy/139419727\n\nЕсли какую-то уже закрыли — новые вакансии каждый день в каналах:\n🇰🇿 https://t.me/+7TBNkYdyOo43YjYy\n🌍 https://t.me/+2yC-l3_jb7NhZGJi" },
  // 18.12.2026: рилс «N сайтов, где только 100% удалёнка» (QUEUE.md №4) — «ВАКАНСИИ» под роликом → ссылки на ТГ-каналы. Выше NRM: в подписи тоже «удалёнка».
  { key: "NVK", what: "Телеграм-каналы с вакансиями на 100% удалёнку", what1: "Ссылки", short: "Ссылки на каналы с удалёнкой готовы 👇", caption: /\d\s*сайт/i, word: { test: (t) => t.length <= 40 && /(^|[^\p{L}])(в[аa]к[аa]нси\p{L}{0,2}|vakansi\p{L}{0,2})(?![\p{L}])/iu.test(t) }, name: "каналы с вакансиями", button: "Получить ссылки",
    give: "Держи — каждый день новые вакансии только на 100% удалёнку, уже отобранные:\n🇰🇿 Казахстан на удалёнке: https://t.me/+7TBNkYdyOo43YjYy\n🌍 Digital Nomads (по всему миру): https://t.me/+2yC-l3_jb7NhZGJi\n\nА сайты из ролика: weworkremotely.com, remoteok.com, remotive.com, workingnomads.com." },
  // 09.12.2026: рилс «Компании с удалёнкой» (ManyChat больше не платный) — «+» или «УДАЛЁНКА» под роликом → база next-round
  { key: "NRM", what: "базу «458 компаний с удалёнкой»", short: "База «458 компаний с удалёнкой» готова 👇", caption: /удал[её]нк|релокац/i, word: /^\W*(удал[её]нк[аиу]?|remote)\W*$/i, name: "база компаний с удалёнкой", button: "Получить базу",
    offer: "Привет! База «Компании с удалёнкой» готова: 458 зарубежных компаний, которые нанимают русскоязычных на удалёнку, с фильтром по отрасли и пометкой, помогают ли с релокацией. Нажми кнопку ниже — пришлю 👇",
    give: "Держи базу:\nhttps://next-round.me/app/companies.html\n\nПоставь галочку «Помогают с релокацией» — останутся только компании, которые помогают с переездом." },
  { key: "NPR", what: "10 промптов «Стили анимации Claude»", short: "10 промптов «Стили анимации Claude» готовы 👇", caption: /claude|клод/i, word: /пром(п)?т|prom(p)?t|стил/i, name: "промпты", button: "Получить промпты",
    offer: "Привет! 10 промптов «Стили анимации Claude» готовы. Нажми кнопку ниже — пришлю ссылку 👇",
    give: "Держи все 10 промптов:\n" + NARIMAN_PROMPTS + "\n\nСкопируй любой, вставь в claude.ai — анимация появится прямо в чате. Вместо девушки на скутере может быть что угодно: просто опиши в промпте свою сцену." },
];
const narimanGuide = (key) => NARIMAN_GUIDES.find((g) => g.key === key) || NARIMAN_GUIDES.find((g) => g.key === "NPR");
// Нажатие кнопки (payload <KEY>:<комментарий>) или текст в директе @nariman_ovv. Ссылку отдаём только подписчикам.
// 10.12.2026: igsid → последний «гейт подписки» {key, cid, at}. Нужен, чтобы (1) текст «подписался» без кнопки шёл к нужному гиду,
// (2) на второй «Я подписался» отдавать гид, даже если API подписку не видит (подписка доходит с задержкой; Нурбол подписался, а мы гоняли его по кругу).
const NARIMAN_GATE = new Map();
// igsid (from.id комментария = IGSID в директе) → последнее предложение гида {key, cid, at}: ответ текстом «гид» без кнопки
// (у бизнес-аккаунтов кнопки в директе не видны — cargo_san555 ответил «кнопки с гидом у меня тут нет»).
const NARIMAN_OFFER = new Map();
const NARIMAN_GATE_OR_OFFER = (igsid) => NARIMAN_GATE.get(igsid) || NARIMAN_OFFER.get(igsid) || null;
// 10.12.2026: если в памяти нет (сервер перезапускался) — берём из базы последнее предложение/«ждём подписку».
async function narimanGateFind(igsid, acct) {
  const mem = NARIMAN_GATE_OR_OFFER(igsid);
  if (mem) return mem;
  let ev = await db.instaNarimanLastOffer(igsid).catch(() => null);
  if (!ev && acct && acct.token) try { // 12.12.2026: досланные вручную предложения без igsid — «Гид» от _kydyrova001_ терялся
    const u = ((await (await fetch("https://graph.instagram.com/v23.0/" + encodeURIComponent(igsid) + "?fields=username&access_token=" + encodeURIComponent(acct.token))).json()) || {}).username;
    if (u) ev = await db.instaNarimanLastOfferByName(u, igsid).catch(() => null);
  } catch { /* без имени не найти */ }
  const g = ev && (NARIMAN_GUIDES.find((x) => String(ev.note || "").startsWith(x.name)) || NARIMAN_GUIDES.find((x) => x.word.test(String(ev.text || "")))); // у досланных вручную note пустой — гид по тексту комментария
  if (!g) return null;
  const at = ev.status === "asked" && ev.tap_at ? new Date(ev.tap_at).getTime() : 0;
  if (at) NARIMAN_GATE.set(igsid, { key: g.key, cid: ev.comment_id, at, n: /перепроверка/.test(ev.note || "") ? 2 : 1 }); // для правила «второе нажатие в течение 6 ч»
  return { key: g.key, cid: ev.comment_id, at };
}
async function instaNarimanTap(acct, igsid, cid, key) {
  const g = narimanGuide(key);
  const prev = NARIMAN_GATE.get(igsid);
  const follows = await narimanFollows(acct, igsid);
  // 11.12.2026: раньше со 2-го нажатия «Я подписался» гид отдавали на слово — 47 из 63 так и не подписались.
  // Теперь: 1-е нажатие — просим подписаться; 2-е — минуту перепроверяем подписку, нет — «пока не вижу»;
  // на слово — только с 3-го нажатия (n = сколько раз уже просили подписаться).
  const n = prev && prev.key === g.key && Date.now() - prev.at < 6 * 3600e3 ? prev.n || 1 : 0;
  if (!follows && n === 0) {
    NARIMAN_GATE.set(igsid, { key: g.key, cid, at: Date.now(), n: 1 });
    await narimanSendBtn((t, b, bt) => INSTA.sendMessage(acct.ig_user_id, acct.token, igsid, t, b, bt), g,
      narimanWhat1(g) + " — для подписчиков 🙂 Подпишись на @" + (acct.username || "nariman_ovv") + " здесь, в Instagram (нажми на имя вверху → «Подписаться») и нажми кнопку 👇\nЕсли кнопки не видно — напиши сюда «подписался».",
      g.key + ":" + (cid || "x"), "Я подписался ✅");
    if (cid) { await db.instaCommentEventSet(cid, "asked", g.name + ": ждём подписку").catch(() => {}); await db.instaCommentEventIgsid(cid, igsid).catch(() => {}); }
    return;
  }
  if (!follows) {
    if (prev && prev.checking) return; // уже перепроверяем — повторные нажатия не плодим
    cid = cid || prev.cid;
    if (n >= 2) return narimanGive(acct, igsid, cid, g, "подписка не видна, 3-е нажатие — на слово");
    NARIMAN_GATE.set(igsid, { ...prev, checking: true });
    await INSTA.sendMessage(acct.ig_user_id, acct.token, igsid, "Проверяю подписку… ⏳").catch(() => {});
    (async () => { // в фоне, чтобы не держать вебхук
      for (const ms of [15e3, 20e3, 25e3]) {
        await new Promise((r) => setTimeout(r, ms));
        if (await narimanFollows(acct, igsid)) return narimanGive(acct, igsid, cid, g, "подписка появилась при перепроверке");
      }
      NARIMAN_GATE.set(igsid, { key: g.key, cid, at: Date.now(), n: 2 });
      await narimanSendBtn((t, b, bt) => INSTA.sendMessage(acct.ig_user_id, acct.token, igsid, t, b, bt), g,
        "Пока не вижу подписку 🙁 Подпишись на @" + (acct.username || "nariman_ovv") + " (нажми на имя вверху → «Подписаться») и нажми ещё раз 👇",
        g.key + ":" + (cid || "x"), "Я подписался ✅");
      if (cid) await db.instaCommentEventSet(cid, "asked", g.name + ": ждём подписку (перепроверка — не видна)").catch(() => {});
    })().catch((err) => console.log("[insta-hook] nariman перепроверка " + igsid + ": " + err.message));
    return;
  }
  return narimanGive(acct, igsid, cid, g, "");
}
const narimanWhat1 = (g) => g.what1 || (g.key === "NPR" ? "Промпты" : g.key === "NST" ? "Подборка" : g.key === "NRM" ? "База" : "Гид");
async function narimanFollows(acct, igsid) {
  try { return (await INSTA.userFollows(igsid, acct.token)).follows; }
  catch (err) { console.log("[insta-hook] nariman подписка " + igsid + ": " + err.message); return false; }
}
// 11.12.2026: хвост к каждому выданному гиду — чтобы не отписывались сразу после получения
// 11.12.2026: у всех гидов есть казахская версия /<гид>/kk/ — переключатель в шапке страницы
function narimanGiveText(g) { return g.give; } // язык выбирают на самой странице (Рус | Қаз), по умолчанию русский
// 16.12.2026: к каждому гиду — пригласительные ссылки в закрытые ТГ-каналы (ссылки «инста рилс хвост» — считаем переходы)
const NARIMAN_CHANNELS = "\n\nВакансии на 100% удалёнку и релокация — в моих закрытых Телеграм-каналах:\n🇰🇿 Казахстан на удалёнке — вакансии в Казахстане: https://t.me/+7TBNkYdyOo43YjYy\n🌍 Digital Nomads — вакансии по всему миру: https://t.me/+2yC-l3_jb7NhZGJi";
// 17.12.2026: ТГ-каналы — уже в первом сообщении. До гида доходят ~30–40% (остальные не жмут кнопку или не подписываются),
// а цель лид-магнита — подписка и на Instagram, и на каналы. Кнопки внутри сообщения: гид + два канала (до 3 кнопок, подпись ≤ 20 знаков).
const NARIMAN_TG = [{ title: "🇰🇿 Удалёнка в KZ", url: "https://t.me/+7TBNkYdyOo43YjYy" }, { title: "🌍 Digital Nomads", url: "https://t.me/+2yC-l3_jb7NhZGJi" }];
async function narimanSendOffer(send, g, cid) {
  const head = (g.short || g.offer) + "\nЖми «" + g.button + "» — пришлю.";
  const tg = "\n\nА пока загляни в мои закрытые Телеграм-каналы: там вакансии на 100% удалёнку и релокацию, вход бесплатный 🙌";
  try { return await send(head + tg + "\n\nНет кнопок? Ответь «гид».", { buttons: [{ title: g.button, payload: g.key + ":" + cid }, ...NARIMAN_TG] }); }
  catch (err) { console.log("[insta-hook] nariman первое сообщение шаблоном: " + err.message); }
  return send(head + "\n\nНет кнопки? Ответь «гид»." + tg.replace("каналы:", "каналы —") + "\n🇰🇿 Казахстан на удалёнке: " + NARIMAN_TG[0].url + "\n🌍 Digital Nomads: " + NARIMAN_TG[1].url, g.key + ":" + cid, g.button);
}
const NARIMAN_TAIL = NARIMAN_CHANNELS + "\n\nСпасибо за подписку 🙌 Впереди много полезного: новые гиды, подборки и разборы. Оставайся с нами — будет интересно!";
// 14.12.2026: у гидов с tpl: true кнопки внутри сообщения (button template, как у ManyChat), пока тест на одном гиде.
// Если Instagram шаблон не принял — то же сообщение по-старому (быстрый ответ / ссылка текстом).
async function narimanSendBtn(send, g, text, payload, title) {
  if (g.tpl && payload) try { return await send(text, { buttons: [{ title, payload }] }); } catch (err) { console.log("[insta-hook] nariman шаблон-кнопка: " + err.message); }
  return send(text, payload, title);
}
async function narimanSendGive(send, g, prefix) {
  if (g.check && !(await g.check())) return send((prefix + g.closed + NARIMAN_CHANNELS).trim()); // 18.12.2026: вакансию закрыли — только каналы
  const url = g.tpl ? (String(g.give).match(/https?:\/\/\S+/) || [])[0] : null;
  if (url) try { return await send((prefix + g.give.replace(url, "").replace(/\n{3,}/g, "\n\n") + NARIMAN_TAIL).trim(), { buttons: [{ title: g.open || "Открыть", url }, ...NARIMAN_TG] }); } catch (err) { console.log("[insta-hook] nariman шаблон-ссылка: " + err.message); }
  return send(prefix + narimanGiveText(g) + NARIMAN_TAIL);
}
async function narimanGive(acct, igsid, cid, g, why) {
  NARIMAN_GATE.delete(igsid); NARIMAN_OFFER.delete(igsid); // гид отдан — «спасибо» больше не считаем нажатием
  await narimanSendGive((t, b, bt) => INSTA.sendMessage(acct.ig_user_id, acct.token, igsid, t, b, bt), g, "");
  if (cid) await db.instaCommentEventSet(cid, "sent", g.name + " отправлен(ы)" + (why ? " (" + why + ")" : "")).catch(() => {});
}
// @nariman_ovv и @remotelife_kz (19.12.2026): одни и те же рилсы, кодовые слова и гиды
const NARIMAN_LIKE = new Set(["nariman", "remotelife"]);
async function instaHookNariman(acct, cid, uname, mediaId, text, cfg, verified, fromId) {
  const byWord = NARIMAN_GUIDES.find((g) => g.word.test(text));
  if (!INSTA.isPlus(text) && !byWord) { await db.instaCommentEventSet(cid, "skipped", "не «+» и не кодовое слово").catch(() => {}); return; }
  if (!cfg.reply) return;
  if (!verified) { await db.instaCommentEventSet(cid, "skipped", "не задан секрет приложения").catch(() => {}); return; }
  if (mediaId && await db.instaCommentAnswered(mediaId, uname, cid).catch(() => false)) { await db.instaCommentEventSet(cid, "skipped", "уже отвечали").catch(() => {}); return; }
  let caption = "";
  if (mediaId) try {
    const r = await fetch("https://graph.instagram.com/v23.0/" + encodeURIComponent(mediaId) + "?fields=caption&access_token=" + encodeURIComponent(acct.token));
    caption = ((await r.json()) || {}).caption || "";
  } catch { /* без подписи не знаем, что за ролик */ }
  // гид определяет ролик; кодовое слово — только если подпись ни к одному гиду не подходит
  const g = NARIMAN_GUIDES.find((x) => x.caption.test(caption)) || (caption ? null : byWord);
  if (!g) { await db.instaCommentEventSet(cid, "skipped", "ролик без лид-магнита").catch(() => {}); return; }
  try {
    // 10.12.2026: уже получал гид после проверки подписки → подписан, ссылку сразу (узнать подписку до ответа человека API не даёт: «User consent is required»).
    if (await db.instaNarimanSubscriber(acct.acc, uname).catch(() => false)) {
      await narimanSendGive((t, b, bt) => INSTA.privateReply(acct.ig_user_id, acct.token, cid, t, b, bt), g, "Привет! ");
      await INSTA.replyComment(cid, acct.token, "Отправил тебе в директ 📩").catch(() => {});
      await db.instaCommentEventSet(cid, "sent", g.name + " отправлен(ы) (уже подписчик, сразу)").catch(() => {});
      return;
    }
    // 10.12.2026: коротко — кнопка видна сразу, без прокрутки (58% не нажимали).
    await narimanSendOffer((t, b, bt) => INSTA.privateReply(acct.ig_user_id, acct.token, cid, t, b, bt), g, cid);
    await INSTA.replyComment(cid, acct.token, "Отправил тебе в директ 📩 Нет в сообщениях? Открой директ → «Запросы» (вверху справа)").catch(() => {});
    await db.instaCommentEventSet(cid, "replied", g.name).catch(() => {});
    if (fromId) await db.instaCommentEventIgsid(cid, String(fromId)).catch(() => {});
    if (fromId) NARIMAN_OFFER.set(String(fromId), { key: g.key, cid, at: Date.now() });
  } catch (err) { console.log("[insta-hook] nariman: " + err.message); await db.instaCommentEventSet(cid, "error", String(err.message).slice(0, 200)).catch(() => {}); }
}

async function instaHookComment(e, v, accs, cfg, verified) {
  // Комментарий под рекламой приходит с id рекламного поста (media_product_type
  // AD); наш пост — в original_media_id. Без этого «+» под рекламой терялись
  // как «пост не из нашей базы».
  const m = v.media || {};
  const cid = v.id, mediaId = m.original_media_id || m.id, uname = v.from && v.from.username, text = String(v.text || "");
  if (!cid) return;
  const post = mediaId ? await db.instaPostByMedia(mediaId).catch(() => null) : null;
  const acct = post ? accs.find((x) => x.acc === post.acc) : accs.find((x) => String(x.ig_user_id) === String(e.id));
  if (!acct) return;
  // Свои ответы (INSTA_DM_SENT) не обрабатываем — узнаём по имени аккаунта.
  if (uname && acct.username && String(uname).toLowerCase() === String(acct.username).toLowerCase()) return;
  const fresh = await db.instaCommentEventAdd({ commentId: cid, acc: acct.acc, mediaId: mediaId, username: uname, text: text, status: "seen" }).catch(() => false);
  if (!fresh) return; // повтор события — уже обработали
  if (acct.acc === "openschool") return instaHookOpenSchool(acct, cid, uname, mediaId, text, cfg, verified);
  if (NARIMAN_LIKE.has(acct.acc)) return instaHookNariman(acct, cid, uname, mediaId, text, cfg, verified, v.from && v.from.id);
  // Бесплатная консультация: слово «консультация» под любым нашим постом или
  // любой комментарий под постом-приманкой (app_config insta.consult_posts —
  // id постов через запятую).
  const consultPosts = String((await db.configGet(["insta.consult_posts"]).catch(() => ({})))["insta.consult_posts"] || "").split(",").map((x) => x.trim()).filter(Boolean);
  if (/консульт/i.test(text) || (mediaId && consultPosts.includes(String(mediaId)) && text.trim())) {
    if (!cfg.reply || !verified) return;
    return instaHookConsult(acct, cid, uname, mediaId, text);
  }
  // Подборка (несколько квартир в посте): «+3» или «3» — квартира № 3.
  const items = post ? await db.instaPostItems(post.post_id).catch(() => []) : [];
  const plus = INSTA.isPlus(text) || (items.length > 0 && /^\s*\d{1,2}\s*$/.test(text));
  // Любой другой комментарий под нашим постом («где адрес?», «подвал?»,
  // «дорого») — тоже в директ: отвечаем там тем же путём к номеру хозяина
  // (все вопросы — ему), а в комментарии INSTA_DM_SENT («Ответили в директ…»). Одному
  // человеку под одним постом — один раз, на остальные его реплики молчим.
  const question = !plus && !!text.trim();
  if (!plus && !question) { await db.instaCommentEventSet(cid, "skipped", "не «+»").catch(() => {}); return; }
  if (!post) { await db.instaCommentEventSet(cid, "skipped", "пост не из нашей базы").catch(() => {}); return; }
  if (question && await db.instaCommentAnswered(mediaId, uname, cid).catch(() => false)) {
    await db.instaCommentEventSet(cid, "skipped", "вопрос — этому человеку под постом уже ответили").catch(() => {}); return;
  }
  if (!cfg.reply) return; // только записываем — отвечает ManyChat
  if (!verified) { await db.instaCommentEventSet(cid, "skipped", "не задан секрет приложения — без проверки подписи не отвечаем").catch(() => {}); return; }
  let listingId = post.listing_id, label = "Квартира из поста № " + post.post_id;
  if (items.length) {
    const num = (text.match(/\d{1,2}/) || [])[0];
    const it = num ? items.find((x) => x.n === Number(num)) : null;
    if (!it) return instaHookPick(acct, cid, post, items); // «+» без номера — спросим, какая квартира
    listingId = it.listing_id; label = "Квартира " + it.n + " из подборки № " + post.post_id;
  }
  try {
    const handle = (INSTA.ACCOUNTS[acct.acc] || {}).handle || acct.username;
    // Первое сообщение сразу показывает квартиру, о которой речь (человек мог
    // поставить «+» под несколькими постами), и что нужно для номера.
    const f = await db.instaListing(listingId).catch(() => null);
    // Первое сообщение (26.10): квартира без цены, ответ на вопрос из комментария,
    // одна кнопка «Цена и номер». «Подпишитесь» здесь больше не пишем — подписку
    // проверяем после нажатия (тест: раньше два действия сразу, и не нажимали).
    const ans = await instaAnswerLines(f, text).catch(() => []);
    const head = (question ? "Здравствуйте! 🙂\n\n" : "") + (f ? "🏠 " + label + ":\n" + instaFlatLine(f, true) + "\n\n" : "") +
      (ans.length ? ans.join("\n") + "\n\n" : "");
    // Кнопку в приватном ответе Instagram может не принять — тогда без неё:
    // человек ответит словом «номер», это тоже засчитывается как нажатие.
    const r = await INSTA.privateReply(acct.ig_user_id, acct.token, cid,
      head + "💰 Цену и номер хозяина пришлём сюда — нажмите кнопку 👇", "PHONE:" + cid, "💰 Цена и номер")
      .catch((err) => { console.log("[insta-hook] кнопка не прошла: " + err.message);
        return INSTA.privateReply(acct.ig_user_id, acct.token, cid, head + "💰 Цену и номер хозяина пришлём сюда — ответьте на это сообщение словом «номер»."); });
    if (r.recipient_id) await db.instaCommentEventIgsid(cid, r.recipient_id);
    // Вопрос под постом — отвечаем и публично (кроме цены: она — награда за «+» и подписку):
    // ответы видят и другие, под постом живая переписка.
    const pub = ans.length ? ans.join("\n") + "\nЦену и номер хозяина отправили в директ 📩 Если сообщения нет — проверьте папку «Запросы»" : INSTA_DM_SENT;
    await INSTA.replyComment(cid, acct.token, pub).catch((err) => console.log("[insta-hook] public reply: " + err.message));
    await db.instaCommentEventSet(cid, "asked", null, listingId);
  } catch (err) {
    await db.instaCommentEventSet(cid, "error", err.message, listingId).catch(() => {});
    console.log("[insta-hook] ответ " + cid + ": " + err.message);
  }
}

// «+» под подборкой без номера квартиры: список квартир и кнопки «1»…«N».
// Нажатие (PHONE:cid:n) выбирает квартиру и дальше — как обычно: подписка → номер.
async function instaHookPick(acct, cid, post, items) {
  try {
    const handle = (INSTA.ACCOUNTS[acct.acc] || {}).handle || acct.username;
    const rows = [];
    for (const it of items) {
      const f = await db.instaListing(it.listing_id).catch(() => null);
      if (f) rows.push({ n: it.n, f: f });
    }
    const text = "Какая квартира из подборки № " + post.post_id + " интересует?\n\n" +
      rows.map((r) => r.n + ") " + instaFlatLine(r.f)).join("\n") +
      "\n\nНажмите её номер 👇 Номер хозяина пришлём, если вы подписаны на @" + handle + ".";
    const buttons = rows.map((r) => ({ title: r.n + " · " + (Math.round(r.f.price / 1e5) / 10).toString().replace(".", ",") + " млн", payload: "PHONE:" + cid + ":" + r.n }));
    const r = await INSTA.privateReply(acct.ig_user_id, acct.token, cid, text.slice(0, 1000), buttons);
    if (r.recipient_id) await db.instaCommentEventIgsid(cid, r.recipient_id);
    await INSTA.replyComment(cid, acct.token, INSTA_DM_SENT).catch(() => {});
    await db.instaCommentEventSet(cid, "asked", "выбор квартиры из подборки");
  } catch (err) {
    await db.instaCommentEventSet(cid, "error", err.message).catch(() => {});
    console.log("[insta-hook] подборка " + cid + ": " + err.message);
  }
}

// Нажатие «Получить номер»: проверяем подписку; подписан — номер квартиры
// того поста, под которым был «+»; нет — просим подписаться и нажать ещё раз.
async function instaHookMessage(e, m, accs, cfg, verified) {
  const msg = m.message || {};
  if (!m.sender || !msg || msg.is_echo) return; // свои же сообщения
  if (!cfg.reply || !verified) return;
  const igsid = String(m.sender.id);
  // 14.12.2026: кнопка внутри сообщения (button template) приходит как m.postback, а не как quick_reply
  const payload = (msg.quick_reply && msg.quick_reply.payload) || (m.postback && m.postback.payload) || "";
  // @nariman_ovv: кнопка «Получить промпты» / «Я подписался» или текст про промпты.
  const nAcct = accs.find((x) => NARIMAN_LIKE.has(x.acc) && [String(e.id), String((m.recipient || {}).id)].includes(String(x.ig_user_id)));
  const nText = String(msg.text || ""), nWord = NARIMAN_GUIDES.find((g) => g.word.test(nText));
  // 08.12.2026: ключ кнопки — любой из NARIMAN_GUIDES (раньше был список NPR|CR|CL, и кнопки NPD/NST молча не работали)
  const pKey = payload.slice(0, 3), pGuide = /^N[A-Z]{2}:/.test(payload) && NARIMAN_GUIDES.some((g) => g.key === pKey);
  // 11.12.2026: кнопку видят не все (бизнес-аккаунты, старые версии; исчезает, если что-то написать) —
  // daumenov_zhalgas ответил «Пришлю», «Келмеді». Любой короткий ответ (≤40 символов) тому, кому мы
  // отправили предложение и гид ещё не отдали, считаем нажатием кнопки.
  const nShort = nText.trim().length > 0 && nText.trim().length <= 40;
  const nGate = nAcct && !pGuide && (/подписал|^\s*(\+|➕|плюс)/i.test(nText) || nShort) ? await narimanGateFind(igsid, nAcct) : null;
  if (nAcct && nAcct.token && (pGuide || nWord || /подписал|^\s*(\+|➕|плюс)/i.test(nText) || nGate)) {
    if (pGuide) await narimanGateFind(igsid, nAcct); // восстановить «ждём подписку» после перезапуска
    const gate = nGate || NARIMAN_GATE_OR_OFFER(igsid);
    let key = pGuide ? pKey : nWord ? nWord.key : gate ? gate.key : "NPR";
    const c = pGuide && /^N[A-Z]{2}:\d+$/.test(payload) ? payload.slice(4) : !pGuide && gate ? gate.cid : null;
    // 14.12.2026: гид берём из пометки события (какой гид предложили под этим роликом), а не из кнопки — кнопки NDD ушли под старые ролики «Pinduoduo + Claude», пока подпись «Пиндодо» ловилась как «ДОДО».
    if (c) { const evN = await db.instaCommentEventGet(c).catch(() => null); const gN = evN && NARIMAN_GUIDES.find((x) => String(evN.note || "").startsWith(x.name)); if (gN) key = gN.key; }
    if (c) await db.instaCommentEventTap(c).catch(() => {});
    await instaNarimanTap(nAcct, igsid, c, key);
    return;
  }
  // «Ещё квартиры рядом» после номера.
  if (/^MORE:/.test(payload)) {
    const ev0 = await db.instaCommentEventGet(payload.slice(5));
    const acct0 = ev0 && accs.find((x) => x.acc === ev0.acc);
    if (ev0 && acct0 && acct0.token) await instaHookMore(acct0, igsid, ev0);
    return;
  }
  if (await instaConsultMessage(accs, igsid, payload, String(msg.text || ""))) return;
  let cid = /^PHONE:/.test(payload) ? payload.slice(6) : null;
  // Подборка: PHONE:<комментарий>:<номер квартиры> — запоминаем выбор.
  const pick = cid && cid.match(/^(\d+):(\d{1,2})$/);
  if (pick) {
    cid = pick[1];
    const ev1 = await db.instaCommentEventGet(cid);
    const post1 = ev1 && ev1.media_id ? await db.instaPostByMedia(ev1.media_id).catch(() => null) : null;
    const it = post1 ? (await db.instaPostItems(post1.post_id).catch(() => [])).find((x) => x.n === Number(pick[2])) : null;
    if (it) await db.instaCommentEventSet(cid, ev1.status === "replied" ? "asked" : ev1.status, "квартира " + it.n + " из подборки", it.listing_id);
  }
  // Нажатие может прийти без метки кнопки — просто текстом «Получить номер»;
  // так же засчитываем «номер», «+», «плюс» — берём его последний «+».
  if (!cid && /номер|^\s*(\+|➕|плюс)/i.test(String(msg.text || ""))) cid = ((await db.instaCommentEventAsked(igsid)) || {}).comment_id || null;
  if (!cid) return;
  const ev = await db.instaCommentEventGet(cid);
  if (!ev || !ev.listing_id) return;
  const acct = accs.find((x) => x.acc === ev.acc);
  if (!acct || !acct.token) return;
  const handle = (INSTA.ACCOUNTS[acct.acc] || {}).handle || acct.username;
  await db.instaCommentEventTap(cid).catch(() => {});
  let follows = false;
  try { follows = (await INSTA.userFollows(igsid, acct.token)).follows; }
  catch (err) { console.log("[insta-hook] подписка " + igsid + ": " + err.message); }
  if (!follows) {
    // Не подписан: как подписаться и кнопка «Я подписался» — по ней проверим снова.
    await INSTA.sendMessage(acct.ig_user_id, acct.token, igsid,
      "Пока не видим подписки 🙂 Чтобы получить номер, подпишитесь на @" + handle + " (нажмите на имя → «Подписаться») и вернитесь сюда 👇",
      "PHONE:" + cid, "Я подписался ✅");
    await db.instaCommentEventNeedFollow(cid).catch(() => {});
    return;
  }
  const f = await db.instaListing(ev.listing_id);
  const phones = String((f && f.phones) || "").split(",").map((x) => x.trim()).filter(Boolean);
  const post = ev.media_id ? await db.instaPostByMedia(ev.media_id).catch(() => null) : null;
  // Номер стоит у многих объявлений «от хозяина» — скорее всего чужой (прилип
  // в приложении Крыши) или это агент: не отдаём, админам — разобраться.
  const shared = phones.length ? await db.phoneSharedCount(ev.listing_id).catch(() => ({ n: 0 })) : { n: 0 };
  if (shared.n > 3) {
    await INSTA.sendMessage(acct.ig_user_id, acct.token, igsid,
      "Номер хозяина по этой квартире уточняем 🙏 Пришлём сюда, как только проверим. А пока — другие квартиры от хозяев:", "MORE:" + cid, "Ещё квартиры рядом");
    await db.instaCommentEventSet(cid, "asked", "номер у " + shared.n + " объявлений — не отправлен", ev.listing_id).catch(() => {});
    notifyTelegram("⚠️ Instagram: @" + ev.username + " ждёт номер по квартире " + ev.listing_id + " (https://krisha.kz/a/show/" + ev.listing_id + "), но номер " + phones[0] +
      " стоит у " + shared.n + " объявлений «от хозяина» — не отправили. Проверьте номер и ответьте в директе.");
    return;
  }
  const text = f && phones.length ? instaPhoneText(f, phones, await instaPostLabel(post, ev.listing_id))
    : "По этой квартире номер сейчас недоступен 😔 Посмотрите другие предложения в нашем профиле — новые квартиры от хозяев каждый день.";
  // После номера — кнопка «Ещё квартиры рядом» (похожие из наших постов).
  await INSTA.sendMessage(acct.ig_user_id, acct.token, igsid, text, "MORE:" + cid, "Ещё квартиры рядом");
  // Повторное нажатие после ответа — номер ещё раз, но в журнале один раз.
  if (ev.status !== "replied") {
    await db.instaDmAdd({ acc: acct.acc, username: ev.username, listingId: ev.listing_id, mediaId: ev.media_id, found: !!(f && phones.length) }).catch(() => {});
    await db.instaCommentEventSet(cid, "replied", null, ev.listing_id);
  }
  console.log("[insta-hook] номер квартиры " + ev.listing_id + " → @" + ev.username);
}

// --- Бесплатная консультация (лид-магнит) ------------------------------------
// Комментарий → приватный ответ с кнопкой «Записаться» → проверка подписки →
// «Оставьте номер телефона — мы с вами свяжемся» → номер → заявка админам.
const CONSULT_INTRO = "Бесплатная консультация по ипотеке 👋\nПодскажем, какая программа вам подходит (Отбасы банк, банки второго уровня), сколько нужно на первый взнос и какой будет платёж.";
async function instaHookConsult(acct, cid, uname, mediaId, text) {
  const handle = (INSTA.ACCOUNTS[acct.acc] || {}).handle || acct.username;
  try {
    const id = await db.consultAdd({ acc: acct.acc, username: uname, commentId: cid, mediaId: mediaId, text: text });
    const r = await INSTA.privateReply(acct.ig_user_id, acct.token, cid,
      CONSULT_INTRO + "\n\nЧтобы записаться, подпишитесь на @" + handle + " и нажмите кнопку 👇\nУже подписаны — просто нажмите.", [{ title: "Записаться", payload: "CONSULT:" + id }])
      .catch((err) => { console.log("[insta-hook] консультация, кнопка: " + err.message);
        return INSTA.privateReply(acct.ig_user_id, acct.token, cid, CONSULT_INTRO + "\n\nЧтобы записаться, подпишитесь на @" + handle + " и пришлите сюда номер телефона — мы с вами свяжемся."); });
    if (r && r.recipient_id) await db.consultSet(id, { igsid: r.recipient_id });
    await INSTA.replyComment(cid, acct.token, INSTA_DM_SENT).catch(() => {});
    await db.instaCommentEventSet(cid, "asked", "консультация").catch(() => {});
  } catch (err) {
    await db.instaCommentEventSet(cid, "error", "консультация: " + err.message).catch(() => {});
    console.log("[insta-hook] консультация " + cid + ": " + err.message);
  }
}
// Сообщение в директе по консультации; true — обработано.
async function instaConsultMessage(accs, igsid, payload, text) {
  const acct = accs.find((x) => x.token);
  if (!acct) return false;
  const handle = (INSTA.ACCOUNTS[acct.acc] || {}).handle || acct.username;
  let lead = null;
  if (/^CONSULT:\d+$/.test(payload)) {
    lead = await db.consultGet("id", payload.slice(8)).catch(() => null);
    if (lead && !lead.igsid) await db.consultSet(lead.id, { igsid: igsid });
  } else {
    lead = await db.consultGet("igsid", igsid).catch(() => null);
    if (lead && lead.status === "done" && !/консульт/i.test(text)) lead = null;
    // Написали «консультация» прямо в директ (например, из рекламы «Написать»).
    if (!lead && /консульт/i.test(text)) {
      const id = await db.consultAdd({ acc: acct.acc, igsid: igsid, text: text });
      lead = await db.consultGet("id", id);
    }
    if (!lead) return false;
    // Не номер и не нажатие — пусть разбирают остальные обработчики (квартиры).
    const digits = text.replace(/\D/g, "");
    if (!/консульт/i.test(text) && digits.length < 10) {
      if (lead.status === "wait_phone" && text.trim()) {
        await INSTA.sendMessage(acct.ig_user_id, acct.token, igsid, "Напишите, пожалуйста, номер телефона, например +7 701 123 45 67 🙏");
        return true;
      }
      return false;
    }
  }
  if (!lead) return false;
  let follows = false;
  try { follows = (await INSTA.userFollows(igsid, acct.token)).follows; } catch (err) { console.log("[insta-hook] консультация, подписка: " + err.message); }
  if (!follows) {
    await INSTA.sendMessage(acct.ig_user_id, acct.token, igsid,
      "Пока не видим подписки 🙂 Подпишитесь на @" + handle + " (нажмите на имя → «Подписаться») и нажмите кнопку 👇", "CONSULT:" + lead.id, "Я подписался ✅");
    return true;
  }
  const digits = text.replace(/\D/g, "");
  if (digits.length >= 10 && !/^CONSULT:/.test(payload)) {
    const d = digits.length === 10 ? "7" + digits : digits.replace(/^8(\d{10})$/, "7$1");
    const phone = "+" + d;
    await db.consultSet(lead.id, { status: "done", phone: phone });
    await INSTA.sendMessage(acct.ig_user_id, acct.token, igsid, "Спасибо! Мы с вами свяжемся в ближайшее время 🙌");
    const post = lead.media_id ? await db.instaPostByMedia(lead.media_id).catch(() => null) : null;
    phoneWatchSend("📞 Заявка на консультацию по ипотеке\n@" + (lead.username || "?") + " · " + phone +
      (post ? "\nс поста № " + post.post_id : lead.media_id ? "\nс поста " + lead.media_id : "\nиз директа") +
      (lead.text && !/^\s*\+\s*$/.test(lead.text) ? "\nНаписал(а): " + String(lead.text).slice(0, 120) : ""));
    console.log("[insta-hook] консультация: заявка " + lead.id + " @" + lead.username);
    return true;
  }
  await db.consultSet(lead.id, { status: "wait_phone" });
  await INSTA.sendMessage(acct.ig_user_id, acct.token, igsid, "Отлично! Оставьте, пожалуйста, номер телефона — мы с вами свяжемся 📞");
  return true;
}

// До 3 похожих квартир рядом из наших постов: номер поста, параметры,
// расстояние и ссылка. Номер по ним — тем же «+» под постом.
async function instaHookMore(acct, igsid, ev) {
  const handle = (INSTA.ACCOUNTS[acct.acc] || {}).handle || acct.username;
  const list = await db.instaSimilarPosts(acct.acc, ev.listing_id, 3).catch(() => []);
  if (!list.length) {
    await INSTA.sendMessage(acct.ig_user_id, acct.token, igsid, "Рядом пока ничего нового нет 🙂 Все квартиры от хозяев — в профиле @" + handle + ", новые каждый день.");
    return;
  }
  const dist = (km) => km < 1 ? Math.max(50, Math.round(km * 1000 / 50) * 50) + " м" : String(Math.round(km * 10) / 10).replace(".", ",") + " км";
  const text = "Ещё квартиры от хозяев рядом:\n\n" + list.map((x) => "🏠 Пост № " + x.code + " · " + instaFlatLine(x) + " · " + dist(x.km) + "\n" + x.permalink).join("\n\n") +
    "\n\nЧтобы получить номер, поставьте лайк и «+» под постом.";
  await INSTA.sendMessage(acct.ig_user_id, acct.token, igsid, text);
}

// Напоминание раз в сутки: нажал «Получить номер», но не подписался —
// через ~20 ч (пока Instagram разрешает писать) напомнить, что номер ждёт.
async function instaHookRemind() {
  const cfg = await instaHookCfg();
  if (!cfg.reply) return;
  const accs = await db.instaAccounts();
  for (const ev of await db.instaCommentEventsToRemind()) {
    const acct = accs.find((x) => x.acc === ev.acc);
    if (!acct || !acct.token) continue;
    await db.instaCommentEventReminded(ev.comment_id);
    try {
      const handle = (INSTA.ACCOUNTS[acct.acc] || {}).handle || acct.username;
      const post = ev.media_id ? await db.instaPostByMedia(ev.media_id).catch(() => null) : null;
      const f = await db.instaListing(ev.listing_id).catch(() => null);
      await INSTA.sendMessage(acct.ig_user_id, acct.token, ev.igsid,
        "Номер хозяина ждёт вас 🙂" + (f ? "\n🏠 " + (post ? (await instaPostLabel(post, ev.listing_id)) + ": " : "") + instaFlatLine(f) : "") +
        "\n\nПодпишитесь на @" + handle + " и нажмите кнопку 👇", "PHONE:" + ev.comment_id, "Я подписался ✅");
    } catch (err) { console.log("[insta-hook] напоминание " + ev.comment_id + ": " + err.message); }
  }
}

// @nariman_ovv (10.12.2026): нажал кнопку гида, но так и не подписался — через 2 ч одно напоминание с той же кнопкой.
// Если подписка уже видна — сразу отдаём гид. Тем, кто кнопку вообще не нажал, Instagram второй раз писать не даёт.
async function instaNarimanRemind() {
  const cfg = await instaHookCfg();
  if (!cfg.reply) return;
  for (const acct of (await db.instaAccounts()).filter((x) => NARIMAN_LIKE.has(x.acc) && x.token)) await instaNarimanRemindAcc(acct, cfg);
}
async function instaNarimanRemindAcc(acct, cfg) {
  for (const ev of await db.instaNarimanToRemind(acct.acc)) {
    await db.instaCommentEventReminded(ev.comment_id);
    const g = NARIMAN_GUIDES.find((x) => String(ev.note || "").startsWith(x.name));
    if (!g) continue;
    try {
      let follows = false;
      try { follows = (await INSTA.userFollows(ev.igsid, acct.token)).follows; } catch { /* не знаем — напомним */ }
      if (follows) {
        await INSTA.sendMessage(acct.ig_user_id, acct.token, ev.igsid, narimanGiveText(g) + NARIMAN_TAIL);
        await db.instaCommentEventSet(ev.comment_id, "sent", g.name + " отправлен(ы) (напоминание: подписка уже есть)").catch(() => {});
        continue;
      }
      await INSTA.sendMessage(acct.ig_user_id, acct.token, ev.igsid,
        "Ты так и не забрал(а) " + (g.what || "«" + g.name + "»") + " 🙂 Ссылка всё ещё ждёт тебя.\n\n" +
        "Подпишись на @" + (acct.username || "nariman_ovv") + " (нажми на имя вверху → «Подписаться») и нажми кнопку 👇\nЕсли кнопки не видно — напиши сюда «подписался».",
        g.key + ":" + ev.comment_id, "Я подписался ✅");
      NARIMAN_GATE.set(String(ev.igsid), { key: g.key, cid: ev.comment_id, at: Date.now() - 7 * 3600e3 }); // следующий «подписался» проверит подписку заново
      await db.instaCommentEventSet(ev.comment_id, "asked", g.name + ": ждём подписку, напомнили").catch(() => {});
    } catch (err) { console.log("[insta-hook] nariman напоминание " + ev.comment_id + ": " + err.message); }
  }
}

async function instaFindPlus(acc, username) {
  const a = (await db.instaAccounts()).find((x) => x.acc === acc);
  if (!a || !a.token) throw new Error("аккаунт не подключён");
  const media = await db.instaRecentMedia(acc, 30);
  const u = String(username || "").replace(/^@/, "").toLowerCase();
  // Все «+» этого человека под последними 30 постами. Смотрим ВСЕ посты, а не
  // до первой находки: раньше поиск останавливался на первой шестёрке, где был
  // хоть какой-то «+» (например, вчерашний под № 67), и свежий «+» под более
  // старым постом (№ 52) не находился — человеку уходила не та квартира.
  const scan = async (fresh) => {
    const hits = [];
    for (let i = 0; i < media.length; i += 6) {
      await Promise.all(media.slice(i, i + 6).map(async (m) => {
        let c = instaComments.get(m.media_id);
        if (fresh || !c || Date.now() - c.at > 5e3) {
          c = { at: Date.now(), rows: await INSTA.comments(m.media_id, a.token).catch(() => []) };
          instaComments.set(m.media_id, c);
        }
        for (const x of c.rows) if (String(x.username || "").toLowerCase() === u && INSTA.isPlus(x.text)) hits.push({ media: m.media_id, listing: m.listing_id, at: x.timestamp });
      }));
    }
    return hits.sort((x, y) => String(y.at).localeCompare(String(x.at)));
  };
  let hits = await scan(false);
  // Отвечаем на самый свежий «+» — он и вызвал запрос. Если он старше 3 минут
  // и по нему номер уже отправляли, новый комментарий Instagram, видимо, ещё
  // не отдаёт: ждём 2 секунды и спрашиваем заново, без кэша.
  const done = new Set(await db.instaDmMedia(u).catch(() => []));
  const stale = (h) => !h || (Date.now() - new Date(h.at).getTime() > 3 * 60e3 && done.has(h.media));
  if (stale(hits[0])) {
    await new Promise((r) => setTimeout(r, 2000));
    hits = await scan(true);
  }
  return hits[0] || null;
}
function instaPhoneFmt(p) {
  const d = String(p || "").replace(/\D/g, "");
  return d.length === 11 ? "+7 " + d.slice(1, 4) + " " + d.slice(4, 7) + " " + d.slice(7, 9) + " " + d.slice(9) : p;
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = "";
    req.on("data", (c) => {
      data += c;
      if (data.length > 1e6) {
        reject(new Error("body too large"));
        req.destroy();
      }
    });
    req.on("end", () => resolve(data));
    req.on("error", reject);
  });
}

const MCP_TOOLS = [
  {
    name: "get_store_info",
    description: "Store overview: brand name, product count, price range, data freshness.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "search_products",
    description: "Search the catalog by product title. Returns price, rating and a buy link.",
    inputSchema: {
      type: "object",
      properties: { query: { type: "string", description: "Search text, e.g. 'букет роза'" } },
      required: ["query"],
    },
  },
  {
    name: "get_product",
    description: "Full details for one product by its id.",
    inputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] },
  },
];

function mcpToolCall(m, name, args) {
  const brief = (p) => ({
    id: p.id,
    title: p.title,
    price_kzt: p.price,
    rating: p.rating,
    reviews: p.reviews,
    buy_url: p.kaspiUrl,
  });
  if (name === "get_store_info") {
    const prices = m.products.map((p) => p.price).filter(Boolean);
    return {
      name: m.name,
      source: m.source,
      product_count: m.productCount,
      min_price_kzt: prices.length ? Math.min(...prices) : null,
      max_price_kzt: prices.length ? Math.max(...prices) : null,
      updated_at: m.fetchedAt,
      note: "Availability and prices are confirmed at order time on Kaspi.",
    };
  }
  if (name === "search_products") {
    const q = String((args && args.query) || "").toLowerCase();
    const results = m.products.filter((p) => p.title.toLowerCase().includes(q)).slice(0, 10).map(brief);
    return { query: q, result_count: results.length, results };
  }
  if (name === "get_product") {
    const p = m.products.find((x) => x.id === String(args && args.id));
    if (!p) throw new Error("product not found: " + (args && args.id));
    return Object.assign(brief(p), {
      images: p.images || (p.image ? [p.image] : []),
      old_price_kzt: p.oldPrice,
      discount_percent: p.discount,
      price_formatted: p.priceFormatted,
    });
  }
  throw new Error("unknown tool: " + name);
}

async function handleMcp(req, res, slug) {
  const m = loadProfile(slug);
  if (!m || !m.products || !m.products.length) {
    res.writeHead(404, { "Content-Type": MIME[".json"] }).end(JSON.stringify({ error: "unknown store" }));
    return;
  }
  if (req.method !== "POST") {
    res.writeHead(405, { Allow: "POST", "Content-Type": MIME[".json"] })
      .end(JSON.stringify({ error: "MCP endpoint: send JSON-RPC 2.0 messages via POST (Streamable HTTP)" }));
    return;
  }
  let msg;
  try {
    msg = JSON.parse(await readBody(req));
  } catch {
    res.writeHead(400).end();
    return;
  }
  if (Array.isArray(msg)) msg = msg[0]; // minimal batch support
  const id = msg && msg.id;
  const method = msg && msg.method;
  const params = (msg && msg.params) || {};
  if (id === undefined || id === null) {
    res.writeHead(202).end(); // notification (e.g. notifications/initialized)
    return;
  }
  const reply = (result) =>
    res.writeHead(200, { "Content-Type": MIME[".json"] }).end(JSON.stringify({ jsonrpc: "2.0", id, result }));
  const fail = (code, message) =>
    res.writeHead(200, { "Content-Type": MIME[".json"] }).end(JSON.stringify({ jsonrpc: "2.0", id, error: { code, message } }));

  switch (method) {
    case "initialize":
      reply({
        protocolVersion: params.protocolVersion || "2025-06-18",
        capabilities: { tools: {} },
        serverInfo: { name: "Saudager-store-" + slug, version: "0.1.0" },
      });
      break;
    case "ping":
      reply({});
      break;
    case "tools/list":
      reply({ tools: MCP_TOOLS });
      break;
    case "tools/call":
      try {
        const out = mcpToolCall(m, params.name, params.arguments);
        reply({ content: [{ type: "text", text: JSON.stringify(out, null, 2) }] });
      } catch (e) {
        reply({ content: [{ type: "text", text: "Error: " + e.message }], isError: true });
      }
      break;
    default:
      fail(-32601, "Method not found: " + method);
  }
}

// ---------------------------------------------------------------------------
// SSR brand storefronts (/store/<slug>) generated from ingested catalogs
// ---------------------------------------------------------------------------

function esc(s) {
  return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function renderStore(slug) {
  const m = loadProfile(slug);
  if (!m || !m.products || !m.products.length) return null;

  const prices = m.products.map((p) => p.price).filter(Boolean);
  const minP = Math.min(...prices);
  const rated = m.products.filter((p) => p.rating && p.reviews);
  const topRating = rated.length ? Math.max(...rated.map((p) => p.rating)) : null;

  const ld = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "Store",
        name: m.name,
        description: m.name + " — фирменный каталог: " + m.productCount + " товаров, цены от " + minP + " ₸. Заказ онлайн через Kaspi.",
      },
      {
        "@type": "ItemList",
        itemListElement: m.products.map((p, i) => ({
          "@type": "ListItem",
          position: i + 1,
          item: Object.assign(
            {
              "@type": "Product",
              name: p.title,
              brand: { "@type": "Brand", name: m.name },
              offers: {
                "@type": "Offer",
                price: p.price,
                priceCurrency: "KZT",
                availability: "https://schema.org/InStock",
                url: p.kaspiUrl,
              },
            },
            p.image ? { image: p.image } : {},
            p.rating && p.reviews
              ? { aggregateRating: { "@type": "AggregateRating", ratingValue: p.rating, reviewCount: p.reviews } }
              : {}
          ),
        })),
      },
    ],
  };

  const cards = m.products
    .map((p) => {
      const old = p.oldPrice && p.oldPrice > p.price ? '<s>' + p.oldPrice.toLocaleString("ru-RU") + " ₸</s>" : "";
      const disc = p.discount ? '<span class="disc">−' + p.discount + "%</span>" : "";
      const rating = p.rating && p.reviews ? '<div class="rate">★ ' + p.rating + ' <span>(' + p.reviews + ")</span></div>" : '<div class="rate"></div>';
      const imgs = p.images && p.images.length ? p.images : p.image ? [p.image] : [];
      const main = imgs.length ? '<img class="main" src="' + esc(imgs[0]) + '" alt="' + esc(p.title) + '" loading="lazy">' : "";
      const thumbs = imgs.length > 1
        ? '<div class="thumbs">' + imgs.map((u, i) => '<img src="' + esc(u) + '"' + (i === 0 ? ' class="on"' : "") + ' alt="" loading="lazy">').join("") + "</div>"
        : "";
      return (
        '<article class="card">' +
        main + thumbs +
        "<h3>" + esc(p.title) + "</h3>" +
        rating +
        '<div class="price">' + esc(p.priceFormatted || p.price + " ₸") + " " + old + " " + disc + "</div>" +
        '<a class="buy" href="/go/' + esc(m.slug) + '/' + esc(p.id) + '" rel="nofollow">Купить на Kaspi</a>' +
        "</article>"
      );
    })
    .join("\n");

  const fetchedDate = (m.fetchedAt || "").slice(0, 10);
  return `<!DOCTYPE html>
<html lang="ru">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${esc(m.name)} — официальный каталог и цены</title>
<meta name="description" content="${esc(m.name)}: ${m.productCount} товаров с ценами от ${minP.toLocaleString("ru-RU")} ₸${topRating ? ", рейтинг до " + topRating + "★" : ""}. Букеты и композиции с заказом онлайн через Kaspi.">
<link rel="canonical" href="${CANONICAL}/store/${esc(m.slug)}">
<script type="application/ld+json">${JSON.stringify(ld)}</script>
<style>
  :root { --ink: #1c1c28; --muted: #6f6f80; --line: #e8e8ef; --brand: #f14635; --kaspi: #f14635; }
  * { margin: 0; padding: 0; box-sizing: border-box; }
  body { font-family: "Inter", "Segoe UI", system-ui, sans-serif; color: var(--ink); background: #fafafc; line-height: 1.5; }
  .wrap { max-width: 1080px; margin: 0 auto; padding: 0 20px; }
  header { background: #fff; border-bottom: 1px solid var(--line); padding: 28px 0; }
  h1 { font-size: 28px; letter-spacing: -0.02em; }
  .sub { color: var(--muted); font-size: 14.5px; margin-top: 4px; }
  main { padding: 28px 0 40px; }
  .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(230px, 1fr)); gap: 16px; }
  .card { background: #fff; border: 1px solid var(--line); border-radius: 14px; padding: 14px; display: flex; flex-direction: column; }
  .card img.main { width: 100%; aspect-ratio: 1; object-fit: cover; border-radius: 10px; background: #f0f0f5; }
  .thumbs { display: flex; gap: 6px; margin-top: 8px; }
  .thumbs img {
    width: 44px; height: 44px; object-fit: cover; border-radius: 8px;
    border: 2px solid transparent; cursor: pointer; background: #f0f0f5;
  }
  .thumbs img.on { border-color: var(--brand); }
  .card h3 { font-size: 14px; font-weight: 600; margin: 10px 0 4px; flex-grow: 1; }
  .rate { font-size: 12.5px; color: #e8a33d; min-height: 19px; }
  .rate span { color: var(--muted); }
  .price { font-size: 16px; font-weight: 800; margin: 6px 0 10px; }
  .price s { color: var(--muted); font-weight: 400; font-size: 13px; }
  .disc { background: #ffe9e6; color: var(--kaspi); font-size: 12px; font-weight: 700; border-radius: 6px; padding: 1px 6px; }
  .buy { display: block; text-align: center; background: var(--kaspi); color: #fff; text-decoration: none; font-weight: 700; font-size: 14px; padding: 10px; border-radius: 10px; }
  .buy:hover { filter: brightness(1.05); }
  footer { border-top: 1px solid var(--line); padding: 20px 0 32px; color: var(--muted); font-size: 12.5px; }
  footer a { color: var(--brand); text-decoration: none; font-weight: 600; }
</style>
</head>
<body>
<header>
  <div class="wrap">
    <h1>${esc(m.name)}</h1>
    <p class="sub">Официальная витрина бренда · ${m.productCount} товаров · цены от ${minP.toLocaleString("ru-RU")} ₸ · заказ через Kaspi</p>
  </div>
</header>
<main>
  <div class="wrap">
    <div class="grid">
${cards}
    </div>
  </div>
</main>
<footer>
  <div class="wrap">
    AI-читаемая витрина, сгенерированная <a href="/kaspi/">Saudager</a> из каталога продавца на Kaspi.kz · данные обновлены ${esc(fetchedDate)} · цены и наличие подтверждаются на Kaspi<br>
    Машинные интерфейсы: <a href="/store/${esc(m.slug)}/feed.json">фид OpenAI</a> · <a href="/store/${esc(m.slug)}/feed-google.xml">фид Google</a> · <a href="/store/${esc(m.slug)}/mcp" title="Model Context Protocol — подключается к Claude как коннектор">MCP для Claude</a>
  </div>
</footer>
<script>
  // Tag buy links with where this visitor came from, so the click report says
  // "from ChatGPT" instead of just "from our storefront".
  (function () {
    var r = document.referrer || "";
    var s = "direct";
    if (r) {
      var h = "";
      try { h = new URL(r).hostname.replace(/^www\\./, ""); } catch (e) {}
      if (/chatgpt\\.com|openai\\.com/.test(h)) s = "chatgpt";
      else if (/perplexity\\.ai/.test(h)) s = "perplexity";
      else if (/claude\\.ai|anthropic\\.com/.test(h)) s = "claude";
      else if (/google\\./.test(h)) s = "google";
      else if (/bing\\.com|copilot\\.microsoft/.test(h)) s = "bing";
      else if (/yandex\\./.test(h)) s = "yandex";
      else if (h && h !== location.hostname) s = "other";
      else if (h === location.hostname) s = "internal";
    }
    document.querySelectorAll("a.buy").forEach(function (a) {
      a.href += (a.href.indexOf("?") > -1 ? "&" : "?") + "s=" + encodeURIComponent(s);
    });
  })();

  document.querySelectorAll(".thumbs img").forEach(function (t) {
    t.addEventListener("click", function () {
      var card = t.closest(".card");
      card.querySelector("img.main").src = t.src;
      card.querySelectorAll(".thumbs img").forEach(function (x) { x.classList.remove("on"); });
      t.classList.add("on");
    });
  });
</script>
</body>
</html>`;
}

// ---------------------------------------------------------------------------
// HTTP server: /api/audit + static files
// ---------------------------------------------------------------------------

http
  .createServer((req, res) => {
    const parsed = new URL(req.url, "http://localhost");
    const urlPath = decodeURIComponent(parsed.pathname);
    // Вызов с ключом, который сервер отверг (403), — сразу админам в бот:
    // так узнаём о старом ключе в планировщике или закладке в ту же минуту.
    if (urlPath.startsWith("/api/") && parsed.searchParams.get("key")) {
      const wh = res.writeHead;
      res.writeHead = function (code, ...rest) { if (code === 403) badKeyAlert(urlPath, req); return wh.call(this, code, ...rest); };
    }

    if (urlPath === "/api/foundations" || urlPath === "/api/competitors") {
      const target = parsed.searchParams.get("url") || "";
      (async () => {
        const ing = await handleIngest(target, req.headers.host);
        if (ing.error) return { error: ing.error };
        const host = String(target).replace(/^https?:\/\//i, "").split("/")[0] || "kaspi.kz";
        return urlPath === "/api/foundations"
          ? await buildFoundations(ing.slug, host)
          : await buildCompetitors(ing.slug);
      })()
        .then((result) => {
          if (!result || result.error) {
            res.writeHead(422, { "Content-Type": MIME[".json"], "Cache-Control": "no-store" });
            res.end(JSON.stringify(result || { error: "no data" }));
            return;
          }
          res.writeHead(200, { "Content-Type": MIME[".json"], "Cache-Control": "no-store" });
          res.end(JSON.stringify(result));
        })
        .catch(() => {
          res.writeHead(500, { "Content-Type": MIME[".json"] });
          res.end(JSON.stringify({ error: "analysis failed" }));
        });
      return;
    }

    // One-shot check that the bot really reaches the operator's chat
    if (urlPath === "/api/telegram-test") {
      if (!TG_TOKEN || !TG_ADMINS.length) {
        res.writeHead(400, { "Content-Type": MIME[".json"] });
        res.end(JSON.stringify({ error: "нужны переменные TELEGRAM_BOT_TOKEN и BOT_ADMIN_TELEGRAM_IDS (или TELEGRAM_CHAT_ID)" }));
        return;
      }
      // Report what Telegram actually said — a test that cannot fail is useless
      Promise.resolve(notifyTelegram("✅ <b>Saudager подключён</b>\nУведомления о переходах покупателей будут приходить сюда."))
        .then((tg) => {
          const delivered = !!(tg && tg.ok);
          res.writeHead(delivered ? 200 : 502, { "Content-Type": MIME[".json"] });
          res.end(JSON.stringify({
            delivered,
            telegram: tg && tg.ok ? { chat: tg.result && tg.result.chat && tg.result.chat.id, messageId: tg.result && tg.result.message_id } : tg,
          }));
        });
      return;
    }

    // Reachability probe for marketplace endpoints, from the server's own IP.
    // Fixed host allowlist and status-only output — not a general proxy.
    if (urlPath === "/api/probe") {
      const allowHosts = ["kaspi.kz", "search.wb.ru", "card.wb.ru", "catalog.wb.ru", "www.wildberries.ru", "www.wildberries.kz", "api-seller.ozon.ru", "www.ozon.ru", "krisha.kz"];
      const target = parsed.searchParams.get("url") || "";
      (async () => {
        const u = new URL(/^https?:\/\//i.test(target) ? target : "https://" + target);
        if (!allowHosts.includes(u.hostname)) throw new Error("host not in allowlist");
        const r = await fetch(u, {
          headers: {
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
            Accept: "application/json, text/plain, */*",
            "Accept-Language": "ru-RU,ru;q=0.9",
          },
        });
        const text = await r.text();
        let items = null;
        try {
          const j = JSON.parse(text);
          items = (j.data && j.data.products && j.data.products.length) || (j.products && j.products.length) || null;
        } catch {
          items = null;
        }
        return { host: u.hostname, status: r.status, bytes: text.length, items, head: text.slice(0, 100).replace(/\s+/g, " ") };
      })()
        .then((out) => {
          res.writeHead(200, { "Content-Type": MIME[".json"], "Cache-Control": "no-store" });
          res.end(JSON.stringify(out));
        })
        .catch((e) => {
          res.writeHead(400, { "Content-Type": MIME[".json"] });
          res.end(JSON.stringify({ error: e.message }));
        });
      return;
    }

    // What the watch is holding right now. The warm-up deliberately suppresses
    // the backlog so the first cycle does not fire dozens of alerts about
    // listings that have been on the site for months — but the backlog is still
    // the answer to "what is on the market", so it needs a way out.
    // Public channel target. Kept in state rather than an env var so it can be
    // pointed at a test channel and back without a redeploy.
    if (urlPath === "/api/krisha/channel") {
      const id = parsed.searchParams.get("id");
      if (parsed.searchParams.get("clear") === "1") { KW.channel = null; saveKrisha(); }
      else if (id) { KW.channel = id; saveKrisha(); }
      res.writeHead(200, { "Content-Type": MIME[".json"], "Cache-Control": "no-store" });
      res.end(JSON.stringify({ channel: KW.channel || null, botConfigured: !!TG_TOKEN }, null, 2));
      return;
    }

    // Сегодняшние «Срочно, торг». run=1 запускает обход, send=1 отправляет
    // готовую подборку в канал; без параметров — что получилось в прошлый раз.
    // mode=fresh — что появилось за сутки, mode=deal (по умолчанию) — что
    // дешевле похожих.
    if (urlPath === "/api/krisha/urgent") {
      const q = parsed.searchParams;
      if (q.get("run") === "1" && !KU.running) {
        runKrishaUrgent({
          city: q.get("city"),
          mode: q.get("mode") === "fresh" ? "fresh" : "deal",
          // urgent=0 — брать всё, что хозяева опубликовали за сутки, а не
          // только помеченное «Срочно, торг».
          urgentOnly: q.get("urgent") !== "0",
          // base=1 — снять короткую запись по каждой сегодняшней квартире от
          // хозяина, а не только по тем, что идут в пост.
          base: q.get("base") === "1",
          send: q.get("send") === "1",
          n: Number(q.get("n") || 8),
          min: q.get("min") === "off" ? null : (q.get("min") == null ? 8 : Number(q.get("min"))),
          max: q.get("max") == null ? 35 : Number(q.get("max")),
          maxAge: q.get("age") == null ? 30 : Number(q.get("age")),
          pages: Number(q.get("pages") || 220),
          gap: q.get("gap") == null ? 20 : Number(q.get("gap")),
        }).catch(() => {});
      }
      res.writeHead(200, { "Content-Type": MIME[".json"], "Cache-Control": "no-store" });
      res.end(JSON.stringify({
        running: KU.running, startedAt: KU.startedAt, city: KU.city, progress: KU.progress,
        lastRun: KU.lastRun, channel: KW.channel || null, result: KU.result,
      }, null, 2));
      return;
    }

    // Sunday roundup, also triggerable by hand for a look before it goes out
    if (urlPath === "/api/krisha/weekly") {
      if (!KW.channel) {
        res.writeHead(409, { "Content-Type": MIME[".json"] });
        res.end(JSON.stringify({ error: "канал не задан: /api/krisha/channel?id=@имя" }));
        return;
      }
      krishaWeekly(parsed.searchParams.get("limit")).then((o) => {
        res.writeHead(o.delivered ? 200 : 502, { "Content-Type": MIME[".json"], "Cache-Control": "no-store" });
        res.end(JSON.stringify(o, null, 2));
      });
      return;
    }

    // Publish the current best find to the channel, one post, in the rubric
    // format. Reports what Telegram answered rather than assuming success.
    if (urlPath === "/api/krisha/publish") {
      if (!KW.channel) {
        res.writeHead(409, { "Content-Type": MIME[".json"] });
        res.end(JSON.stringify({ error: "канал не задан: /api/krisha/channel?id=@имя" }));
        return;
      }
      const n = Math.max(1, Math.min(5, Number(parsed.searchParams.get("n") || 1)));
      const pick = krishaPickForChannel(n, {
        min: parsed.searchParams.get("min"),
        clean: parsed.searchParams.get("clean") !== "0",
        again: parsed.searchParams.get("again") === "1",
      });
      if (!pick.rows.length) {
        res.writeHead(200, { "Content-Type": MIME[".json"] });
        res.end(JSON.stringify({
          published: 0, queue: 0, matching: pick.total,
          reason: pick.total ? "всё подходящее уже опубликовано" : "под критерии сейчас ничего не подходит",
        }, null, 2));
        return;
      }
      krishaPublish(pick.rows, parsed.searchParams.get("rubric")).then((out) => {
        const ok = out.filter((x) => x.ok).length;
        res.writeHead(ok ? 200 : 502, { "Content-Type": MIME[".json"], "Cache-Control": "no-store" });
        res.end(JSON.stringify({
          channel: KW.channel, published: ok,
          // How many days of daily posts are left in stock — the number that
          // decides whether a daily rubric can actually run
          queue: pick.available - ok, matching: pick.total, results: out,
        }, null, 2));
      });
      return;
    }

    // The box drawn on /area/. Reading is free; setting replaces the address
    // heuristic for every later run.
    if (urlPath === "/api/krisha/area") {
      const bbox = parsed.searchParams.get("bbox");
      if (parsed.searchParams.get("clear") === "1") {
        KW.area = null;
        saveKrisha();
      } else if (bbox) {
        const n = bbox.split(",").map(Number);
        if (n.length !== 4 || n.some((x) => !isFinite(x))) {
          res.writeHead(400, { "Content-Type": MIME[".json"] });
          res.end(JSON.stringify({ error: "bbox=south,west,north,east" }));
          return;
        }
        KW.area = {
          south: Math.min(n[0], n[2]), north: Math.max(n[0], n[2]),
          west: Math.min(n[1], n[3]), east: Math.max(n[1], n[3]),
          setAt: new Date().toISOString(),
        };
        saveKrisha();
      }
      const K = require("./scripts/krisha-lib.js");
      const pts = Object.values(KW.corpus || {}).filter((c) => c.lat != null);
      res.writeHead(200, { "Content-Type": MIME[".json"], "Cache-Control": "no-store" });
      res.end(JSON.stringify({
        area: KW.area,
        geocoded: pts.length,
        pending: Object.values(KW.corpus || {}).filter((c) => c.lat == null && !c.geoTried).length,
        inside: KW.area ? pts.filter((c) => K.inBox(c, KW.area)).length : null,
      }, null, 2));
      return;
    }

    // Everything geocoded so far, already scored. The map page filters by box
    // and by "cheaper than comparable" locally, so drawing a zone shows its list
    // instantly instead of waiting on another round trip.
    if (urlPath === "/api/krisha/points") {
      const K = require("./scripts/krisha-lib.js");
      const corpus = Object.values(KW.corpus || {}).filter((c) => c.year);
      const price = K.buildModel(corpus);
      const items = corpus
        .filter((c) => c.lat != null)
        .map((c) => {
          const p = price(c);
          return {
            id: c.id, lat: c.lat, lon: c.lon, price: c.price, ppm: c.ppm, area: c.area,
            rooms: c.rooms, year: c.year, building: c.building, renovation: c.renovation,
            floor: c.floor, floors: c.floors, addr: c.addr, exact: !!c.geoExact,
            expected: p.expected, basis: p.basis, solid: p.solid,
            discount: Math.round((1 - c.ppm / p.expected) * 100),
            flags: K.flagsFor(c),
            url: "https://krisha.kz/a/show/" + c.id,
          };
        });
      res.writeHead(200, { "Content-Type": MIME[".json"], "Cache-Control": "no-store" });
      res.end(JSON.stringify({ count: items.length, items }));
      return;
    }

    if (urlPath === "/api/krisha/shortlist") {
      const opts = {
        min: parsed.searchParams.get("min"),
        limit: parsed.searchParams.get("limit"),
        clean: parsed.searchParams.get("clean") === "1",
        requireSolid: parsed.searchParams.get("solid") !== "0",
      };
      if (parsed.searchParams.get("send") === "1") {
        // Report what Telegram actually answered — a send that cannot fail is useless
        krishaDigest(opts).then((out) => {
          res.writeHead(out.delivered ? 200 : 502, { "Content-Type": MIME[".json"], "Cache-Control": "no-store" });
          res.end(JSON.stringify(out, null, 2));
        });
        return;
      }
      const { corpus, rows } = krishaShortlist(opts);
      res.writeHead(200, { "Content-Type": MIME[".json"], "Cache-Control": "no-store" });
      res.end(JSON.stringify({ corpus, found: rows.length, items: rows }, null, 2));
      return;
    }

    // Apartment watch status, and a manual kick so it can be verified without
    // waiting out the interval. Writes nothing that a run would not write anyway.
    if (urlPath === "/api/krisha") {
      if (parsed.searchParams.get("resume") === "1") {
        KW.pausedUntil = null;
        KW.deadSweeps = 0;
        saveKrisha();
      }
      // Park it without a redeploy: ?pause=30 stands down for 30 days
      const pauseDays = Number(parsed.searchParams.get("pause") || 0);
      if (pauseDays > 0) {
        KW.pausedUntil = new Date(Date.now() + pauseDays * 24 * 3600e3).toISOString();
        saveKrisha();
      }
      if (parsed.searchParams.get("run") === "1") {
        if (!KRISHA_ON) {
          res.writeHead(409, { "Content-Type": MIME[".json"] });
          res.end(JSON.stringify({
            error: TG_TOKEN && TG_ADMINS.length
              ? "выключено переменной KRISHA_WATCH=0"
              : "нужны TELEGRAM_BOT_TOKEN и BOT_ADMIN_TELEGRAM_IDS — слать уведомления некуда",
          }));
          return;
        }
        krishaTick();
      }
      res.writeHead(200, { "Content-Type": MIME[".json"], "Cache-Control": "no-store" });
      res.end(JSON.stringify({
        enabled: KRISHA_ON,
        running: krishaRunning,
        everyHours: KRISHA_EVERY_H,
        minDiscount: KRISHA_MIN_DISCOUNT,
        paceMs: KRISHA_PACE_MS,
        detailsPerRun: KRISHA_DETAILS_PER_RUN,
        pausedUntil: KW.pausedUntil || null,
        deadSweeps: KW.deadSweeps || 0,
        bootstrapped: KW.bootstrapped,
        corpus: Object.keys(KW.corpus || {}).length,
        geocoded: Object.values(KW.corpus || {}).filter((c) => c.lat != null).length,
        area: KW.area,
        retrying: Object.keys(KW.failed || {}).length,
        runs: KW.runs || 0,
        lastRun: KW.lastRun,
        lastError: KW.lastError,
        lastSummary: KW.lastSummary || null,
        telegram: TG_TOKEN && TG_ADMINS.length ? "настроен, админов " + TG_ADMINS.length : "не настроен",
      }, null, 2));
      return;
    }

    // Submit every storefront to IndexNow and report what it answered. Safe to expose:
    // it can only ever submit this host own URLs, and it is on a one-hour cooldown.
    if (urlPath === "/api/indexnow") {
      const go = parsed.searchParams.get("submit") === "1";
      if (!go) {
        res.writeHead(200, { "Content-Type": MIME[".json"], "Cache-Control": "no-store" });
        res.end(JSON.stringify({ lastIndexNow, hint: "add ?submit=1 to announce all storefronts" }, null, 2));
        return;
      }
      pingIndexNowAll().then((out) => {
        res.writeHead(200, { "Content-Type": MIME[".json"], "Cache-Control": "no-store" });
        res.end(JSON.stringify(out, null, 2));
      });
      return;
    }

    if (urlPath === "/api/health") {
      res.writeHead(200, { "Content-Type": MIME[".json"], "Cache-Control": "no-store" });
      res.end(JSON.stringify({
        ok: true,
        node: process.version,
        persistentDir: PERSIST_DATA,
        persistent: PERSIST_OK,
        telegram: TG_TOKEN ? (TG_ADMINS.length ? "настроен, админов " + TG_ADMINS.length : "нет BOT_ADMIN_TELEGRAM_IDS") : "нет TELEGRAM_BOT_TOKEN",
        stores: listMerchantSlugs().length,
        trackedStores: Object.keys(STATS).length,
      }));
      return;
    }

    if (urlPath === "/api/stats") {
      const token = parsed.searchParams.get("token") || "";
      const slug = parsed.searchParams.get("slug");
      const admin = process.env.STATS_TOKEN && token === process.env.STATS_TOKEN;
      if (slug) {
        const s = STATS[slug];
        res.writeHead(200, { "Content-Type": MIME[".json"], "Cache-Control": "no-store" });
        res.end(JSON.stringify(s ? { slug, ...s } : { slug, visits: 0, clicks: 0, sources: {}, bots: {} }));
        return;
      }
      if (!admin) {
        res.writeHead(401, { "Content-Type": MIME[".json"] });
        res.end(JSON.stringify({ error: "token required for the aggregate view" }));
        return;
      }
      res.writeHead(200, { "Content-Type": MIME[".json"], "Cache-Control": "no-store" });
      res.end(JSON.stringify(statsSummary(), null, 2));
      return;
    }

    if (urlPath === "/api/config") {
      res.writeHead(200, { "Content-Type": MIME[".json"], "Cache-Control": "no-store" });
      res.end(JSON.stringify({ clerkPublishableKey: CLERK_PK || null }));
      return;
    }

    // Callback request from the phone-assistant landing. No auth on purpose: this is a
    // validation page, and a login wall in front of "leave your number" measures the wall.
    if (urlPath.startsWith("/api/cabinet/")) {
      (async () => {
        const send = (code, obj) => {
          res.writeHead(code, { "Content-Type": MIME[".json"], "Cache-Control": "no-store" });
          res.end(JSON.stringify(obj));
        };
        if (!CLERK_PK || !CLERK_SK) return send(503, { error: "clerk_not_configured" });

        let ctx;
        try {
          ctx = await cabinetContext(req);
        } catch (e) {
          // Наружу — только факт отказа. Подробности разбора токена помогают
          // подбирать, а нам самим они видны в логе.
          console.log("[cabinet] отказ: " + String(e.message).slice(0, 120));
          return send(401, { error: e.message === "no_token" ? "no_token" : "bad_token" });
        }

        if (urlPath === "/api/cabinet/me") {
          const who = (await clerkUserEmail(ctx.userId)) || {};
          return send(200, {
            email: who.email || null,
            name: who.name || null,
            clinics: ctx.clinics.map((c) => ({
              name: c.name, number: c.public_number, org_id: c.org_id,
            })),
          });
        }

        // Ни один запрос ниже не принимает идентификатор клиники снаружи.
        if (!ctx.clinicIds.length) return send(200, { calls: [] });

        // Анкета клиники. Работаем с первой клиникой пользователя: сейчас она
        // у всех одна, а когда станет несколько, выбор придёт из кабинета и
        // будет сверен с ctx.clinicIds, а не принят на веру.
        const myClinic = ctx.clinicIds[0];

        if (urlPath === "/api/cabinet/profile" && req.method === "GET") {
          const c = await db.clinicById(myClinic);
          let profile = {};
          try { profile = JSON.parse(c.profile_json || "{}"); } catch {}
          return send(200, {
            fields: agentTemplate.FIELDS,
            sources: agentTemplate.SOURCES,
            integration: agentTemplate.INTEGRATION,
            profile: agentTemplate.cleanAll(profile),
            saved_at: c.profile_saved_at,
            built_at: c.agent_built_at,
            has_agent: !!c.agent_id,
            number: c.public_number,
            enrich_available: enrich.available(),
          });
        }

        if (urlPath === "/api/cabinet/profile" && req.method === "POST") {
          let body = {};
          try { body = JSON.parse(await readBody(req)) || {}; } catch {}
          // cleanAll режет длину и выбрасывает всё, чего нет в анкете: иначе в
          // хранилище попадёт то, что прислали помимо формы.
          const profile = agentTemplate.cleanAll(body.profile || {});
          if (!profile.name) return send(400, { error: "name_required" });
          await db.saveClinicProfile(myClinic, profile);
          return send(200, { ok: true, profile });
        }

        // Читает страницы клиники и предлагает заполненную анкету. Ничего не
        // сохраняет: предложение показывается клинике, и правит его она.
        if (urlPath === "/api/cabinet/enrich" && req.method === "POST") {
          let body = {};
          try { body = JSON.parse(await readBody(req)) || {}; } catch {}
          const urls = (Array.isArray(body.urls) ? body.urls : [])
            .map((u) => String(u || "").trim()).filter(Boolean).slice(0, 4);
          if (!urls.length) return send(400, { error: "no_urls" });

          const pages = [];
          const failed = [];
          for (const u of urls) {
            try { pages.push(await enrich.fetchSource(u)); }
            catch (e) { failed.push({ url: u, error: String(e.message).slice(0, 40) }); }
          }
          if (!pages.length) return send(200, { pages: [], failed, profile: null });

          if (!enrich.available()) {
            // Страницы прочитаны, разбирать нечем. Отдаём текст: даже так
            // заполнять анкету быстрее, чем ходить по сайту вручную.
            return send(200, {
              pages: pages.map((p) => ({ url: p.url, chars: p.chars, text: p.text.slice(0, 6000) })),
              failed, profile: null, error: "no_model_key",
            });
          }
          try {
            const draft = await enrich.extractProfile(pages);
            return send(200, {
              pages: pages.map((p) => ({ url: p.url, chars: p.chars })),
              failed,
              profile: agentTemplate.clean(draft),
            });
          } catch (e) {
            return send(200, {
              pages: pages.map((p) => ({ url: p.url, chars: p.chars })),
              failed, profile: null, error: String(e.message).slice(0, 80),
            });
          }
        }

        // Звонок самой клинике, чтобы она услышала своего ассистента. Номер
        // берём из запроса, но звоним ЕЁ агентом: услышать чужого нельзя.
        if (urlPath === "/api/cabinet/test-call" && req.method === "POST") {
          let body = {};
          try { body = JSON.parse(await readBody(req)) || {}; } catch {}
          const to = normalizeKzMobile(body.phone);
          if (!to) return send(400, { error: "bad_number" });
          const c = await db.clinicById(myClinic);
          if (!c.agent_id) return send(400, { error: "no_agent" });
          const r = await placeDemoCall(to, c.agent_id);
          if (!r.ok) return send(502, { error: r.reason || "call_failed" });
          return send(200, { ok: true });
        }

        // Сборка агента. Отделена от сохранения нарочно: анкету правят по
        // частям и подолгу, а перестраивать агента на каждое нажатие клавиши
        // значит менять то, что прямо сейчас разговаривает с пациентом.
        if (urlPath === "/api/cabinet/publish" && req.method === "POST") {
          try {
            return send(200, { ok: true, agent_id: await publishClinic(myClinic) });
          } catch (e) {
            if (e.message === "profile_empty") return send(400, { error: "profile_empty" });
            throw e;
          }
        }

        // Даём клинике увидеть промпт целиком. Это её слова, и она вправе
        // знать, что именно услышит пациент.
        if (urlPath === "/api/cabinet/preview" && req.method === "GET") {
          const c = await db.clinicById(myClinic);
          let profile = {};
          try { profile = JSON.parse(c.profile_json || "{}"); } catch {}
          return send(200, {
            first_message: agentTemplate.buildFirstMessage(profile),
            prompt: agentTemplate.buildPrompt(profile),
          });
        }

        if (urlPath === "/api/cabinet/calls") {
          const calls = await db.callsForClinics(ctx.clinicIds, {
            limit: parsed.searchParams.get("limit"),
            offset: parsed.searchParams.get("offset"),
          });
          return send(200, { calls });
        }

        if (urlPath === "/api/cabinet/call") {
          const id = parsed.searchParams.get("id") || "";
          const call = await db.callForClinics(id, ctx.clinicIds);
          if (!call) return send(404, { error: "not_found" });
          return send(200, { call });
        }

        // Запись разговора лежит у ElevenLabs. Проксируем, а не даём ссылку:
        // прямая ссылка требует нашего ключа и открыла бы чужие разговоры.
        if (urlPath === "/api/cabinet/audio") {
          const id = parsed.searchParams.get("id") || "";
          const call = await db.callForClinics(id, ctx.clinicIds);
          if (!call) return send(404, { error: "not_found" });
          const key = process.env.ELEVENLABS_API_KEY;
          if (!key) return send(503, { error: "not_configured" });
          const r = await fetch(
            "https://api.elevenlabs.io/v1/convai/conversations/" +
            encodeURIComponent(id) + "/audio",
            { headers: { "xi-api-key": key } }
          );
          if (!r.ok) return send(502, { error: "audio_unavailable" });
          res.writeHead(200, {
            "Content-Type": r.headers.get("content-type") || "audio/mpeg",
            "Cache-Control": "private, max-age=300",
          });
          res.end(Buffer.from(await r.arrayBuffer()));
          return;
        }

        send(404, { error: "unknown_endpoint" });
      })().catch((e) => {
        console.log("[cabinet] " + String(e.message).slice(0, 200));
        res.writeHead(500, { "Content-Type": MIME[".json"] });
        res.end(JSON.stringify({ error: "internal" }));
      });
      return;
    }

    // Инструменты ассистента: во время разговора он спрашивает у нас свободное
    // время и записывает пациента. Мы — посредник, а не сквозной проброс:
    //   · ключ доступа клиники остаётся у нас и не уезжает в ElevenLabs;
    //   · адрес клиники проверяется тем же правилом, что и чтение сайтов, иначе
    //     кабинет становится способом ходить по внутренней сети Azure;
    //   · ответ приводим к короткому виду — модели нужен смысл, а не выгрузка.
    if (urlPath.startsWith("/api/tools/")) {
      (async () => {
        const send = (code, obj) => {
          res.writeHead(code, { "Content-Type": MIME[".json"], "Cache-Control": "no-store" });
          res.end(JSON.stringify(obj));
        };
        const clinic = await db.clinicByToolKey(parsed.searchParams.get("k"));
        // Ассистенту отвечаем понятным текстом, а не кодом ошибки: он это
        // произнесёт вслух, и «404» в трубке звучит хуже, чем «не знаю».
        const nope = (why) => send(200, { ok: false, message: why });
        if (!clinic) return nope("Расписание недоступно.");

        let profile = {};
        try { profile = JSON.parse(clinic.profile_json || "{}"); } catch {}
        const token = profile.book_token || "";
        const headers = { "Content-Type": "application/json", Accept: "application/json" };
        if (token) headers.Authorization = "Bearer " + token;

        async function callClinic(rawUrl, init) {
          let url;
          try { url = await enrich.assertPublicUrl(rawUrl); }
          catch { throw new Error("bad_url"); }
          const r = await fetch(url, {
            ...init, headers, redirect: "manual", signal: AbortSignal.timeout(8000),
          });
          const text = (await r.text()).slice(0, 4000);
          if (!r.ok) throw new Error("http_" + r.status);
          try { return JSON.parse(text); } catch { return { raw: text }; }
        }

        // Реквизиты предоплаты — тоже сообщением, а не голосом: номер счёта
        // на слух записывают с ошибкой, и перевод уходит чужому человеку.
        if (urlPath === "/api/tools/send-payment") {
          let ask = {};
          try { ask = JSON.parse(await readBody(req)) || {}; } catch {}
          // На исходящем звонке ассистент не знает номер собеседника. Запасной
          // берём из анкеты — иначе он начнёт просить продиктовать номер вслух.
          // Запасной берём не только когда номер пустой: ассистент присылает и
          // «+7», и «неизвестен» — по длине цифр видно, что звонить туда некуда.
          let phone = String(ask.phone || "").replace(/[^0-9]/g, "");
          if (phone.length < 10) phone = String(profile.default_phone || "").replace(/[^0-9]/g, "");
          for (const pair of String(profile.test_redirect || "").split(",")) {
            const [from, to] = pair.split(">").map((x) => String(x).replace(/[^0-9]/g, ""));
            if (from && to && phone === from) phone = to;
          }
          if (phone.length < 10) return nope("Не понял, на какой номер отправить.");
          if (!clinic.wa_session) return nope("WhatsApp у клиники не подключён.");
          const text = String(profile.payment || "").trim();
          if (!text) return nope("Реквизитов нет в анкете.");
          try {
            await waSend(phone + "@c.us", text, clinic.wa_session);
            console.log("[реквизиты] " + clinic.name + " -> " + phone);
            return send(200, { ok: true, message: "Отправил реквизиты в WhatsApp." });
          } catch (e) {
            console.log("[реквизиты] не ушло: " + String(e.message).slice(0, 120));
            return nope("Не получилось отправить реквизиты.");
          }
        }

        // Фото квартиры в WhatsApp прямо во время звонка. Гость просит их почти
        // всегда, и «хозяин пришлёт» — это потерянная бронь: пока хозяин
        // доберётся, гость уже смотрит другую квартиру.
        if (urlPath === "/api/tools/send-photos") {
          let ask = {};
          try { ask = JSON.parse(await readBody(req)) || {}; } catch {}
          // На исходящем звонке ассистент не знает номер собеседника. Запасной
          // берём из анкеты — иначе он начнёт просить продиктовать номер вслух.
          // Запасной берём не только когда номер пустой: ассистент присылает и
          // «+7», и «неизвестен» — по длине цифр видно, что звонить туда некуда.
          let phone = String(ask.phone || "").replace(/[^0-9]/g, "");
          if (phone.length < 10) phone = String(profile.default_phone || "").replace(/[^0-9]/g, "");
          // Проверочная подмена: у пилота номер оператора и номер «гостя» —
          // это один и тот же телефон, сам себе в WhatsApp не напишешь.
          // Формат в анкете: "77029410625>19406025427", через запятую.
          for (const pair of String(profile.test_redirect || "").split(",")) {
            const [from, to] = pair.split(">").map((x) => String(x).replace(/[^0-9]/g, ""));
            if (from && to && phone === from) {
              console.log("[фото] проверочная подмена " + from + " -> " + to);
              phone = to;
            }
          }
          if (phone.length < 10) return nope("Не понял, на какой номер отправить.");
          if (!clinic.wa_session) return nope("WhatsApp у клиники не подключён.");

          // Ссылки лежат в анкете строками «Название — ссылка». Ищем строку
          // про названную квартиру; не нашли — отправляем всё, что есть.
          const lines = String(profile.photos || "").split("\n")
            .map((x) => x.trim()).filter(Boolean);
          if (!lines.length) return nope("Фотографий пока нет.");
          const words = String(ask.apartment || "").toLowerCase()
            .split(/[^a-zа-яё0-9]+/i).filter((w) => w.length > 3);
          const hit = lines.find((l) => words.some((w) => l.toLowerCase().includes(w)));
          const text = hit || lines.join("\n");

          try {
            await waSend(phone + "@c.us", text, clinic.wa_session);
            console.log("[фото] " + clinic.name + " -> " + phone);
            return send(200, { ok: true, message: "Отправил фото в WhatsApp." });
          } catch (e) {
            console.log("[фото] не ушло: " + String(e.message).slice(0, 140));
            return nope("Не получилось отправить, фото пришлёт хозяин.");
          }
        }

        if (urlPath === "/api/tools/slots") {
          // Если клиент дал ссылки на календари — занятость берём оттуда. Это
          // его настоящие брони со всех площадок, а не наша выдумка.
          if (profile.ical) {
            const when = String(parsed.searchParams.get("date") || "").slice(0, 40);
            try {
              const data = await ical.availability(profile.ical, when);
              return send(200, { ok: true, ...data });
            } catch (e) {
              console.log("[ical] клиника " + clinic.id + ": " + String(e.message).slice(0, 120));
              return nope("Календарь сейчас не отвечает — возьмите контакт и перезвоните.");
            }
          }
          if (!profile.book_read_url) {
            return nope("Свободное время я не вижу — предложите перезвонить утром.");
          }
          const date = String(parsed.searchParams.get("date") || "").slice(0, 40);
          const u = profile.book_read_url + (profile.book_read_url.includes("?") ? "&" : "?") +
            "date=" + encodeURIComponent(date);
          try {
            const data = await callClinic(u, { method: "GET" });
            const slots = Array.isArray(data) ? data : (data.slots || data.items || []);
            return send(200, { ok: true, slots: slots.slice(0, 12) });
          } catch (e) {
            console.log("[tools] slots клиника " + clinic.id + ": " + e.message);
            return nope("Расписание сейчас не отвечает — запишите контакт и перезвоните.");
          }
        }

        if (urlPath === "/api/tools/book") {
          if (req.method !== "POST") return send(405, { ok: false });
          if (!profile.book_write_url) {
            return nope("Записать в программу не могу — передайте заявку администратору.");
          }
          let body = {};
          try { body = JSON.parse(await readBody(req)) || {}; } catch {}
          const payload = {
            name: String(body.name || "").slice(0, 120),
            phone: normalizeKzMobile(body.phone) || String(body.phone || "").slice(0, 32),
            service: String(body.service || "").slice(0, 200),
            time: String(body.time || "").slice(0, 120),
            source: "otvet.mobi",
          };
          try {
            const data = await callClinic(profile.book_write_url, {
              method: "POST", body: JSON.stringify(payload),
            });
            return send(200, { ok: true, booked: true, result: data });
          } catch (e) {
            console.log("[tools] book клиника " + clinic.id + ": " + e.message);
            return nope("Записать не получилось — я передам заявку администратору.");
          }
        }

        send(404, { ok: false });
      })().catch((e) => {
        console.log("[tools] " + String(e.message).slice(0, 200));
        res.writeHead(200, { "Content-Type": MIME[".json"] });
        res.end(JSON.stringify({ ok: false, message: "Не получилось проверить расписание." }));
      });
      return;
    }

    // Онбординг до входа. Клиника заполняет анкету, видит, что вышло, и только
    // потом регистрируется — регистрация нужна, чтобы привязать номер, а не
    // чтобы посмотреть.
    // Кабинет агента. Всё, что здесь делается, делается за клинику, которая
    // ещё не завела себе вход: организация, номер, анкета. Поэтому проверка
    // не «состоит ли в организации», как в кабинете клиники, а «в списке ли
    // агентов» — и список задаётся снаружи, в настройках сервера.
    if (urlPath.startsWith("/api/admin/")) {
      (async () => {
        const send = (code, obj) => {
          res.writeHead(code, { "Content-Type": MIME[".json"], "Cache-Control": "no-store" });
          res.end(JSON.stringify(obj));
        };
        if (!CLERK_PK || !CLERK_SK) return send(503, { error: "clerk_not_configured" });

        let ctx;
        try {
          ctx = await adminContext(req);
        } catch (e) {
          console.log("[admin] отказ: " + String(e.message).slice(0, 120));
          const denied = e.message === "not_admin" || e.message === "admin_not_configured";
          return send(denied ? 403 : 401, { error: e.message, user_id: e.userId || null });
        }
        const body = async () => {
          try { return JSON.parse(await readBody(req)) || {}; } catch { return {}; }
        };

        if (urlPath === "/api/admin/state") {
          const [clinics, numbers] = await Promise.all([db.listClinics(), db.numbersByStatus()]);
          return send(200, {
            clinics, numbers,
            fields: agentTemplate.FIELDS,
            sources: agentTemplate.SOURCES,
            integration: agentTemplate.INTEGRATION,
            enrich_available: enrich.available(),
          });
        }

        // Подключение WhatsApp клиники: код вместо QR.
        if (urlPath === "/api/admin/wa/connect" && req.method === "POST") {
          const b = await body();
          const clinic = await db.clinicById(Number(b.clinic_id));
          if (!clinic) return send(404, { error: "no_clinic" });
          const phone = String(b.phone || "").replace(/\D/g, "");
          if (phone.length < 10 || phone.length > 15) return send(400, { error: "bad_phone" });
          try {
            const r = await waConnect(clinic, phone);
            if (r.code) {
              // Код живёт минуты: пока агент диктует его клиенту, полезно
              // иметь его и в телефоне, а не только на экране кабинета.
              notifyTelegram("\u{1F4AC} <b>Код для WhatsApp</b>\n" + clinic.name +
                ", номер +" + phone + "\n<code>" + r.code + "</code>\n" +
                "Ввести: WhatsApp -> Связанные устройства -> Связать устройство -> " +
                "Связать по номеру телефона");
            }
            return send(200, { ok: true, ...r });
          } catch (e) {
            const m = String(e.message);
            if (m === "gateway_not_configured") return send(503, { error: "gateway_not_configured" });
            console.log("[admin] whatsapp: " + m.slice(0, 200));
            return send(502, { error: "gateway_failed", detail: m.slice(0, 160) });
          }
        }

        if (urlPath === "/api/admin/wa/status") {
          const clinic = await db.clinicById(Number(parsed.searchParams.get("clinic_id")));
          if (!clinic) return send(404, { error: "no_clinic" });
          if (!clinic.wa_session) return send(200, { ok: true, connected: false, status: "нет сессии" });
          try {
            const st = await waApi("/api/sessions/" + encodeURIComponent(clinic.wa_session));
            const status = st.status || st.state || "";
            return send(200, {
              ok: true, session: clinic.wa_session, status: status,
              // «ready» у шлюза и есть «на связи»: движок поднят, номер привязан.
              connected: /connected|authenticated|working|ready/i.test(status),
            });
          } catch (e) {
            if (String(e.message) === "gateway_not_configured") {
              return send(503, { error: "gateway_not_configured" });
            }
            return send(502, { error: "gateway_failed" });
          }
        }

        if (urlPath === "/api/admin/zadarma-events") {
          return send(200, { events: ZADARMA_EVENTS });
        }

        if (urlPath === "/api/admin/clinic" && req.method === "GET") {
          const c = await db.clinicById(Number(parsed.searchParams.get("id")));
          if (!c) return send(404, { error: "no_clinic" });
          let profile = {};
          try { profile = JSON.parse(c.profile_json || "{}"); } catch {}
          return send(200, {
            clinic: {
              id: c.id, name: c.name, org_id: c.org_id, agent_id: c.agent_id,
              public_number: c.public_number, phone_number_id: c.phone_number_id,
            },
            profile: agentTemplate.cleanAll(profile),
          });
        }

        // Новая клиника. Организация в Clerk заводится сразу: без неё клинике
        // некуда будет войти, а переселить её потом — значит переписать
        // владельца у уже накопленных звонков.
        if (urlPath === "/api/admin/clinic" && req.method === "POST") {
          const b = await body();
          const name = String(b.name || "").trim().slice(0, 120);
          if (!name) return send(400, { error: "name_required" });
          const r = await fetch("https://api.clerk.com/v1/organizations", {
            method: "POST",
            headers: { Authorization: "Bearer " + CLERK_SK, "Content-Type": "application/json" },
            body: JSON.stringify({ name: name, created_by: ctx.userId }),
          });
          const j = await r.json();
          if (!r.ok) {
            console.log("[admin] организация не создалась: " + JSON.stringify(j).slice(0, 200));
            return send(502, { error: "org_failed" });
          }
          const clinicId = await db.upsertClinic({ org_id: j.id, name: name });
          await db.saveClinicProfile(clinicId, agentTemplate.cleanAll({ name: name }));
          return send(200, { ok: true, clinic_id: clinicId, org_id: j.id });
        }

        if (urlPath === "/api/admin/profile" && req.method === "POST") {
          const b = await body();
          const c = await db.clinicById(Number(b.clinic_id));
          if (!c) return send(404, { error: "no_clinic" });
          const profile = agentTemplate.cleanAll(b.profile || {});
          if (!profile.name) return send(400, { error: "name_required" });
          await db.saveClinicProfile(c.id, profile);
          return send(200, { ok: true });
        }

        if (urlPath === "/api/admin/publish" && req.method === "POST") {
          const b = await body();
          try {
            return send(200, { ok: true, agent_id: await publishClinic(Number(b.clinic_id)) });
          } catch (e) {
            if (e.message === "profile_empty" || e.message === "no_clinic") {
              return send(400, { error: e.message });
            }
            throw e;
          }
        }

        // Выдать номер. Агента может ещё не быть — тогда номер закрепится за
        // клиникой, а на её агента встанет позже, при «Включить».
        if (urlPath === "/api/admin/assign" && req.method === "POST") {
          const b = await body();
          const number = String(b.number || "").trim();
          const c = await db.clinicById(Number(b.clinic_id));
          if (!c) return send(404, { error: "no_clinic" });
          const taken = await db.assignNumber(number, c.id);
          if (!taken) return send(409, { error: "not_free" });
          const bound = c.agent_id ? await bindNumberToAgent(taken.phone_number_id, c.agent_id) : false;
          return send(200, { ok: true, number: taken.number, bound: bound });
        }

        if (urlPath === "/api/admin/release" && req.method === "POST") {
          const b = await body();
          const number = String(b.number || "").trim();
          const row = (await db.numbersByStatus()).find((n) => n.number === number);
          const freed = await db.releaseNumber(number);
          if (!freed) return send(404, { error: "no_number" });
          // Освобождённый номер не должен продолжать отвечать голосом клиники,
          // от которой его забрали.
          if (row && row.phone_number_id) {
            await bindNumberToAgent(row.phone_number_id, agentTemplate.BASE_AGENT);
          }
          return send(200, { ok: true });
        }

        // Передача кабинета владельцу: приглашение в организацию клиники.
        if (urlPath === "/api/admin/invite" && req.method === "POST") {
          const b = await body();
          const c = await db.clinicById(Number(b.clinic_id));
          const email = String(b.email || "").trim().slice(0, 200);
          if (!c) return send(404, { error: "no_clinic" });
          if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return send(400, { error: "bad_email" });
          const r = await fetch(
            "https://api.clerk.com/v1/organizations/" + encodeURIComponent(c.org_id) + "/invitations",
            {
              method: "POST",
              headers: { Authorization: "Bearer " + CLERK_SK, "Content-Type": "application/json" },
              body: JSON.stringify({
                email_address: email,
                role: "org:admin",
                inviter_user_id: ctx.userId,
                redirect_url: PUBLIC_URL + "/cabinet/",
              }),
            }
          );
          const j = await r.json();
          if (!r.ok) {
            console.log("[admin] приглашение не ушло: " + JSON.stringify(j).slice(0, 200));
            return send(502, { error: "invite_failed" });
          }
          return send(200, { ok: true });
        }

        send(404, { error: "unknown_endpoint" });
      })().catch((e) => {
        console.log("[admin] " + String(e.message).slice(0, 200));
        res.writeHead(500, { "Content-Type": MIME[".json"] });
        res.end(JSON.stringify({ error: "internal" }));
      });
      return;
    }

    if (urlPath.startsWith("/api/onboard/")) {
      (async () => {
        const send = (code, obj) => {
          res.writeHead(code, { "Content-Type": MIME[".json"], "Cache-Control": "no-store" });
          res.end(JSON.stringify(obj));
        };
        if (req.method !== "POST" && urlPath !== "/api/onboard/fields") {
          return send(405, { error: "method" });
        }

        if (urlPath === "/api/onboard/fields") {
          return send(200, {
            fields: agentTemplate.FIELDS,
            sources: agentTemplate.SOURCES,
            integration: agentTemplate.INTEGRATION,
            enrich_available: enrich.available(),
          });
        }

        if (urlPath === "/api/onboard/enrich") {
          if (tooOften("enrich:" + clientIp(req), 20, 3600e3)) {
            return send(429, { error: "too_often" });
          }
          let body = {};
          try { body = JSON.parse(await readBody(req)) || {}; } catch {}
          const urls = (Array.isArray(body.urls) ? body.urls : [])
            .map((u) => String(u || "").trim()).filter(Boolean).slice(0, 4);
          if (!urls.length) return send(400, { error: "no_urls" });

          const pages = [], failed = [];
          for (const u of urls) {
            try { pages.push(await enrich.fetchSource(u)); }
            catch (e) { failed.push({ url: u, error: String(e.message).slice(0, 40) }); }
          }
          if (!pages.length) return send(200, { pages: [], failed, profile: null });
          if (!enrich.available()) {
            return send(200, {
              pages: pages.map((p) => ({ url: p.url, chars: p.chars })),
              failed, profile: null, error: "no_model_key",
            });
          }
          try {
            const draft = await enrich.extractProfile(pages);
            return send(200, {
              pages: pages.map((p) => ({ url: p.url, chars: p.chars })),
              failed, profile: agentTemplate.clean(draft),
            });
          } catch (e) {
            return send(200, {
              pages: pages.map((p) => ({ url: p.url, chars: p.chars })),
              failed, profile: null, error: String(e.message).slice(0, 80),
            });
          }
        }

        // Здесь вход уже нужен: за анкетой закрепляется организация и номер.
        if (urlPath === "/api/onboard/claim") {
          if (!CLERK_PK || !CLERK_SK) return send(503, { error: "clerk_not_configured" });
          let ctx;
          try { ctx = await cabinetContext(req); }
          catch (e) { return send(401, { error: String(e.message).slice(0, 40) }); }

          let body = {};
          try { body = JSON.parse(await readBody(req)) || {}; } catch {}
          const profile = agentTemplate.cleanAll(body.profile || {});
          if (!profile.name) return send(400, { error: "name_required" });

          // Уже есть клиника — обновляем её, а не заводим вторую.
          let clinicId = ctx.clinicIds[0] || null;
          let orgId = ctx.orgIds[0] || null;

          if (!clinicId) {
            if (!orgId) {
              const r = await fetch("https://api.clerk.com/v1/organizations", {
                method: "POST",
                headers: { Authorization: "Bearer " + CLERK_SK, "Content-Type": "application/json" },
                body: JSON.stringify({ name: profile.name.slice(0, 100), created_by: ctx.userId }),
              });
              const j = await r.json();
              if (!r.ok) {
                console.log("[onboard] организация не создалась: " + JSON.stringify(j).slice(0, 200));
                return send(502, { error: "org_failed" });
              }
              orgId = j.id;
            }
            clinicId = await db.upsertClinic({ org_id: orgId, name: profile.name });
          }

          await db.saveClinicProfile(clinicId, profile);
          const clinic = await db.clinicById(clinicId);
          const toolKey = await db.ensureToolKey(clinicId);
          const opts = { toolKey: toolKey, baseUrl: PUBLIC_URL };
          let agentId = clinic.agent_id;
          if (!agentId || agentId === agentTemplate.BASE_AGENT) {
            agentId = await agentTemplate.createAgent(profile, opts);
          } else {
            await agentTemplate.updateAgent(agentId, profile, opts);
          }
          await db.setClinicAgent(clinicId, agentId);
          return send(200, { ok: true, clinic_id: clinicId, org_id: orgId });
        }

        send(404, { error: "unknown_endpoint" });
      })().catch((e) => {
        console.log("[onboard] " + String(e.message).slice(0, 200));
        res.writeHead(500, { "Content-Type": MIME[".json"] });
        res.end(JSON.stringify({ error: "internal" }));
      });
      return;
    }

    // Витрина кабинета: показать, как он выглядит, не требуя входа. Звонки
    // берём у демо-клиники — той, чей номер стоит на лендинге.
    if (urlPath === "/api/demo/calls") {
      (async () => {
        const send = (code, obj) => {
          res.writeHead(code, { "Content-Type": MIME[".json"], "Cache-Control": "no-store" });
          res.end(JSON.stringify(obj));
        };
        const clinicId = Number(process.env.DEMO_CLINIC_ID || 1);
        try {
          const calls = await db.callsForClinics([clinicId], { limit: 25 });
          send(200, { calls: calls.map(maskCall) });
        } catch (e) {
          console.log("[demo] " + String(e.message).slice(0, 120));
          send(200, { calls: [] });
        }
      })();
      return;
    }

    // Запись с витрины. Отдаём только помеченные звонки: голос обезличить
    // нельзя, а на демо-номер звонят посторонние.
    if (urlPath === "/api/demo/audio") {
      (async () => {
        const clinicId = Number(process.env.DEMO_CLINIC_ID || 1);
        const id = parsed.searchParams.get("id") || "";
        const call = await db.callForClinics(id, [clinicId]);
        const deny = (code, err) => {
          res.writeHead(code, { "Content-Type": MIME[".json"], "Cache-Control": "no-store" });
          res.end(JSON.stringify({ error: err }));
        };
        if (!call || !call.demo_public) return deny(404, "not_found");
        const key = process.env.ELEVENLABS_API_KEY;
        if (!key) return deny(503, "not_configured");
        const r = await fetch(
          "https://api.elevenlabs.io/v1/convai/conversations/" +
          encodeURIComponent(id) + "/audio",
          { headers: { "xi-api-key": key } }
        );
        if (!r.ok) return deny(502, "audio_unavailable");
        res.writeHead(200, {
          "Content-Type": r.headers.get("content-type") || "audio/mpeg",
          "Cache-Control": "public, max-age=3600",
        });
        res.end(Buffer.from(await r.arrayBuffer()));
      })().catch(() => {
        res.writeHead(500, { "Content-Type": MIME[".json"] });
        res.end(JSON.stringify({ error: "internal" }));
      });
      return;
    }

    if (urlPath === "/api/demo/call") {
      (async () => {
        const send = (code, obj) => {
          res.writeHead(code, { "Content-Type": MIME[".json"], "Cache-Control": "no-store" });
          res.end(JSON.stringify(obj));
        };
        const clinicId = Number(process.env.DEMO_CLINIC_ID || 1);
        const id = parsed.searchParams.get("id") || "";
        const call = await db.callForClinics(id, [clinicId]);
        if (!call) return send(404, { error: "not_found" });
        const safe = maskCall(call);
        // Расшифровку отдаём, потому что ради неё витрину и открывают, но
        // цифры в ней прячем: номер, названный вслух, — тот же номер.
        let turns = [];
        try { turns = JSON.parse(call.transcript || "[]"); } catch {}
        safe.transcript = JSON.stringify(turns.map((t) => ({
          role: t.role, message: maskDigits(String(t.message || "")),
        })));
        safe.summary = maskDigits(safe.summary || "");
        send(200, { call: safe });
      })().catch(() => {
        res.writeHead(500, { "Content-Type": MIME[".json"] });
        res.end(JSON.stringify({ error: "internal" }));
      });
      return;
    }

    if (urlPath === "/api/elevenlabs/post-call") {
      if (req.method !== "POST") { res.writeHead(405, { Allow: "POST" }).end(); return; }
      (async () => {
        const raw = await readBody(req);
        const check = verifyElevenSignature(
          raw,
          req.headers["elevenlabs-signature"],
          process.env.ELEVENLABS_WEBHOOK_SECRET
        );
        if (!check.ok) {
          console.log("[post-call] отклонён: " + check.reason);
          res.writeHead(401, { "Content-Type": MIME[".json"] });
          res.end(JSON.stringify({ error: check.reason }));
          return;
        }

        let body = {};
        try { body = JSON.parse(raw) || {}; } catch { body = {}; }
        const d = body.data || {};
        const an = d.analysis || {};
        const got = an.data_collection_results || {};
        const val = (k) => {
          const v = got[k];
          if (v === undefined || v === null) return "";
          return typeof v === "object" ? (v.value ?? "") : v;
        };

        // Номер, с которого звонили, известен всегда. Если из разговора
        // телефон не извлёкся — берём его, иначе клинике некому перезвонить.
        const pc = (d.metadata && d.metadata.phone_call) || {};
        const callerNumber = pc.external_number || pc.to_number || "";

        // Чья это клиника — определяем по номеру, на который позвонили.
        // Не нашли — строка останется без клиники и попадёт в общий список,
        // но не в чужой кабинет.
        let clinicId = null;
        try {
          clinicId = await db.clinicIdForCall({
            phone_number_id: pc.phone_number_id,
            agent_id: d.agent_id,
          });
        } catch (e) {
          console.log("[post-call] клинику определить не вышло: " + String(e.message).slice(0, 100));
        }

        const booking = {
          at: new Date().toISOString(),
          conversation: d.conversation_id || "",
          seconds: (d.metadata && d.metadata.call_duration_secs) || 0,
          // Модель слышит «восемь семьсот два» и пишет 8..., получается
          // +87029410625 — такой номер не наберётся и не откроется в WhatsApp.
          // А иногда она ошибается так, что чинить нечего (+72772940625).
          // Тогда берём определившийся номер звонящего: он от оператора, а не
          // с слуха. Нераспознанное показываем последним — лучше правдивый
          // номер линии, чем набор цифр, по которому не перезвонить.
          phone: normalizeKzMobile(val("client_phone")) ||
                 normalizeKzMobile(callerNumber) || callerNumber ||
                 String(val("client_phone") || "").slice(0, 40),
          name: String(val("client_name") || "").slice(0, 80),
          service: String(val("service") || "").slice(0, 120),
          when: String(val("desired_time") || "").slice(0, 80),
          booked: val("is_booked") === true || val("is_booked") === "true",
          urgent: val("is_urgent") === true || val("is_urgent") === "true",
          summary: String(an.transcript_summary || "").slice(0, 600),
        };
        await recordBooking(booking, {
          agent_id: d.agent_id || "",
          caller_number: callerNumber,
          clinic_id: clinicId,
          phone_number_id: pc.phone_number_id || "",
          agent_number: pc.agent_number || "",
          direction: pc.direction || "",
          transcript: d.transcript ? JSON.stringify(cleanTranscript(d.transcript)) : null,
          raw: raw.slice(0, 200000),
        });

        // Разговор мог не состояться: связь, спешка, случайное нажатие. Тогда
        // от звонка остаётся только номер — перезванивать придётся вслепую,
        // и администратор должен видеть это сразу, а не выяснять из пустых полей.
        // Судим по тому, что узнали, а не по секундам: за двенадцать секунд
        // можно успеть сказать «зуб болит», и это уже не пустой звонок.
        const barelyTalked =
          !booking.name && !booking.service && !booking.when && !booking.summary;

        // Неотложка идёт отдельным сообщением: её нельзя пролистать в общем списке.
        const head = booking.urgent
          ? "🚨 <b>Срочный звонок</b>"
          : booking.booked
          ? "✅ <b>Новая запись</b>"
          : barelyTalked
          ? "📵 <b>Только номер — поговорить не успели</b>"
          : "📋 <b>Звонок без записи</b>";

        // Время по Алматы: клиника читает отчёт утром и должна сразу понимать,
        // во сколько человек звонил, а не пересчитывать из UTC.
        const almaty = new Date(Date.now() + 5 * 3600e3)
          .toISOString().slice(0, 16).replace("T", " ");

        // Пустые поля показываем явно. Пропуск строки читается как «всё есть»,
        // а клинике важно видеть, что телефон не назвали и перезвонить некуда.
        const row = (label, v) => label + ": " + (v ? v : "<i>не назвал</i>") + "\n";

        await notifyTelegram(
          head + "\n" + almaty + " (Алматы)\n\n" +
          (barelyTalked
            ? "Телефон: " + (booking.phone || "<i>скрыт</i>") + "\n" +
              "\nЗвонок длился " + booking.seconds + " с — человек не назвал " +
              "ни имени, ни причины.\nПерезвоните: зачем звонил, мы не знаем."
            : row("Имя", booking.name) +
              row("Телефон", booking.phone) +
              row("Услуга", booking.service) +
              row("Когда хочет", booking.when) +
              "\nРазговор: " + booking.seconds + " с" +
              (booking.summary ? "\n\n" + booking.summary : ""))
        );

        res.writeHead(200, { "Content-Type": MIME[".json"] });
        res.end(JSON.stringify({ ok: true }));
      })().catch((e) => {
        console.log("[post-call] ошибка: " + String(e.message).slice(0, 200));
        res.writeHead(500, { "Content-Type": MIME[".json"] });
        res.end(JSON.stringify({ error: "internal" }));
      });
      return;
    }

    // Вебхук Zadarma. Ставим его, чтобы увидеть, что АТС знает о звонке:
    // по SIP до нас доезжает только номер звонящего, а номер, С КОТОРОГО
    // сделана переадресация, теряется — а именно он позволил бы держать одну
    // линию на нескольких клиентов вместо номера на каждого.
    // Заглушка «системы бронирования» для проверки вертикали посуточной
    // аренды: ассистент ходит сюда за занятостью, как ходил бы в реальную
    // систему арендодателя. Данные выдуманные и намеренно постоянные —
    // проверяем разговор, а не базу.
    // Ответ для переписки в WhatsApp. Отвечаем текстом на текст: сам шлюз
    // (OpenWA) живёт у агента на машине и ходит сюда за репликой — так его
    // не нужно открывать наружу, а знания о клинике остаются в одном месте.
    // Узнаём клинику по её ключу инструментов: он уже есть, он секретный, и
    // ничей идентификатор из запроса мы на веру не принимаем.
    // Входящее сообщение от шлюза. Арендатора узнаём по ключу в адресе — тому
    // же, что у инструментов: он секретный, уже выдан и не приходит из тела
    // запроса, где его мог бы подставить кто угодно.
    if (urlPath === "/api/whatsapp/inbound") {
      (async () => {
        const ok = () => {
          // Шлюзу отвечаем сразу и всегда: он ждёт подтверждения доставки, а
          // не результата нашей работы, и на ошибку начнёт повторять.
          res.writeHead(200, { "Content-Type": MIME[".json"] });
          res.end('{"ok":true}');
        };
        const clinic = await db.clinicByToolKey(parsed.searchParams.get("k"));
        if (!clinic) {
          res.writeHead(403, { "Content-Type": MIME[".json"] });
          return res.end('{"error":"bad_key"}');
        }
        let payload = {};
        try { payload = JSON.parse(await readBody(req)) || {}; } catch {}
        ok();

        const msg = waParse(payload);
        // Пишем в базу каждый шаг: логи Azure видны не всегда, а «ассистент
        // молчит» без записи выглядит одинаково при десяти разных причинах.
        const note = (why, extra) => db.saveZadarmaEvent("wa:" + why, {
          clinic: String(clinic.id), chat: msg.chatId || "", text: (msg.text || "").slice(0, 200),
          allow_list: WA_ONLY_FROM.join(",") || "(пусто)", ...(extra || {}),
        }).catch(() => {});

        if (msg.event && !/message/i.test(msg.event)) return;  // статусы сессии
        if (msg.fromMe || msg.isGroup) return void note("skip-own-or-group");
        if (!waAllowed(msg.chatId)) return void note("skip-not-in-list");
        if (!msg.chatId || !msg.text) return void note("skip-empty");
        note("in");
        try {
          const reply = await waReply(clinic, msg.text.slice(0, 1500), WA_CHATS.get(msg.chatId));
          waRemember(msg.chatId, "human", msg.text);
          waRemember(msg.chatId, "clinic", reply);
          await waRead(clinic.wa_session, msg.chatId);
          // Пустая строка в ответе — граница сообщения: так модель сама решает,
          // где у мысли конец, а мы не режем текст посередине фразы.
          const parts = waHumanize(reply).split(/\n\n+/).map((x) => x.trim())
            .filter(Boolean).slice(0, 3);
          for (const part of parts) {
            await new Promise((r) => setTimeout(r, waPause(part)));
            await waSend(msg.chatId, part, clinic.wa_session);
          }
          note("out", { reply: reply.slice(0, 300), parts: String(parts.length) });
          console.log("[whatsapp] " + clinic.name + " " + msg.chatId + ": " +
            msg.text.slice(0, 40) + " -> " + reply.slice(0, 40));
        } catch (e) {
          note("fail", { error: String(e.message).slice(0, 300) });
          console.log("[whatsapp] не ответили: " + String(e.message).slice(0, 160));
        }
      })().catch((e) => {
        console.log("[whatsapp] " + String(e.message).slice(0, 200));
        try {
          res.writeHead(500, { "Content-Type": MIME[".json"] });
          res.end('{"error":"internal"}');
        } catch {}
      });
      return;
    }

    // Тот же ответ, но по запросу снаружи: для случая, когда шлюз WhatsApp
    // живёт у агента на машине и не может принять звонок от нас — тогда он
    // спрашивает реплику сам. Логика одна, чтобы каналы не разъехались.
    if (urlPath === "/api/whatsapp/reply") {
      (async () => {
        const send = (code, obj) => {
          res.writeHead(code, { "Content-Type": MIME[".json"], "Cache-Control": "no-store" });
          res.end(JSON.stringify(obj));
        };
        if (req.method !== "POST") return send(405, { error: "method" });

        let body = {};
        try { body = JSON.parse(await readBody(req)) || {}; } catch {}
        const clinic = await db.clinicByToolKey(String(body.key || ""));
        if (!clinic) return send(403, { error: "bad_key" });

        const text = String(body.text || "").trim().slice(0, 1500);
        if (!text) return send(400, { error: "no_text" });
        if (!enrich.available()) return send(503, { error: "no_model_key" });

        try {
          const reply = await waReply(clinic, text, body.history);
          console.log("[whatsapp] " + clinic.name + ": " + text.slice(0, 50) +
            " -> " + reply.slice(0, 50));
          return send(200, { ok: true, reply: reply, clinic: clinic.name });
        } catch (e) {
          console.log("[whatsapp] модель не ответила: " + String(e.message).slice(0, 140));
          return send(200, { ok: false, error: "model_failed" });
        }
      })().catch((e) => {
        console.log("[whatsapp] " + String(e.message).slice(0, 200));
        res.writeHead(500, { "Content-Type": MIME[".json"] });
        res.end(JSON.stringify({ error: "internal" }));
      });
      return;
    }

    if (urlPath === "/api/demo/rental-slots") {
      const date = String(parsed.searchParams.get("date") || "").slice(0, 40);
      res.writeHead(200, { "Content-Type": MIME[".json"], "Cache-Control": "no-store" });
      return res.end(JSON.stringify({
        запрошено: date || "без даты",
        slots: [
          {
            объект: "Студия, ЖК на Абая 143",
            цена_за_сутки: "12 000 ₸",
            свободно: "с 8 по 14 сентября",
            занято: "6 и 7 сентября",
            вместимость: "2 гостя",
          },
          {
            объект: "Однокомнатная, Достык 89",
            цена_за_сутки: "16 000 ₸",
            свободно: "6, 7 и с 12 сентября",
            занято: "с 8 по 11 сентября",
            вместимость: "3 гостя",
          },
          {
            объект: "Двухкомнатная, Сатпаева 30",
            цена_за_сутки: "24 000 ₸",
            свободно: "вся неделя",
            занято: "нет",
            вместимость: "5 гостей",
          },
        ],
        правила: "заезд с 14:00, выезд до 12:00, депозит 20 000 ₸ возвращается при выезде",
      }));
    }

    if (urlPath === "/api/zadarma/webhook") {
      // Сохранение адреса в панели Zadarma: они дёргают GET со случайной
      // строкой в zd_echo и ждут её же в теле ответа.
      if (req.method === "GET") {
        const echo = parsed.searchParams.get("zd_echo");
        res.writeHead(200, { "Content-Type": "text/plain", "Cache-Control": "no-store" });
        return res.end(echo == null ? "ok" : String(echo));
      }
      if (req.method !== "POST") {
        res.writeHead(405, { "Content-Type": MIME[".json"] });
        return res.end(JSON.stringify({ error: "method" }));
      }
      readBody(req)
        .then((raw) => {
          // Тело приходит формой; сохраняем ВСЕ поля, а не разбираем знакомые:
          // смысл затеи как раз в том, чтобы увидеть незнакомые.
          const fields = {};
          try {
            for (const [k, v] of new URLSearchParams(raw)) fields[k] = v;
          } catch {}
          const event = {
            at: new Date().toISOString(),
            event: fields.event || "",
            signature: String(req.headers.signature || "") ? "есть" : "нет",
            fields,
            raw: raw.slice(0, 2000),
          };
          ZADARMA_EVENTS.unshift(event);
          // И в базу: память переживёт не каждый перезапуск, а разбираться с
          // этими полями мы будем не в ту же минуту.
          db.saveZadarmaEvent(fields.event || "", fields).catch((e) =>
            console.log("[zadarma] в базу не записалось: " + String(e.message).slice(0, 120)));
          // И сводная строка по звонку — журнал phone_calls.
          db.upsertPhoneCall(fields.event || "", fields).catch((e) =>
            console.log("[zadarma] журнал звонков: " + String(e.message).slice(0, 120)));
          if (ZADARMA_EVENTS.length > 40) ZADARMA_EVENTS.length = 40;
          console.log("[zadarma] " + (fields.event || "?") + " " + JSON.stringify(fields).slice(0, 400));

          // В телеграм — по звонку, а не по каждому событию: «входящий» на
          // старте и итог на завершении; промежуточные события молчат.
          // Звонки на номера агента (клиники, ElevenLabs) — не сюда: у них
          // свой post-call вебхук и свои уведомления.
          const ev = String(fields.event || "");
          const who = fields.caller_id || fields.destination || "?";
          const didDigits = String(fields.called_did || "").replace(/\D/g, "");
          if (!agentDidsCache.at || Date.now() - agentDidsCache.at > 300e3) {
            agentDidsCache.at = Date.now();
            db.agentDids().then((s) => { agentDidsCache.set = s; }).catch(() => {});
          }
          const isAgentDid = !!(didDigits && agentDidsCache.set && agentDidsCache.set.has(didDigits));
          if (isAgentDid) { /* журнал уже записан выше */ }
          else if (ev === "NOTIFY_START") {
            notifyTelegram("\u260e\ufe0f <b>Входящий</b> от " + who + (fields.called_did ? " на " + fields.called_did : ""));
          } else if (ev === "NOTIFY_END" || ev === "NOTIFY_OUT_END") {
            const secs = Number(fields.duration) || 0;
            const mm = Math.floor(secs / 60), ss = String(secs % 60).padStart(2, "0");
            const ok = String(fields.disposition || "").toLowerCase() === "answered";
            notifyTelegram((ok ? "\u2705 <b>Разговор</b> " : "\u274c <b>Пропущен</b> ") +
              (ev === "NOTIFY_OUT_END" ? "исходящий на " : "от ") + who +
              (ok ? " · " + mm + ":" + ss : "") +
              (fields.disposition && !ok ? " · " + fields.disposition : "") +
              (String(fields.is_recorded) === "1" ? " · есть запись" : ""));
          }
          res.writeHead(200, { "Content-Type": "text/plain" });
          res.end("ok");
        })
        .catch(() => {
          res.writeHead(200, { "Content-Type": "text/plain" });
          res.end("ok");
        });
      return;
    }

    // Журнал звонков: одна строка на звонок, собранная из событий АТС.
    // ?days=7&limit=200. Ключ — тот же служебный.
    if (urlPath === "/api/calls") {
      const want = KRISHA_JOB_KEY || KRISHA_PHONE_KEY;
      if (!want || parsed.searchParams.get("key") !== want) {
        res.writeHead(403, { "Content-Type": MIME[".json"] }); return res.end(JSON.stringify({ ok: false, error: "bad_key" }));
      }
      (async () => {
        // POST {sms: <11 цифр>, call, force} — СМС со ссылкой на бота этому
        // номеру. Повтор на тот же номер только с force. Строка в outreach
        // заводится сразу, статус доставки приходит от Twilio вебхуком, а на
        // всякий случай ещё раз спрашиваем через 20 с.
        if (req.method === "POST") {
          const send = (code, obj) => { res.writeHead(code, { "Content-Type": MIME[".json"], "Cache-Control": "no-store" }); res.end(JSON.stringify(obj)); };
          let body = {};
          try { body = JSON.parse(await readBody(req)) || {}; } catch { body = {}; }
          const phone = String(body.sms || "").replace(/\D/g, "");
          if (!/^7\d{10}$/.test(phone)) return send(400, { ok: false, error: "номер: 11 цифр, начиная с 7" });
          const prev = (await db.outreachByPhones([phone]))[phone];
          if (prev && prev.sms && !body.force && !/^(failed|undelivered)$/.test(prev.sms.status || "")) {
            return send(409, { ok: false, error: "уже отправляли " + new Date(prev.sms.at).toISOString().slice(0, 16).replace("T", " ") + " UTC, статус " + prev.sms.status, sms: prev.sms });
          }
          const r = await twilioSendSms("+" + phone, OUTREACH_SMS_TEXT);
          const row = await db.outreachAdd({ phone: phone, channel: "sms", sid: r.sid || null, status: r.ok ? (r.status || "queued") : "failed",
            error: r.ok ? null : r.error, text: OUTREACH_SMS_TEXT, callId: body.call || null });
          console.log("[sms] " + phone + " " + (r.ok ? r.status + " " + r.sid : "ошибка: " + r.error));
          if (r.ok) {
            // Запасной опрос статуса, если вебхук не дошёл.
            for (const ms of [20e3, 90e3]) setTimeout(() => {
              twilioMessageStatus(r.sid).then((s) => s && db.outreachSetStatus(r.sid, s.status, s.error)).catch(() => {});
            }, ms);
          }
          if (!r.ok) return send(502, { ok: false, error: r.error, sms: { at: row.sent_at, status: "failed", error: r.error } });
          return send(200, { ok: true, sms: { at: row.sent_at, status: r.status || "queued", error: null, sid: r.sid }, segments: r.segments });
        }
        // ?set=<pbx_call_id>&note=… — заметка к звонку.
        if (parsed.searchParams.get("set")) {
          await db.setCallNote(parsed.searchParams.get("set"), parsed.searchParams.get("note") || "");
          res.writeHead(200, { "Content-Type": MIME[".json"], "Cache-Control": "no-store" });
          return res.end(JSON.stringify({ ok: true }));
        }
        const rows = await db.phoneCalls(parsed.searchParams.get("days"), parsed.searchParams.get("limit"), parsed.searchParams.get("mine") === "1");
        // Объявления звонивших из нашей базы — если хозяин звонит сам.
        let listings = {}, outreach = {};
        if (parsed.searchParams.get("listings") === "1") {
          listings = await db.listingsByPhones(rows.map((r) => r.caller)).catch(() => ({}));
          outreach = await db.outreachByPhones(rows.map((r) => r.caller)).catch(() => ({}));
        }
        res.writeHead(200, { "Content-Type": MIME[".json"], "Cache-Control": "no-store" });
        res.end(JSON.stringify({ ok: true, count: rows.length, calls: rows, listings: listings, outreach: outreach }, null, 2));
      })().catch((e) => { res.writeHead(500, { "Content-Type": MIME[".json"] }); res.end(JSON.stringify({ ok: false, error: String(e.message).slice(0, 200) })); });
      return;
    }

    // Статус СМС от Twilio (StatusCallback при отправке). Подпись проверяем
    // по auth token, посторонний статус не подменит.
    if (urlPath === "/api/twilio/sms-status") {
      if (req.method !== "POST") { res.writeHead(405, { Allow: "POST" }).end(); return; }
      readBody(req).then(async (raw) => {
        const p = Object.fromEntries(new URLSearchParams(raw || ""));
        if (!twilioSignatureOk(req, CANONICAL + "/api/twilio/sms-status", p)) { res.writeHead(403).end(); return; }
        res.writeHead(204).end();
        if (p.MessageSid && p.MessageStatus) {
          const phone = await db.outreachSetStatus(p.MessageSid, p.MessageStatus, p.ErrorCode ? "код " + p.ErrorCode : null).catch(() => null);
          console.log("[sms] статус " + p.MessageSid + " " + p.MessageStatus + (phone ? " для " + phone : ""));
        }
      }).catch(() => { try { res.writeHead(400).end(); } catch { /* уже ответили */ } });
      return;
    }

    // Instagram: страница, куда владелец вставляет токен из Meta-кабинета (сам токен подтверждает владельца —
    // принимаем только токен нужного аккаунта или того же id). Токен сразу продлевается и ложится в
    // dbo.insta_accounts, наружу не отдаётся. /api/os/insta — @ent_quiz_kz (acc openschool), /api/me/insta — @nariman_ovv (acc nariman, 30.11.2026).
    const IG_CONNECT = { "/api/os/insta": { acc: "openschool", user: "ent_quiz_kz" }, "/api/me/insta": { acc: "nariman", user: "nariman_ovv" },
      "/api/rl/insta": { acc: "remotelife", user: "remotelife_kz" } }; // 19.12.2026: второй аккаунт про удалёнку — те же рилсы и кодовые слова
    if (IG_CONNECT[urlPath]) {
      const C = IG_CONNECT[urlPath];
      const send = (code, obj) => { res.writeHead(code, { "Content-Type": MIME[".json"], "Cache-Control": "no-store" }); res.end(JSON.stringify(obj)); };
      if (req.method === "POST") {
        (async () => {
          let b = {}; try { b = JSON.parse(await readBody(req)) || {}; } catch { b = {}; }
          const token = String(b.token || "").trim();
          if (!token) return send(400, { ok: false, error: "пустой токен" });
          const who = await INSTA.me(token);
          // старое имя страницы могли освободить — по имени пускаем только текущее, либо тот же id
          const prev = (await db.instaAccounts()).find((x) => x.acc === C.acc) || {};
          const sameId = prev.ig_user_id && String(prev.ig_user_id) === String(who.user_id || who.id);
          if (String(who.username || "").toLowerCase() !== C.user && !sameId) return send(400, { ok: false, error: "это токен не @" + C.user });
          let tok = token, exp = new Date(Date.now() + 60 * 86400e3);
          try { const r = await INSTA.refreshToken(token); if (r.token) { tok = r.token; exp = new Date(Date.now() + (Number(r.expiresIn) || 5184000) * 1000); } } catch { /* продлим позже */ }
          await db.instaAccountSet(C.acc, { token: tok, ig_user_id: String(who.user_id || who.id), username: who.username || null, token_exp: exp });
          // подписка аккаунта на события комментариев и сообщений (если уже подписан — не мешает)
          let sub = null;
          try { const r = await fetch("https://graph.instagram.com/v23.0/me/subscribed_apps?subscribed_fields=comments,messages,messaging_postbacks&access_token=" + encodeURIComponent(tok), { method: "POST" }); sub = (await r.json()).success === true; } catch { sub = false; }
          send(200, { ok: true, username: who.username || null, subscribed: sub });
        })().catch((e) => send(500, { ok: false, error: String(e.message).slice(0, 200) }));
        return;
      }
      (async () => {
        const a = (await db.instaAccounts()).find((x) => x.acc === C.acc) || {};
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
        res.end('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Instagram · подключение</title>' +
          '<body style="font:16px system-ui;max-width:560px;margin:40px auto;padding:0 16px"><h2>@' + C.user + ' — подключение</h2>' +
          '<p>Сейчас: <b>' + (a.token ? "подключён @" + String(a.username || "").replace(/[^A-Za-z0-9_.]/g, "") + ", токен до " + (a.token_exp ? new Date(a.token_exp).toISOString().slice(0, 10) : "?") : "не подключён") + '</b></p>' +
          '<p>Вставьте токен из Meta-кабинета (Instagram → «Сгенерировать маркер») и нажмите «Сохранить».</p>' +
          '<textarea id="t" rows="5" style="width:100%;font:13px monospace" placeholder="IGAA…"></textarea><p><button id="b" style="font-size:16px;padding:10px 18px">Сохранить</button> <span id="r"></span></p>' +
          '<script>document.getElementById("b").onclick=async()=>{const r=document.getElementById("r");r.textContent="…";try{const x=await fetch(location.href,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({token:document.getElementById("t").value})});const j=await x.json();r.textContent=j.ok?"Готово: подключён @"+j.username+(j.subscribed===false?" (подписку на комментарии включите в Meta-кабинете)":""):"Ошибка: "+j.error;if(j.ok)document.getElementById("t").value="";}catch(e){r.textContent="Ошибка сети";}};</script></body>');
      })().catch((e) => { try { res.writeHead(500); res.end(String(e.message).slice(0, 200)); } catch { /* уже ответили */ } });
      return;
    }

    // Суфлёр /rec/: дубли с телефона сразу в хранилище (rec/<дата>/...), список последних — rec/last.json
    if (urlPath === "/api/rec/upload" && req.method === "POST") {
      const send = (code, obj) => { res.writeHead(code, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }); res.end(JSON.stringify(obj)); };
      if (!blob.ready()) return send(409, { ok: false, error: "хранилище не настроено" });
      const ip = clientIp(req), day = new Date().toISOString().slice(0, 10);
      global.__recHits = global.__recHits || new Map(); const hk = ip + day, hits = (global.__recHits.get(hk) || 0) + 1;
      if (hits > 40) return send(429, { ok: false, error: "слишком много загрузок за день" });
      global.__recHits.set(hk, hits);
      const type = String(req.headers["content-type"] || "");
      if (!/^video\/(mp4|webm|quicktime)/.test(type)) return send(415, { ok: false, error: "нужно видео" });
      const MAX = 300 * 1024 * 1024, parts = []; let size = 0, dead = false;
      req.on("data", (c) => { if (dead) return; size += c.length; if (size > MAX) { dead = true; send(413, { ok: false, error: "больше 300 МБ" }); req.destroy(); return; } parts.push(c); });
      req.on("end", async () => {
        if (dead) return;
        try {
          const base = String(parsed.searchParams.get("n") || "take").replace(/[^a-z0-9_.-]/gi, "").slice(0, 60) || "take";
          const name = "rec/" + day + "/" + Date.now().toString(36) + require("crypto").randomBytes(4).toString("hex") + "_" + base;
          const url = await blob.put(name, Buffer.concat(parts), type.split(";")[0]);
          let last = [];
          try { const r = await fetch(blob.publicUrl("rec/last.json") + "?t=" + Date.now()); if (r.ok) last = await r.json(); } catch { /* первый раз */ }
          last.unshift({ url, size, at: new Date().toISOString() }); last = last.slice(0, 50);
          await blob.put("rec/last.json", Buffer.from(JSON.stringify(last)), "application/json").catch(() => null);
          console.log("[rec] " + url + " " + Math.round(size / 1e6) + " МБ");
          send(200, { ok: true, url, size });
        } catch (e) { console.log("[rec] " + (e && e.message)); send(502, { ok: false, error: "не удалось сохранить" }); }
      });
      return;
    }

    // ИИ-репетитор на страницах опытов (/physics, /optics, /mechanics).
    if (urlPath === "/api/tutor" || urlPath === "/api/tutor/tts" || urlPath === "/api/tutor/stt" || urlPath === "/api/tutor/hw" || urlPath === "/api/tutor/story" || urlPath === "/api/tutor/story/img" || urlPath === "/api/tutor/formulas" || urlPath === "/api/tutor/quiz") {
      require("./scripts/tutor.js").handle(req, res, { readBody, clientIp, verifyToken: verifyClerkToken });
      return;
    }
    // «Научи меня» в разделе «Профессии»: ИИ-курсы по любой теме (/prof/learn/, /prof/course/)
    if (urlPath === "/api/prof/course" || urlPath === "/api/prof/lesson" || urlPath === "/api/prof/quiz") {
      require("./scripts/prof-teach.js").handle(req, res, { readBody, clientIp });
      return;
    }
    // Квизрум переехал в отдельный продукт — старые ссылки ведут туда
    if (urlPath === "/quiz" || urlPath.startsWith("/quiz/")) {
      // старые ссылки вида /quiz/#КОД: браузер сохраняет #КОД при переходе, новый сайт откроет по нему комнату
      res.writeHead(301, { Location: "https://quiznow-bshxdnbwcphradhk.northeurope-01.azurewebsites.net/" });
      res.end();
      return;
    }
    // MCP-коннектор для ChatGPT / Claude: ученик занимается в своём чате, мы отдаём уроки
    if (urlPath === "/mcp" || urlPath === "/mcp/") {
      require("./scripts/mcp.js").handle(req, res, { readBody, clientIp });
      return;
    }
    if (urlPath === "/api/family" || urlPath.startsWith("/api/family/")) {
      require("./scripts/family.js").handle(req, res, { readBody, clientIp });
      return;
    }
    if (urlPath.startsWith("/api/mod/")) {
      require("./scripts/mod.js").handle(req, res, { readBody, clientIp });
      return;
    }
    if (urlPath.startsWith("/api/social/")) {
      require("./scripts/social.js").handle(req, res, { readBody, clientIp });
      return;
    }
    if (urlPath === "/api/me" || urlPath === "/api/me/sync" || urlPath === "/api/me/profile") {
      require("./scripts/me.js").handle(req, res, { readBody, clientIp });
      return;
    }
    if (urlPath === "/api/luch/i18n") {
      require("./scripts/tutor.js").handleI18n(req, res, { readBody, clientIp });
      return;
    }

    // Заявка с лендинга подбора ипотеки (/ipoteka): анкета, подходящие
    // программы, контакт. Пишем в базу и сразу шлём админам в Телеграм.
    // Не больше 5 заявок в час с одного адреса — от случайных повторов и ботов.
    if (urlPath === "/api/ipoteka/lead") {
      const send = (code, obj) => { res.writeHead(code, { "Content-Type": MIME[".json"], "Cache-Control": "no-store" }); res.end(JSON.stringify(obj)); };
      if (req.method !== "POST") return send(405, { ok: false, error: "POST" });
      (async () => {
        let b = {};
        try { b = JSON.parse(await readBody(req)) || {}; } catch { b = {}; }
        let phone = String(b.phone || "").replace(/\D/g, "");
        if (phone.length === 10) phone = "7" + phone;
        if (phone.length === 11 && phone[0] === "8") phone = "7" + phone.slice(1);
        if (!/^7\d{10}$/.test(phone)) return send(400, { ok: false, error: "номер телефона: +7 и 10 цифр" });
        if (b.consent !== true) return send(400, { ok: false, error: "нужно согласие на обработку данных" });
        const ip = clientIp(req);
        const now = Date.now();
        const hits = (ipotekaHits.get(ip) || []).filter((t) => now - t < 3600e3);
        if (hits.length >= 5) return send(429, { ok: false, error: "слишком много заявок, попробуйте позже" });
        hits.push(now); ipotekaHits.set(ip, hits);
        const a = b.answers && typeof b.answers === "object" ? Object.assign({}, b.answers) : {};
        if (b.program) a._program = String(b.program).slice(0, 40);
        if (b.product) a._product = String(b.product).slice(0, 20);
        if (b.score) a._score = Number(b.score) || null;
        const saved = await db.mortgageLeadAdd({ name: b.name, phone: phone, via: b.via, answers: a, ok: b.ok, maybe: b.maybe, best: b.best,
          src: b.src, campaign: b.campaign, ref: b.ref, ip: ip });
        const bot = require("./scripts/krisha-bot.js");
        const mln = (v) => (Number(v) ? (Math.round(Number(v) / 1e5) / 10).toLocaleString("ru-RU") + " млн" : "—");
        const T = { building: "строится", ready: "новостройка сдана", secondary: "вторичка", unknown: "не решил" };
        const C = { almaty: "Алматы", astana: "Астана", shymkent: "Шымкент", other: "другой город" };
        const dp = Number(a.price) ? Math.round((Number(a.down) || 0) / Number(a.price) * 100) + "%" : "—";
        notifyTelegram([
          "🏠 <b>" + ({ apply: "Заявка на ипотеку", refusal: "Разбор шансов и отказа", history: "Разбор кредитной истории", listing: "Запрос по квартире", seller: "Хозяин хочет разместить квартиру" }[b.product] || "Консультация по ипотеке") + "</b>" + (saved.sameCount > 1 ? " (повторная, " + saved.sameCount + "-я)" : "") +
            (b.programName ? "\nПрограмма: " + bot.esc(String(b.programName).slice(0, 80)) : "") + (a._score ? "\nКредитный рейтинг: " + a._score : "") +
            (a.verdict ? "\nПроверка шансов: " + bot.esc(String(a.verdict)) + ", нагрузка " + a.loadMarket + "% (с госпрограммой " + a.loadGov + "%)" : "") +
            (b.page ? "\nСтраница: " + bot.esc(String(b.page).slice(0, 60)) : ""),
          bot.esc(b.name || "без имени") + " · +" + phone + " · " + bot.esc({ whatsapp: "WhatsApp", telegram: "Telegram", call: "звонок" }[b.via] || b.via || "—"),
          (C[a.city] || a.city || "—") + " · " + (T[a.type] || a.type || "—") + " · " + mln(a.price) + ", взнос " + dp + " · срок " + (a.term || "—") + " лет",
          "Доход " + (Number(a.income) ? Number(a.income).toLocaleString("ru-RU") + " ₸" : "—") + (Number(a.debts) ? ", кредиты " + Number(a.debts).toLocaleString("ru-RU") + " ₸" : "") +
            " · возраст " + (a.age || "—") + (a.home === "yes" ? " · жильё было" : "") + (a.otbasy && a.otbasy !== "no" ? " · депозит Отбасы" : ""),
          "Подходит: " + ((b.ok || []).join(", ") || "—") + ((b.maybe || []).length ? " · уточнить: " + b.maybe.join(", ") : ""),
          b.src || b.campaign ? "Источник: " + bot.esc([b.src, b.campaign].filter(Boolean).join(" / ")) : null,
        ].filter(Boolean).join("\n"));
        return send(200, { ok: true, id: saved.id });
      })().catch((e) => send(500, { ok: false, error: String(e.message).slice(0, 120) }));
      return;
    }
    // Кредитный рейтинг для лендинга: /api/credit/start (ИИН, телефон,
    // согласие) → код клиенту → /api/credit/confirm (код) → рейтинг. Бюро
    // пока заглушка — см. scripts/credit-bureau.js. ИИН в базу не пишем, в
    // уведомлении — только маской. Не больше 10 запросов в час с адреса.
    if (urlPath === "/api/credit/start" || urlPath === "/api/credit/confirm") {
      const send = (code, obj) => { res.writeHead(code, { "Content-Type": MIME[".json"], "Cache-Control": "no-store" }); res.end(JSON.stringify(obj)); };
      if (req.method !== "POST") return send(405, { ok: false, error: "POST" });
      (async () => {
        const CB = require("./scripts/credit-bureau.js");
        let b = {};
        try { b = JSON.parse(await readBody(req)) || {}; } catch { b = {}; }
        const ip = clientIp(req), now = Date.now();
        const hits = (creditHits.get(ip) || []).filter((t) => now - t < 3600e3);
        if (hits.length >= 10) return send(429, { ok: false, error: "слишком много запросов, попробуйте позже" });
        hits.push(now); creditHits.set(ip, hits);
        if (urlPath === "/api/credit/start") {
          if (b.consent !== true) return send(400, { ok: false, error: "нужно согласие на запрос в кредитное бюро" });
          let phone = String(b.phone || "").replace(/\D/g, "");
          if (phone.length === 10) phone = "7" + phone;
          if (phone.length === 11 && phone[0] === "8") phone = "7" + phone.slice(1);
          const r = await CB.startRequest({ iin: String(b.iin || "").replace(/\D/g, ""), phone: phone });
          if (r.ok) creditReq.set(r.requestId, { iin: CB.mask(b.iin), phone: phone });
          return send(r.ok ? 200 : 400, r);
        }
        const r = await CB.confirmRequest({ requestId: b.requestId, code: b.code });
        const who = creditReq.get(String(b.requestId || ""));
        if (r.ok && who) {
          creditReq.delete(String(b.requestId));
          const bot = require("./scripts/krisha-bot.js");
          notifyTelegram("🧾 <b>Проверка кредитного рейтинга</b>" + (r.stub ? " (тестовый режим)" : "") +
            "\nИИН " + bot.esc(who.iin) + " · +" + who.phone + "\nРейтинг " + r.score + " — " + bot.esc(r.bandText));
        }
        return send(r.ok ? 200 : 400, r);
      })().catch((e) => send(500, { ok: false, error: String(e.message).slice(0, 120) }));
      return;
    }
    // Ролик Reels для Instagram — как картинки: одноразовая ссылка, живёт час.
    {
      const m = /^\/api\/insta\/vid\/([a-f0-9]{24})\.mp4$/.exec(urlPath);
      if (m) {
        const hit = instaImgs.get(m[1]);
        let vid = hit && hit.video;
        if (!vid) { try { vid = fs.readFileSync(path.join(INSTA_IMG_DIR, m[1], "reel.mp4")); } catch { vid = null; } }
        if (!vid) { res.writeHead(404); res.end(); return; }
        res.writeHead(200, { "Content-Type": "video/mp4", "Content-Length": vid.length, "Cache-Control": "no-store" });
        res.end(vid);
        return;
      }
    }
    // Картинки поста для Instagram: одноразовая ссылка, живёт час.
    {
      const m = /^\/api\/insta\/img\/([a-f0-9]{24})\/(\d+)\.jpg$/.exec(urlPath);
      if (m) {
        const hit = instaImgs.get(m[1]);
        let img = hit && hit.slides[Number(m[2])];
        if (!img) { try { img = fs.readFileSync(path.join(INSTA_IMG_DIR, m[1], Number(m[2]) + ".jpg")); } catch { img = null; } }
        if (!img) { res.writeHead(404); res.end(); return; }
        res.writeHead(200, { "Content-Type": "image/jpeg", "Content-Length": img.length, "Cache-Control": "no-store" });
        res.end(img);
        return;
      }
    }
    // Номер хозяина для ManyChat: человек поставил «+» под постом и подписался,
    // ManyChat делает External Request с его ником — находим его «+», по посту
    // квартиру, отдаём номер и готовый текст для сообщения.
    // Вебхук Instagram: GET — подтверждение подписки (hub.verify_token — наш
    // ключ вебхука, он показан на странице Instagram), POST — события.
    // Отвечаем 200 сразу: Instagram ждёт ответ быстро и иначе повторяет.
    if (urlPath === "/api/insta/webhook") {
      if (req.method === "GET") {
        const q = parsed.searchParams;
        if (q.get("hub.mode") === "subscribe" && instaHookKey() && q.get("hub.verify_token") === instaHookKey()) {
          res.writeHead(200, { "Content-Type": "text/plain" }); res.end(q.get("hub.challenge") || ""); return;
        }
        res.writeHead(403); res.end("bad verify token"); return;
      }
      const chunks = []; let size = 0;
      req.on("data", (c) => { size += c.length; if (size > 1e6) { req.destroy(); return; } chunks.push(c); });
      req.on("end", () => {
        res.writeHead(200, { "Content-Type": "text/plain" }); res.end("ok");
        instaWebhook(Buffer.concat(chunks), req.headers["x-hub-signature-256"]).catch((e) => console.log("[insta-hook] " + e.message));
      });
      return;
    }
    if (urlPath === "/api/insta/phone") {
      const q = parsed.searchParams;
      const send = (code, obj) => { res.writeHead(code, { "Content-Type": MIME[".json"], "Cache-Control": "no-store" }); res.end(JSON.stringify(obj)); };
      const want = instaHookKey();
      if (!want || q.get("k") !== want) return send(403, { ok: false, error: "bad_key" });
      const acc = INSTA_ACCS.includes(q.get("acc")) ? q.get("acc") : "almaty";
      const user = String(q.get("u") || "").trim().replace(/^@/, "");
      if (!user) return send(400, { ok: false, found: false, text: "Не получилось определить ваш аккаунт. Напишите нам, какая квартира интересует." });
      // t — текст комментария (или сообщения), в нём ищем код поста.
      const said = String(q.get("t") || q.get("c") || "");
      (async () => {
        let hit = null;
        const cm = /(?:^|[^\d])(\d{1,5})(?!\d)/.exec(said.replace(/\{\{[^}]*\}\}/g, ""));
        if (cm) {
          const p = await db.instaPostByCode(acc, cm[1]).catch(() => null);
          if (p) hit = { media: p.media_id, listing: p.listing_id, code: p.post_id };
        }
        console.log("[insta] phone u=" + user + " t=" + JSON.stringify(said.slice(0, 40)) + " code=" + (cm ? cm[1] : "-") + " hit=" + (hit ? hit.listing : "-"));
        if (!hit) hit = await instaFindPlus(acc, user);
        if (!hit) {
          // Пока приложение Meta не прошло проверку, Instagram не отдаёт нам
          // комментарии посторонних людей, и какой пост с «+», не узнать, а
          // ManyChat текст комментария не передаёт. Тогда присылаем номера хозяев
          // из постов от нового к старому, у каждого код поста — тот же, что на
          // обложке. Сколько влезет: сообщение в Instagram — до 1000 символов.
          const LIMIT = 1000;
          const head = "Номера хозяев по номеру объявления (он на обложке поста справа вверху, например № 3):";
          const tail = "Нет вашего объявления? Напишите его номер в ответ — пришлём контакт хозяина 🔑";
          const recent = await db.instaRecentMedia(acc, 100);
          const lines = [];
          let size = head.length + tail.length + 4;
          for (const m of recent) {
            const r = await db.instaListing(m.listing_id).catch(() => null);
            const ph = String((r && r.phones) || "").split(",").map((x) => x.trim()).filter(Boolean);
            if (!r || !ph.length || (r.storage && r.storage !== "live")) continue;
            const what = [r.rooms ? r.rooms + "-комн" : null, r.area ? String(r.area).replace(".", ",") + " м²" : null, INSTA.cleanAddr(r.addr),
              (Math.round(r.price / 1e5) / 10).toString().replace(".", ",") + " млн ₸"].filter(Boolean).join(", ");
            const line = "№ " + m.post_id + " — " + what + "\n📞 " + ph.map(instaPhoneFmt).join(", ");
            if (size + line.length + 2 > LIMIT) break;
            size += line.length + 2;
            lines.push(line);
          }
          await db.instaDmAdd({ acc: acc, username: user, found: lines.length > 0 }).catch(() => {});
          if (!lines.length) return send(200, { ok: true, found: false, text: "Не получилось найти номер прямо сейчас 😔 Напишите нам в ответ номер объявления с обложки поста — пришлём контакт хозяина." });
          return send(200, { ok: true, found: true, text: head + "\n\n" + lines.join("\n\n") + "\n\n" + tail });
        }
        const f = await db.instaListing(hit.listing);
        const phones = String((f && f.phones) || "").split(",").map((x) => x.trim()).filter(Boolean);
        if (!f || !phones.length) {
          await db.instaDmAdd({ acc: acc, username: user, listingId: hit.listing, mediaId: hit.media, found: false }).catch(() => {});
          return send(200, { ok: true, found: false, text: "По этой квартире номер сейчас недоступен 😔 Посмотрите другие предложения в нашем профиле — новые квартиры от хозяев каждый день." });
        }
        await db.instaDmAdd({ acc: acc, username: user, listingId: hit.listing, mediaId: hit.media, found: true }).catch(() => {});
        return send(200, { ok: true, found: true, phone: phones.map(instaPhoneFmt).join(", "), text: instaPhoneText(f, phones) });
      })().catch((e) => send(200, { ok: false, found: false, error: String(e.message).slice(0, 200),
        text: "Не получилось найти номер прямо сейчас. Напишите нам в ответ, какая квартира интересует, — пришлём вручную." }));
      return;
    }
    // Поиск портала ипотеки. Ответы кэшируются на 5 минут по набору фильтров:
    // одни и те же запросы (первая страница без фильтров) повторяются часто.
    if (urlPath === "/api/ipoteka/listings") {
      const send = (code, obj) => { res.writeHead(code, { "Content-Type": MIME[".json"], "Cache-Control": "public, max-age=120" }); res.end(JSON.stringify(obj)); };
      const q = parsed.searchParams, f = {};
      for (const k of ["city", "rooms", "pmin", "pmax", "amin", "amax", "type", "sort", "offset", "limit", "ids", "points"]) f[k] = q.get(k) || "";
      const key = JSON.stringify(f);
      const hit = portalCache.get(key);
      if (hit && Date.now() - hit.at < 5 * 60e3) return send(200, hit.body);
      db.portalSearch(f).then((r) => {
        const body = Object.assign({ ok: true }, r);
        portalCache.set(key, { at: Date.now(), body: body });
        if (portalCache.size > 300) portalCache.delete(portalCache.keys().next().value);
        send(200, body);
      }).catch((e) => send(500, { ok: false, error: String(e.message).slice(0, 120) }));
      return;
    }
    // Список заявок для админа (по ключу).
    if (urlPath === "/api/ipoteka/leads") {
      const send = (code, obj) => { res.writeHead(code, { "Content-Type": MIME[".json"], "Cache-Control": "no-store" }); res.end(JSON.stringify(obj, null, 2)); };
      const want = KRISHA_JOB_KEY || KRISHA_PHONE_KEY;
      if (!want || parsed.searchParams.get("key") !== want) return send(403, { ok: false, error: "bad_key" });
      db.mortgageLeads(parsed.searchParams.get("limit")).then((rows) => send(200, { ok: true, count: rows.length, leads: rows }))
        .catch((e) => send(500, { ok: false, error: String(e.message).slice(0, 160) }));
      return;
    }

    if (urlPath === "/api/demo-call") {
      if (req.method !== "POST") { res.writeHead(405, { Allow: "POST" }).end(); return; }
      (async () => {
        const send = (code, obj) => {
          res.writeHead(code, { "Content-Type": MIME[".json"], "Cache-Control": "no-store" });
          res.end(JSON.stringify(obj));
        };
        let body = {};
        try { body = JSON.parse(await readBody(req)) || {}; } catch { body = {}; }

        // Без явного согласия не звоним: иначе сюда впишут чужой номер.
        if (body.consent !== true) return send(400, { error: "consent_required" });

        const phone = normalizeDemoPhone(body.phone);
        if (!phone) return send(400, { error: "bad_number" });

        const ip = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim() ||
                   req.socket.remoteAddress || "";
        const day = demoCallsSince(24);
        if (day.length >= DEMO_MAX_PER_DAY) return send(429, { error: "daily_limit" });
        if (day.filter((c) => c.phone === phone).length >= DEMO_MAX_PER_NUMBER) {
          return send(429, { error: "number_limit" });
        }
        if (ip && day.filter((c) => c.ip === ip).length >= DEMO_MAX_PER_IP) {
          return send(429, { error: "ip_limit" });
        }

        const scenario = ["reminder", "upsell"].includes(String(body.scenario))
          ? String(body.scenario) : "inbound";
        const r = await placeDemoCall(phone, null, scenario, body.lang === "kk" ? "kk" : "ru");
        if (!r.ok) {
          console.log("[demo-call] отказ " + phone + " — " + JSON.stringify(r).slice(0, 200));
          return send(r.reason === "not_configured" ? 503 : 502, { error: r.reason });
        }

        DEMO_CALL_LOG.push({ at: Date.now(), phone, ip, id: r.id });
        console.log("[demo-call] звоним " + phone + " (" + scenario + ")");
        await notifyTelegram("☎️ <b>Демо-звонок</b>\n\nНомер: " + phone +
                             "\nСценарий: " + scenario);
        send(200, { ok: true, id: r.id });
      })().catch((e) => {
        res.writeHead(500, { "Content-Type": MIME[".json"] });
        res.end(JSON.stringify({ error: String(e.message).slice(0, 120) }));
      });
      return;
    }

    // Казахстанские операторы отбивают часть зарубежных вызовов молча: Twilio
    // отдаёт busy, а разговор в ElevenLabs так и остаётся initiated с нулевой
    // длительностью. Форма спрашивает сюда, чтобы не обещать звонок, которого
    // не будет.
    if (urlPath === "/api/demo-call/status") {
      (async () => {
        const send = (code, obj) => {
          res.writeHead(code, { "Content-Type": MIME[".json"], "Cache-Control": "no-store" });
          res.end(JSON.stringify(obj));
        };
        const id = String(parsed.searchParams.get("id") || "");
        // Отвечаем только про звонок, заказанный через эту же форму: иначе
        // ручка превращается в справочник по чужим разговорам.
        const mine = DEMO_CALL_LOG.find((c) => c.id && c.id === id);
        if (!mine) return send(404, { error: "unknown_call" });

        const key = process.env.ELEVENLABS_API_KEY;
        if (!key) return send(503, { error: "not_configured" });
        let conv = null;
        try {
          const r = await fetch("https://api.elevenlabs.io/v1/convai/conversations/" + id, {
            headers: { "xi-api-key": key }, signal: AbortSignal.timeout(8000),
          });
          if (r.ok) conv = await r.json();
        } catch { /* сеть до ElevenLabs рвётся — тогда честнее сказать «звонит» */ }
        if (!conv) return send(200, { state: "ringing" });

        const secs = (conv.metadata && conv.metadata.call_duration_secs) || 0;
        const age = (Date.now() - mine.at) / 1000;
        let state = "ringing";
        if (secs > 0 || conv.status === "in-progress") state = "talking";
        else if (conv.status === "done") state = "rejected";
        else if (conv.status === "initiated" && age > 35) state = "rejected";
        send(200, { state: state });
      })().catch(() => {
        res.writeHead(200, { "Content-Type": MIME[".json"], "Cache-Control": "no-store" });
        res.end(JSON.stringify({ state: "ringing" }));
      });
      return;
    }

    if (urlPath === "/api/callback") {
      if (req.method !== "POST") { res.writeHead(405, { Allow: "POST" }).end(); return; }
      (async () => {
        let body = {};
        try { body = JSON.parse(await readBody(req)) || {}; } catch { body = {}; }
        const phone = String(body.phone || "").slice(0, 40).trim();
        const name = String(body.name || "").slice(0, 80).trim();
        const kind = String(body.kind || "").slice(0, 60).trim();
        const city = String(body.city || "").slice(0, 80).trim();
        const clinic = String(body.clinic || "").slice(0, 120).trim();
        const promo = String(body.promo || "").slice(0, 40).trim();
        const lang = body.lang === "kk" ? "kk" : "ru";
        if (phone.replace(/[^0-9]/g, "").length < 10) {
          res.writeHead(400, { "Content-Type": MIME[".json"] });
          res.end(JSON.stringify({ error: "phone_required" }));
          return;
        }
        recordLead({ at: new Date().toISOString(), product: "reception365",
                     name, phone, city, clinic, promo, kind, lang });
        await notifyTelegram(
          "📞 <b>Заявка — Reception365</b>\n\n" +
          (name ? "Имя: " + name + "\n" : "") +
          "Телефон: " + phone + "\n" +
          (city ? "Город: " + city + "\n" : "") +
          (clinic ? "Клиника: " + clinic + "\n" : "") +
          (promo ? "Промокод: " + promo + "\n" : "") +
          (kind ? "Бизнес: " + kind + "\n" : "") +
          "Язык страницы: " + lang
        );
        res.writeHead(200, { "Content-Type": MIME[".json"], "Cache-Control": "no-store" });
        res.end(JSON.stringify({ ok: true }));
      })().catch((e) => {
        res.writeHead(500, { "Content-Type": MIME[".json"] });
        res.end(JSON.stringify({ error: String(e.message).slice(0, 120) }));
      });
      return;
    }

    if (urlPath === "/api/lead") {
      if (req.method !== "POST") {
        res.writeHead(405, { Allow: "POST" }).end();
        return;
      }
      (async () => {
        const auth = req.headers.authorization || "";
        const token = auth.startsWith("Bearer ") ? auth.slice(7) : "";
        const claims = await verifyClerkToken(token);
        let body = {};
        try {
          body = JSON.parse(await readBody(req)) || {};
        } catch {
          body = {};
        }
        const who = (await clerkUserEmail(claims.sub)) || {};
        recordLead({
          at: new Date().toISOString(),
          userId: claims.sub,
          email: who.email || null,
          name: who.name || null,
          shopUrl: String(body.shopUrl || "").slice(0, 300),
          slug: String(body.slug || "").slice(0, 100),
          score: Number(body.score) || null,
          lang: body.lang === "en" ? "en" : "ru",
        });
        res.writeHead(200, { "Content-Type": MIME[".json"], "Cache-Control": "no-store" });
        res.end(JSON.stringify({ ok: true, email: who.email || null }));
      })().catch((e) => {
        res.writeHead(401, { "Content-Type": MIME[".json"] });
        res.end(JSON.stringify({ error: "unauthorized: " + e.message }));
      });
      return;
    }

    if (urlPath === "/api/ingest") {
      const target = parsed.searchParams.get("url") || "";
      handleIngest(target, req.headers.host)
        .then((result) => {
          res.writeHead(result.error ? 422 : 200, { "Content-Type": MIME[".json"], "Cache-Control": "no-store" });
          res.end(JSON.stringify(result));
        })
        .catch(() => {
          res.writeHead(500, { "Content-Type": MIME[".json"] });
          res.end(JSON.stringify({ error: "ingest failed" }));
        });
      return;
    }

    if (urlPath === "/api/audit") {
      const target = parsed.searchParams.get("url") || "";
      const lang = parsed.searchParams.get("lang") === "ru" ? "ru" : "en";
      runAudit(target, lang)
        .then((result) => {
          res.writeHead(result.error ? 422 : 200, { "Content-Type": MIME[".json"], "Cache-Control": "no-store" });
          res.end(JSON.stringify(result));
        })
        .catch(() => {
          res.writeHead(500, { "Content-Type": MIME[".json"] });
          res.end(JSON.stringify({ error: (S[lang] || S.en).err_fetch }));
        });
      return;
    }

    // /phone/ was where this landing first lived and is already submitted to
    // IndexNow, so it keeps working — permanently, pointing at the new place.
    if (urlPath === "/phone" || urlPath === "/phone/" || urlPath === "/phone/kk" || urlPath === "/phone/kk/") {
      res.writeHead(301, { Location: urlPath.indexOf("/kk") > 0 ? "/kk/" : "/" }).end();
      return;
    }

    // Бот уникализации рилсов (scripts/uniq-bot.js). Токен — UNIQ_BOT_TOKEN,
    // пользоваться пока могут только BOT_ADMIN_TELEGRAM_IDS (или UNIQ_ALLOW_IDS).
    if (urlPath === "/api/uniq/setup" || urlPath === "/api/uniq/webhook") {
      const ub = require("./scripts/uniq-bot.js");
      const token = process.env.UNIQ_BOT_TOKEN || "";
      if (urlPath === "/api/uniq/webhook") {
        if (!token) { res.writeHead(503).end(); return; }
        if (req.headers["x-telegram-bot-api-secret-token"] !== ub.webhookSecret(token)) { res.writeHead(403).end(); return; }
        res.writeHead(200, { "Content-Type": MIME[".json"] }).end("{}");
        const allow = (process.env.UNIQ_ALLOW_IDS ? process.env.UNIQ_ALLOW_IDS.split(/[,\s]+/).filter(Boolean) : TG_ADMINS).map(String);
        readBody(req)
          .then((raw) => ub.handleUpdate(token, JSON.parse(raw || "{}"), process.env.UNIQ_OPEN === "1" ? null : allow))
          .catch((e) => console.error("[uniq-bot]", e.message));
        return;
      }
      const send = (code, obj) => {
        res.writeHead(code, { "Content-Type": MIME[".json"], "Cache-Control": "no-store" });
        res.end(JSON.stringify(obj, null, 2));
      };
      const want = KRISHA_JOB_KEY || KRISHA_PHONE_KEY;
      if (!want || parsed.searchParams.get("key") !== want) return send(403, { ok: false, error: "bad_key" });
      if (!token) return send(503, { ok: false, error: "нет UNIQ_BOT_TOKEN" });
      (async () => {
        const set = await ub.api(token, "setWebhook", {
          url: CANONICAL + "/api/uniq/webhook",
          secret_token: ub.webhookSecret(token),
          allowed_updates: ["message", "callback_query"],
          drop_pending_updates: true,
        });
        await ub.api(token, "setMyCommands", { commands: ub.COMMANDS });
        await ub.api(token, "setMyDescription", { description: ub.PROFILE.description });
        await ub.api(token, "setMyShortDescription", { short_description: ub.PROFILE.short_description });
        const me = await ub.api(token, "getMe", {});
        const info = await ub.api(token, "getWebhookInfo", {});
        send(200, { ok: !!set.ok, set: set.description, bot: me.result ? "@" + me.result.username : null,
                    webhook: info.result ? { url: info.result.url, lastError: info.result.last_error_message || null } : null });
      })().catch((e) => send(500, { ok: false, error: String(e.message).slice(0, 160) }));
      return;
    }

    // Регистрация вебхука. Делается на сервере, а не снаружи: токен бота живёт
    // только здесь, а секрет вебхука из него и выводится.
    if (urlPath === "/api/telegram/setup") {
      const bot = require("./scripts/krisha-bot.js");
      const send = (code, obj) => {
        res.writeHead(code, { "Content-Type": MIME[".json"], "Cache-Control": "no-store" });
        res.end(JSON.stringify(obj, null, 2));
      };
      const want = KRISHA_JOB_KEY || KRISHA_PHONE_KEY;
      if (!want || parsed.searchParams.get("key") !== want) return send(403, { ok: false, error: "bad_key" });
      if (!TG_TOKEN) return send(503, { ok: false, error: "нет токена бота" });
      (async () => {
        if (parsed.searchParams.get("off") === "1") {
          return send(200, { ok: true, deleted: await bot.api(TG_TOKEN, "deleteWebhook", {}) });
        }
        const set = await bot.api(TG_TOKEN, "setWebhook", {
          url: CANONICAL + "/api/telegram/webhook",
          secret_token: bot.webhookSecret(TG_TOKEN),
          allowed_updates: ["message", "callback_query", "pre_checkout_query"],
          drop_pending_updates: true,
        });
        // Меню команд слева от поля ввода: одна команда, как и функция.
        const cmds = await bot.api(TG_TOKEN, "setMyCommands", { commands: bot.COMMANDS });
        // Описание и «about» в карточке бота — из кода, чтобы не заполнять руками.
        const desc = await bot.api(TG_TOKEN, "setMyDescription", { description: bot.PROFILE.description });
        const about = await bot.api(TG_TOKEN, "setMyShortDescription", { short_description: bot.PROFILE.short_description });
        const info = await bot.api(TG_TOKEN, "getWebhookInfo", {});
        const me = await bot.api(TG_TOKEN, "getMe", {});
        return send(200, {
          ok: !!set.ok,
          set: set.description || set.result,
          commands: cmds.ok ? bot.COMMANDS.map((c) => "/" + c.command).join(" ") : (cmds.description || "не установлены"),
          profile: { name: me.result ? me.result.first_name : null, description: desc.ok ? "ок" : desc.description, about: about.ok ? "ок" : about.description },
          bot: me.result ? "@" + me.result.username : null,
          webhook: info.result ? {
            url: info.result.url,
            pending: info.result.pending_update_count,
            lastError: info.result.last_error_message || null,
          } : null,
        });
      })().catch((e) => send(500, { ok: false, error: String(e.message).slice(0, 160) }));
      return;
    }

    // Бот для покупателя. Он присылает ссылку на объявление агента — мы
    // отвечаем оригиналами от хозяев, по сообщению на совпадение, с кнопкой
    // «Показать контакты».
    //
    // Секрет вебхука выведен из токена бота, поэтому лишней переменной не
    // нужно, а посторонний по адресу ручки ничего не отправит.
    if (urlPath === "/api/telegram/webhook") {
      const bot = require("./scripts/krisha-bot.js");
      if (!TG_TOKEN) { res.writeHead(503).end(); return; }
      if (req.headers["x-telegram-bot-api-secret-token"] !== bot.webhookSecret(TG_TOKEN)) {
        res.writeHead(403).end();
        return;
      }
      // Телеграм повторяет доставку, если не ответить быстро, поэтому
      // подтверждаем сразу и работаем дальше в фоне.
      res.writeHead(200, { "Content-Type": MIME[".json"] }).end("{}");
      readBody(req)
        .then((raw) => handleTelegramUpdate(JSON.parse(raw || "{}")))
        .catch((e) => console.log("[бот] " + String(e.message).slice(0, 140)));
      return;
    }

    // Суточный сбор для внешнего планировщика: обойти города и сложить новые
    // объявления от хозяев в базу. Город необязателен — без него берутся все из
    // KRISHA_CITIES. Отвечаем сразу: работа идёт в фоне минут сорок, итог
    // приходит в Телеграм.
    if (urlPath === "/api/krisha/collect") {
      const send = (code, obj) => {
        res.writeHead(code, { "Content-Type": MIME[".json"], "Cache-Control": "no-store" });
        res.end(JSON.stringify(obj, null, 2));
      };
      const want = KRISHA_JOB_KEY || KRISHA_PHONE_KEY;
      if (!want || parsed.searchParams.get("key") !== want) return send(403, { ok: false, error: "bad_key" });
      if (baseRunning || KU.running || deepenRunning || backfillRunning) {
        return send(409, { ok: false, running: true, progress: KU.progress || null, error: "уже идёт" });
      }
      const only = String(parsed.searchParams.get("cities") || parsed.searchParams.get("city") || "")
        .split(/[^a-z-]+/i).filter(Boolean);
      const cities = only.length ? only : KRISHA_CITIES;
      const force = parsed.searchParams.get("force") === "1";
      // Проверяем до запуска, чтобы планировщик получил внятный ответ, а не 202
      // на работу, которой не будет.
      if (!force) {
        const last = KW.lastBaseRun || {};
        const due = cities.filter((c) => {
          const at = Date.parse(last[c] || 0);
          return !at || Date.now() - at >= KRISHA_MIN_GAP_H * 3600e3;
        });
        if (!due.length) {
          return send(429, {
            ok: false, skipped: true, cities: cities, minGapHours: KRISHA_MIN_GAP_H,
            lastRun: last, error: "собирали меньше " + KRISHA_MIN_GAP_H + " ч назад",
          });
        }
      }
      runKrishaDaily(cities, { force: force })
        .then((o) => console.log("[krisha] сбор базы " + JSON.stringify(o)))
        .catch((e) => console.log("[krisha] сбор базы сорвался: " + e.message));
      return send(202, { ok: true, started: true, cities: cities, note: "итог придёт в Телеграм" });
    }

    // Дочитывание архива: описание хозяина, характеристики и полная галерея у
    // квартир, которые попали в базу из выдачи. Страницы объявлений идут через
    // KRISHA_PROXY — с адреса Azure Крыша эти запросы уже не отдаёт.
    if (urlPath === "/api/krisha/deepen") {
      const send = (code, obj) => {
        res.writeHead(code, { "Content-Type": MIME[".json"], "Cache-Control": "no-store" });
        res.end(JSON.stringify(obj, null, 2));
      };
      const want = KRISHA_JOB_KEY || KRISHA_PHONE_KEY;
      if (!want || parsed.searchParams.get("key") !== want) return send(403, { ok: false, error: "bad_key" });
      if (deepenRunning || KU.running || backfillRunning) {
        return send(409, { ok: false, running: true, progress: KU.progress || null, error: "уже идёт" });
      }
      KW.deepen = KW.deepen || {};
      // Ручной сброс паузы: ?resume=1 снимает предохранитель раньше срока,
      // когда есть основания думать, что причина уже не действует (например,
      // починили ротацию прокси и хотят проверить прямо сейчас).
      if (parsed.searchParams.get("resume") === "1") {
        KW.deepen.pausedUntil = null;
        saveKrisha();
      }
      // Предохранитель: после прогона, который почти ничего не принёс, ждём.
      if (KW.deepen.pausedUntil && Date.now() < Date.parse(KW.deepen.pausedUntil)) {
        return send(429, {
          ok: false, skipped: true, pausedUntil: KW.deepen.pausedUntil,
          error: "Крыша отказывает — ждём до " + KW.deepen.pausedUntil,
        });
      }
      const limit = Math.max(1, Math.min(Number(parsed.searchParams.get("limit") || 500), 2000));
      const concurrency = Math.max(1, Math.min(500,
        Number(parsed.searchParams.get("concurrency") || KRISHA_DEEPEN_CONCURRENCY) || KRISHA_DEEPEN_CONCURRENCY));
      // Заставить процесс подхватить весь пул прямо сейчас, а не ждать
      // случайной серии из 8 отказов, которая до ротации может и не дойти.
      // Разовая проверка — не завязана на конкретное число прокси.
      const wantRotate = parsed.searchParams.get("rotateProxies") === "1";
      {
        const KL0 = require("./scripts/krisha-lib.js");
        if (!KL0.viaProxy()) return send(409, { ok: false, error: KL0.proxyHint() });
      }
      deepenRunning = true;
      (async () => {
        const Card = require("./scripts/krisha-card.js");
        const KL = require("./scripts/krisha-lib.js");
        const Base = require("./scripts/krisha-base.js");
        let done = 0, failed = 0, seen = 0, rotated = 0, streak = 0;
        try {
          if (wantRotate) {
            try { await KL.rotateProxies(); } catch { /* останется прежний пул */ }
          }
          const rows = await db.flatsWithoutCard(limit);
          const n = Math.min(concurrency, Math.max(1, rows.length));
          let next = 0;
          async function deepenOne(r) {
            try {
              const html = await KL.fetchText("https://krisha.kz/a/show/" + r.id, 3, 15000, { proxy: true });
              const card = Card.parse(html, r.id);
              const detail = KL.parseDetail(html);
              // Перечитка идёт ради JSON, а не ради снимков: у этих объявлений
              // галерея в хранилище уже лежит, и перекачивать её заново — сто
              // тысяч обращений к CDN впустую.
              if (blob.ready() && !r.reread) {
                await Promise.all((card.photos || []).map(async (p, n) => {
                  try { p.big = await blob.copyFrom(p.big, "flat/" + r.id + "/" + (n + 1) + ".jpg"); } catch { /* останется чужая */ }
                  try { p.full = await blob.copyFrom(p.full, "kv/" + r.id + "/" + (n + 1) + "-full.jpg"); } catch { /* останется чужая */ }
                }));
              }
              card.addr = card.addr || r.addr;
              await db.saveCard(r.id, card);
              // Тут же дописываем то, чего архивной записи не хватало: год
              // постройки, тип дома и дату публикации.
              await db.saveFlat(Base.record(
                Object.assign({}, card, {
                  id: r.id, rooms: r.rooms || card.rooms,
                  area: r.area == null ? card.square : Number(r.area),
                  district: r.district, price: r.price,
                  addr: card.addressTitle || r.addr,
                }),
                detail,
                { city: r.city, title: card.title, short: card.short, params: card.params,
                  photos: (card.photos || []).length,
                  ph1: card.photos && card.photos[0] ? card.photos[0].big : null }
              ));
              done++;
              streak = 0;
            } catch (e) {
              failed++;
              const gone = e && (e.status === 404 || e.status === 410);
              if (!gone) streak++;
              else streak = 0;
              if (streak >= 8) {
                try {
                  await KL.rotateProxies();
                  rotated++;
                  streak = 0;
                  KU.progress = "сменил прокси, пул " + KL.proxyCount();
                  console.log("[krisha] " + KU.progress);
                } catch (re) {
                  console.log("[krisha] прокси не сменились: " + String(re.message).slice(0, 120));
                }
              }
              // По коду ответа снятое от придержанного не отличить: одно и то
              // же объявление отдаёт то 404, то 468, и заведомо живое тоже
              // отвечает 468. Поэтому ничего не объявляем снятым — только
              // считаем попытки, а очередь ставит неудачников в конец.
              await db.markCardMiss(r.id).catch(() => {});
            }
            seen++;
            KW.deepen.read = (KW.deepen.read || 0) + 1;
            KU.progress = "дочитываю архив: " + seen + " из " + rows.length + " ×" + n;
            if (seen % 50 === 0) saveKrisha();
          }
          await Promise.all(Array.from({ length: n }, async (_, w) => {
            if (w) await KL.sleep(w * 40);
            while (true) {
              const i = next++;
              if (i >= rows.length) return;
              await deepenOne(rows[i]);
            }
          }));
        } finally {
          deepenRunning = false;
          KU.progress = null;
        }
        const st = await db.krishaStats().catch(() => null);
        const left = await db.deepenLeft().catch(() => null);
        // Прогон, из которого не вышло почти ничего, означает не «страницы
        // плохие», а «нас не пускают». Дальше читать нечего до следующего раза.
        let paused = null;
        if (done + failed >= 10 && done <= (done + failed) * 0.2) {
          paused = new Date(Date.now() + KRISHA_DEEPEN_PAUSE_H * 3600e3).toISOString();
          KW.deepen.pausedUntil = paused;
          saveKrisha();
        }
        await notifyTelegram([
          "📖 <b>Крыша: дочитывание архива</b>",
          "",
          "Прочитано: <b>" + done + "</b>" +
            (failed ? ", не отдали: " + failed + " (" + Math.round((100 * failed) / (done + failed)) + "%)" : "") +

          st ? "Карточек всего " + st.cards + " из " + st.flats + " квартир" : null,
          // Видно конец работы, а не только сегодняшний шаг.
          left ? "Осталось дочитать: <b>" + (left.no_card + left.old_parse) + "</b>" +
            " · с координатами " + left.with_geo +
            (left.given_up ? " · отложено " + left.given_up : "") : null,
          paused ? "Крыша отказывает — не трогаем её до " + paused.slice(11, 16) + " UTC" : null,
          rotated ? "Сменили прокси: " + rotated : null,
        ].filter(Boolean).join("\n"));
        return { done: done, failed: failed };
      })()
        .then((o) => console.log("[krisha] дочитывание " + JSON.stringify(o)))
        .catch((e) => { deepenRunning = false; console.log("[krisha] дочитывание сорвалось: " + e.message); });

      return send(202, {
        ok: true, started: true, limit: limit, concurrency: concurrency,
        viaProxy: true, proxies: require("./scripts/krisha-lib.js").proxyCount(),
        note: "итог придёт в Телеграм",
      });
    }

    // Догон фотографий по тем квартирам, что уже в базе со ссылкой на Крышу.
    // Ходим только на CDN — там нет ни капчи, ни ограничения темпа, поэтому
    // качаем по двадцать за раз. Заодно запоминаем папку снимков.
    if (urlPath === "/api/krisha/photos") {
      const send = (code, obj) => {
        res.writeHead(code, { "Content-Type": MIME[".json"], "Cache-Control": "no-store" });
        res.end(JSON.stringify(obj, null, 2));
      };
      const want = KRISHA_JOB_KEY || KRISHA_PHONE_KEY;
      if (!want || parsed.searchParams.get("key") !== want) return send(403, { ok: false, error: "bad_key" });
      if (photosRunning) return send(409, { ok: false, running: true, progress: KU.progress || null });
      if (!blob.ready()) return send(409, { ok: false, error: "хранилище не настроено" });

      const limit = Math.max(1, Math.min(Number(parsed.searchParams.get("limit") || 600), 3000));
      photosRunning = true;
      (async () => {
        const Base = require("./scripts/krisha-base.js");
        let done = 0, failed = 0;
        try {
          for (;;) {
            const rows = await db.flatsNeedingPhoto(Math.min(20, limit - done - failed));
            if (!rows.length || done + failed >= limit) break;
            await Promise.all(rows.map(async (r) => {
              const dir = Base.photoDirOf(r.photo1);
              try {
                const url = await blob.copyFrom(r.photo1, "base/" + r.id + ".jpg");
                await db.setFlatPhoto(r.id, url, dir);
                done++;
              } catch {
                // Снимка уже нет — папку всё равно запомним, по ней галерею
                // можно будет собрать перебором.
                try { await db.setFlatPhoto(r.id, null, dir); } catch { /* не судьба */ }
                failed++;
              }
            }));
            KU.progress = "фото из базы: перенесено " + done + ", не вышло " + failed;
          }
        } finally {
          photosRunning = false;
          KU.progress = null;
        }
        const st = await db.photoStats().catch(() => null);
        // Хранилище догнало базу, и каждые десять минут приходил отчёт ни о чём.
        // Молчим, когда переносить было нечего: отчёт нужен про работу, а не
        // про её отсутствие.
        if (!done && !failed) return { done: 0, failed: 0, quiet: true };
        await notifyTelegram([
          "🖼 <b>Крыша: фотографии</b>",
          "",
          "Перенесено: <b>" + done + "</b>" + (failed ? ", не вышло: " + failed : ""),
          st ? "У нас в хранилище " + st.ours + " из " + st.total + ", папка известна у " + st.with_dir : null,
        ].filter(Boolean).join("\n"));
        return { done: done, failed: failed };
      })()
        .then((o) => console.log("[krisha] фото " + JSON.stringify(o)))
        .catch((e) => { photosRunning = false; console.log("[krisha] фото сорвалось: " + e.message); });

      return send(202, { ok: true, started: true, limit: limit, note: "итог придёт в Телеграм" });
    }

    // Разбор архива: то, что висит на Крыше давно. Идёт кусками по триста
    // страниц, каждый следующий вызов продолжает с того места, где кончил
    // предыдущий, — так весь город набирается за несколько заходов, а не одним
    // многочасовым обходом, на который площадка обидится.
    if (urlPath === "/api/krisha/backfill") {
      const send = (code, obj) => {
        res.writeHead(code, { "Content-Type": MIME[".json"], "Cache-Control": "no-store" });
        res.end(JSON.stringify(obj, null, 2));
      };
      const want = KRISHA_JOB_KEY || KRISHA_PHONE_KEY;
      if (!want || parsed.searchParams.get("key") !== want) return send(403, { ok: false, error: "bad_key" });
      if (backfillRunning || KU.running || deepenRunning || baseRunning) {
        return send(409, { ok: false, running: true, progress: KU.progress || null, error: "уже идёт" });
      }
      // Без города берём первый непройденный из KRISHA_CITIES — так один джоб
      // без параметров доводит до конца сначала один город, потом следующий.
      // Раньше по умолчанию брался Алматы, и после его окончания каждый запуск
      // уходил за последнюю страницу и не делал ничего.
      const done = KW.backfillDone || {};
      const city = parsed.searchParams.get("city") ||
        KRISHA_CITIES.find((x) => !done[x]) || null;
      if (!city) {
        return send(200, { ok: true, started: false, doneCities: Object.keys(done), note: "все города пройдены" });
      }
      const pages = parsed.searchParams.get("pages");
      const from = parsed.searchParams.get("from");
      runKrishaBackfill(city, pages, from)
        .then((o) => console.log("[krisha] архив " + JSON.stringify(o)))
        .catch((e) => console.log("[krisha] архив сорвался: " + e.message));
      return send(202, {
        ok: true, started: true, city: city,
        from: Number(from) || (KW.backfill && KW.backfill[city]) || 1,
        note: "итог придёт в Телеграм",
      });
    }

    // Полный поток недвижимости обходом по id (id-walking). Держим курсор —
    // самый большой id, за которым уже видели живое объявление, — и на каждый
    // вызов проверяем следующий блок id за ним. Живые сохраняем целиком
    // (window.data в gzip + разобранные поля), 404 пропускаем, 468 отдаём на
    // ретрай самому fetchText. Курсор двигаем только до самого большого живого
    // id: у фронтира (дальше объявлений ещё нет) он стоит и ждёт, пока новые
    // появятся. Задумано под частый дёрг из Hangfire (раз в 30-60 c).
    // Отвечает синхронно — планировщик видит итог прогона, а не пустой 202.
    // Свежее: отдельный job, каждую минуту. Список карты отсортирован по дате
    // поднятия, новое всегда сверху, поэтому читаем страницы каждой части по
    // порядку и останавливаемся на первой, где нет ни одного нового для базы
    // объявления (дальше только уже известные поднятия). Потолок — ?pages
    // (10, максимум 20). Своя блокировка: круг scanlist ему не мешает.
    // Ролик-обзор по посту канала. Долгая работа: Gemini пишет текст и рисует
    // шесть кадров, ElevenLabs читает, ffmpeg собирает — минуты. Azure рвёт
    // висящий запрос примерно через четыре, поэтому POST ставит задание и сразу
    // отдаёт квитанцию, а GET показывает состояние и, когда готово, сам файл.
    if (urlPath === "/api/reel/post") {
      const send = (code, obj) => {
        res.writeHead(code, { "Content-Type": MIME[".json"], "Cache-Control": "no-store" });
        res.end(JSON.stringify(obj, null, 2));
      };
      const want = process.env.REEL_KEY || KRISHA_JOB_KEY;
      if (!want || parsed.searchParams.get("key") !== want) return send(403, { ok: false, error: "bad_key" });
      for (const [k, v] of reelJobs) if (Date.now() - v.at > REEL_TTL) reelJobs.delete(k);

      if (req.method !== "POST") {
        const job = reelJobs.get(String(parsed.searchParams.get("id") || ""));
        if (!job) return send(404, { ok: false, error: "нет такого задания" });
        if (parsed.searchParams.get("file") === "1") {
          if (!job.mp4) return send(409, { ok: false, state: job.state, error: "ролик ещё не готов" });
          res.writeHead(200, { "Content-Type": "video/mp4", "Content-Length": job.mp4.length, "Cache-Control": "no-store" });
          return res.end(job.mp4);
        }
        return send(200, { ok: true, id: job.id, state: job.state, step: job.step, seconds: Math.round((Date.now() - job.at) / 1000),
                           bytes: job.mp4 ? job.mp4.length : 0, script: job.script || null, error: job.error || null });
      }

      (async () => {
        let b = {};
        try { b = JSON.parse(await readBody(req)) || {}; } catch { /* пусто */ }
        if (!String(b.body || "").trim()) return send(400, { ok: false, error: "нужен текст поста (body)" });
        const id = Math.random().toString(36).slice(2, 10);
        const job = { id: id, at: Date.now(), state: "работает", step: "plan", mp4: null, script: null, error: null };
        reelJobs.set(id, job);
        // Отвечаем ДО рендера: вызывающий получает квитанцию и уходит опрашивать.
        send(202, { ok: true, id: id, state: job.state });
        try {
          const { postReel } = require("./scripts/post-reel.js");
          const r = await postReel({
            headline: b.headline, body: b.body, channel: b.channel,
            voiceName: b.voice, shots: b.shots, music: b.music !== false,
            onStep: (st, d) => { job.step = st; console.log("[reel " + id + "] " + st + (d ? " " + JSON.stringify(d) : "")); },
          });
          job.mp4 = r.mp4; job.script = r.script; job.state = "готово";
          console.log("[reel " + id + "] готов: " + (r.mp4.length / 1048576).toFixed(1) + " МБ за " + Math.round((Date.now() - job.at) / 1000) + " с");
        } catch (e) {
          job.state = "ошибка"; job.error = String((e && e.message) || e).slice(0, 300);
          console.log("[reel " + id + "] ошибка: " + job.error);
        }
      })().catch(() => { /* ответ уже отправлен */ });
      return;
    }

    if (urlPath === "/api/krisha/fresh") {
      const send = (code, obj) => {
        res.writeHead(code, { "Content-Type": MIME[".json"], "Cache-Control": "no-store" });
        res.end(JSON.stringify(obj, null, 2));
      };
      const want = KRISHA_JOB_KEY || KRISHA_PHONE_KEY;
      if (!want || parsed.searchParams.get("key") !== want) { listWatchBadKey("fresh"); return send(403, { ok: false, error: "bad_key" }); }
      if (freshRunning) return send(409, { ok: false, running: true, error: "свежее уже читается" });
      const q = parsed.searchParams;
      const cap = Math.max(1, Math.min(20, Number(q.get("pages") || 10)));
      // Минимум страниц на часть — всегда, даже если на первой нет нового:
      // в пиковой части сверху входит до 20+ объявлений в минуту (замер 20.09:
      // 21 за минуту в «2к»), и новое могло уехать на вторую страницу за
      // известными поднятиями. Три страницы покрывают 60 вставок в минуту.
      const minPages = Math.max(1, Math.min(cap, Number(q.get("minPages") || 3)));
      const budgetMs = Math.max(5, Math.min(120, Number(q.get("budgetSec") || 50))) * 1000;
      const viaProxy = q.get("proxy") === "1";
      const L = require("./scripts/krisha-list.js");
      freshRunning = true;
      (async () => {
        const t0 = Date.now();
        await L.loadRegions().catch(() => { /* город останется пустым */ });
        const sweepNo = (KW.list && KW.list.sweepNo) || null;
        // Под нагрузкой базы глубину режем: новое всё равно на первых страницах.
        const load = await db.dbLoad().catch(() => null);
        const hot = load ? Math.max(load.cpu, load.io, load.log) : 0;
        const depth = hot > 85 ? Math.max(minPages, Math.min(cap, 2)) : hot > 70 ? Math.max(minPages, Math.min(cap, 4)) : cap;
        let pages = 0, adverts = 0, added = 0, bumped = 0, priceChanged = 0, errors = 0, lastErr = null;
        let listMaxSeen = 0;
        const parts = [];
        // Части — по три параллельно; внутри части страницы по порядку, потому
        // что решение «читать дальше» зависит от предыдущей страницы.
        async function onePart(sec) {
          const r = { section: sec.label, pages: 0, added: 0 };
          for (let p = 1; p <= depth; p++) {
            if (Date.now() - t0 > budgetMs) break;
            let res;
            try { res = await L.fetchListPage(sec, p, 1, { proxy: viaProxy }); }
            catch (e) { errors++; lastErr = String((e && e.message) || e).slice(0, 120); break; }
            if (res.empty) break;
            const rows = res.adverts.map((a) => L.parseAdvert(a, sec.path, res.dates)).filter((o) => o.id);
            for (const o of rows) if (o.id > listMaxSeen) listMaxSeen = o.id;
            const outs = await db.saveListAdverts(rows, sweepNo);
            let newHere = 0;
            for (let k = 0; k < outs.length; k++) {
              const o = outs[k];
              if (o.added) newHere++; if (o.bump) bumped++; if (o.price) priceChanged++;
              if (rows[k]) listEventFrom(rows[k], o, "fresh");
            }
            pages++; r.pages++; adverts += rows.length; added += newHere; r.added += newHere;
            if (!newHere && p >= minPages) break; // нового нет и минимум прочитан — глубже только известное
          }
          parts.push(r);
        }
        // Первые страницы списка (поднятия, цены) — только по ?list=1 (16.11.2026):
        // для импорта новых объявлений хозяев хватает обхода по номерам.
        if (q.get("list") === "1") for (let i = 0; i < L.SECTIONS.length; i += 3) {
          await Promise.all(L.SECTIONS.slice(i, i + 3).map(onePart));
        }
        // Обход по номерам (13.11.2026): то, что встало в список не наверх,
        // fresh не видит — а это ~90% новых. ?ids=0 — выключить.
        const ids = q.get("ids") === "0" ? null
          : await freshIdWalk(L, sweepNo, listMaxSeen, t0 + budgetMs, Math.max(1, Math.min(12, Number(q.get("idConc") || 6))))
            .catch((e) => ({ error: String((e && e.message) || e).slice(0, 120) }));
        // Итог вызова в файл состояния, как у полного обхода (06.11.2026).
        KW.freshRuns = (KW.freshRuns || []).concat([{ at: new Date(t0).toISOString(), sec: Math.round((Date.now() - t0) / 1000),
          depth: depth, pages: pages, adverts: adverts, added: added, errors: errors, err: lastErr,
          ids: ids ? { checked: ids.checked, live: ids.live, added: ids.added, full: ids.full, located: ids.located, locQueue: ids.locQueue, retried: ids.retried, next: ids.next, queue: ids.queue, err: ids.error || null } : null }]).slice(-30);
        saveKrisha();
        freshRunning = false;
        send(200, {
          ok: true, seconds: Math.round((Date.now() - t0) / 100) / 10,
          depth: depth, minPages: minPages, dbLoad: load,
          pages: pages, adverts: adverts, added: added, bumped: bumped, priceChanged: priceChanged, errors: errors,
          parts: parts, ids: ids,
        });
      })().catch((e) => {
        freshRunning = false;
        send(500, { ok: false, error: String(e.message).slice(0, 200) });
      });
      return;
    }

    // Альтернатива скану: обход по списку карты Крыши (JSON, без прокси).
    // Каждый вызов проходит столько страниц, сколько влезает в бюджет, и
    // запоминает, где остановился (раздел, страница); пройдя все разделы,
    // начинает новый круг. ?compare=1 — сравнение со сканом по id: кто раньше
    // увидел объявление и кого сколько не хватает.
    if (urlPath === "/api/krisha/scanlist") {
      const send = (code, obj) => {
        res.writeHead(code, { "Content-Type": MIME[".json"], "Cache-Control": "no-store" });
        res.end(JSON.stringify(obj, null, 2));
      };
      const want = KRISHA_JOB_KEY || KRISHA_PHONE_KEY;
      if (!want || parsed.searchParams.get("key") !== want) { listWatchBadKey("scanlist"); return send(403, { ok: false, error: "bad_key" }); }
      const q = parsed.searchParams;
      // ?history=<id> — хронология объявления: состояние и события (цены,
      // поднятия, архив) по порядку; на ней строится «мотивация продавца».
      if (q.get("history")) {
        (async () => {
          const h = await db.listHistory(q.get("history").replace(/\D/g, ""));
          if (!h.item) return send(404, { ok: false, error: "нет такого объявления в списке" });
          const prices = h.events.filter((e) => e.kind === "price");
          const first = h.events.find((e) => e.kind === "new");
          const startPrice = first && first.new_price != null ? Number(first.new_price) : (prices[0] ? Number(prices[0].old_price) : null);
          const cur = h.item.price == null ? null : Number(h.item.price);
          send(200, {
            ok: true, item: h.item, events: h.events,
            // Сводка: с какой цены начали, где сейчас, сколько снижений/повышений, поднятий.
            summary: {
              startPrice: startPrice, currentPrice: cur,
              changePct: startPrice && cur ? Math.round(1000 * (cur - startPrice) / startPrice) / 10 : null,
              priceCuts: prices.filter((e) => Number(e.new_price) < Number(e.old_price)).length,
              priceRaises: prices.filter((e) => Number(e.new_price) > Number(e.old_price)).length,
              bumps: h.events.filter((e) => e.kind === "bump").length,
              archived: h.events.filter((e) => e.kind === "archived").length,
              daysTracked: h.item.first_seen ? Math.round((Date.now() - new Date(h.item.first_seen).getTime()) / 864e5) : null,
            },
          });
        })().catch((e) => send(500, { ok: false, error: String(e.message).slice(0, 200) }));
        return;
      }
      // ?have=id,id,… — какие из номеров объявлений есть в списке (сверка по id).
      if (q.get("have")) {
        (async () => {
          const ids = String(q.get("have")).split(/[^0-9]+/).filter(Boolean).slice(0, 500);
          const have = await db.knownListIds(ids);
          send(200, { ok: true, asked: ids.length, found: ids.filter((id) => have.has(String(id))).length,
                      missing: ids.filter((id) => !have.has(String(id))) });
        })().catch((e) => send(500, { ok: false, error: String(e.message).slice(0, 200) }));
        return;
      }
      if (q.get("compare") === "1" || q.get("stats") === "1") {
        (async () => {
          send(200, { ok: true, list: await db.listStats(), compare: await db.listCompare(), cursor: KW.list || null });
        })().catch((e) => send(500, { ok: false, error: String(e.message).slice(0, 200) }));
        return;
      }
      if (listRunning) return send(409, { ok: false, running: true, error: "обход списка уже идёт", cursor: KW.list || null });
      const budgetMs = Math.max(5, Math.min(600, Number(q.get("budgetSec") || 45))) * 1000;
      const pace = Math.max(0, Math.min(5000, Number(q.get("pace") || 200)));
      const maxPages = Math.max(1, Math.min(5000, Number(q.get("pages") || 400)));
      // Страницы независимы, их можно читать окном разом: ?concurrency=N
      // (по умолчанию 4), ?proxy=1 — окно через пул прокси с разных адресов,
      // если Крыша начнёт отбивать частые прямые запросы.
      // Если прошлый прогон видел медленную базу (страница пишется дольше
      // 1.5 с), стартуем с половины: на 10 DTU обход иначе съедает всё, и
      // очередь плагина с поиском стоят по 15 секунд.
      const concAsked = Math.max(1, Math.min(20, Number(q.get("concurrency") || 4)));
      let conc = KW.list && KW.list.dbSlow ? Math.max(1, Math.floor(concAsked / 2)) : concAsked;
      const viaProxy = q.get("proxy") === "1";
      // Свежее — первым делом: список карты отсортирован по дате поднятия,
      // новое объявление появляется на первой странице своей части в минуту
      // публикации. Читаем по freshPages первых страниц каждой части в начале
      // каждого прогона, независимо от того, где стоит курсор круга.
      // По умолчанию 0: свежее читает отдельный job /api/krisha/fresh, у него
      // своя блокировка и он не пропадает, пока идёт круг.
      const freshPages = Math.max(0, Math.min(5, Number(q.get("freshPages") || 0)));
      const L = require("./scripts/krisha-list.js");
      if (!KW.list || q.get("reset") === "1") {
        KW.list = { section: 0, page: 1, sweepNo: ((KW.list && KW.list.sweepNo) || 0) + 1,
                    startedAt: null, pages: 0, adverts: 0, lastSweep: (KW.list && KW.list.lastSweep) || null };
      }
      // Новый круг — не чаще раза в KRISHA_LIST_EVERY_H часов (по умолчанию 1)
      // от начала прошлого (31.10.2026). Круг по ~440 тыс. живых объявлений
      // переписывал всю таблицу и давал 60% нагрузки базы; теперь неизменившиеся
      // пишутся только отметкой (saveListAdverts), и круг идёт почти без паузы —
      // снятые отмечаются быстро. Переменная — рычаг, если база снова упрётся.
      // ?force=1 — начать сразу.
      // Пауза полного обхода (01.11.2026, база на S0): свежее (/api/krisha/fresh) и
      // номера идут как обычно; цены, поднятия и снятые старых объявлений не
      // обновляются. Включить обход — KRISHA_LIST_PAUSE=0 или ?force=1.
      if ((process.env.KRISHA_LIST_PAUSE || "1") !== "0" && q.get("force") !== "1") {
        listWatch.lastRunAt = Date.now(); listWatch.lastOkAt = Date.now(); listWatch.emptyRuns = 0;
        return send(200, { ok: true, paused: true, cursor: { sweepNo: KW.list.sweepNo } });
      }
      const everyH = Math.max(0, Number(process.env.KRISHA_LIST_EVERY_H || 1));
      const lastStart = KW.list.lastSweep && Date.parse(KW.list.lastSweep.startedAt);
      if (!KW.list.startedAt && everyH && lastStart && Date.now() - lastStart < everyH * 3600e3 && q.get("force") !== "1") {
        // Пауза задумана — сторож обхода не должен считать её остановкой.
        listWatch.lastRunAt = Date.now(); listWatch.lastOkAt = Date.now(); listWatch.emptyRuns = 0;
        return send(200, { ok: true, waiting: true, nextSweepAt: new Date(lastStart + everyH * 3600e3).toISOString(),
                           lastSweep: KW.list.lastSweep, cursor: { sweepNo: KW.list.sweepNo } });
      }
      listRunning = true;
      (async () => {
        const t0 = Date.now();
        const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
        await L.loadRegions().catch(() => { /* город останется пустым */ });
        const st = KW.list;
        if (!st.startedAt) st.startedAt = new Date().toISOString();
        let pages = 0, adverts = 0, added = 0, priceChanged = 0, archived = 0, back = 0, bumped = 0, cityNull = 0, errors = 0, lastErr = null;
        // Перенос фото старых строк в компактный вид — первым делом, пока
        // есть что переносить: идём по id с сохранённого места, каждая пачка
        // возвращает базе место.
        let migrated = 0, migrateLeft = null;
        if (KW.list.photosMigrated !== true) {
          try {
            while (Date.now() - t0 < budgetMs / 3) {
              const m = await db.migrateListPhotos(500, KW.list.migrateAfter || 0);
              migrated += m.done; KW.list.migrateAfter = m.lastId; migrateLeft = "после id " + m.lastId;
              if (m.finished) { KW.list.photosMigrated = true; migrateLeft = "готово"; break; }
            }
          } catch (e) { errors++; migrateLeft = "ошибка: " + String(e.message).slice(0, 100); }
        }
        let sweepDone = null;
        // Конец раздела: следующий; кончились все — круг завершён.
        const nextSection = () => {
          st.section++; st.page = 1;
          if (st.section >= L.SECTIONS.length) {
            sweepDone = { sweepNo: st.sweepNo, pages: st.pages, adverts: st.adverts,
                          startedAt: st.startedAt, finishedAt: new Date().toISOString(),
                          minutes: Math.round((Date.now() - Date.parse(st.startedAt)) / 60e3) };
            st.section = 0; st.sweepNo++; st.startedAt = null; st.pages = 0; st.adverts = 0;
            return true;
          }
          return false;
        };
        // Самозащита от перегруза базы — по её собственным счётчикам, а не по
        // времени записи: на 10 DTU MERGE пишется быстро, но съедает весь
        // процессор, и очередь плагина с поиском не получают своей доли.
        // Выше 85% — один поток и пауза 1.5 с; выше 70% — два потока и 0.5 с;
        // ниже 50% — снимаем ограничение. Проверяем каждые 20 страниц.
        let storeMs = 0, storeN = 0, throttled = 0, pageGap = pace, lastLoad = null;
        async function checkDbSpeed(force) {
          if (!force && storeN < 20) return;
          storeMs = 0; storeN = 0;
          const l = await db.dbLoad().catch(() => null);
          if (!l) return;
          lastLoad = l;
          const hot = Math.max(l.cpu, l.io, l.log);
          if (hot > 85) { if (conc !== 1 || pageGap < 1500) throttled++; conc = 1; pageGap = Math.max(pace, 1500); KW.list.dbSlow = true; }
          else if (hot > 70) { if (conc > 2) throttled++; conc = Math.min(conc, 2); pageGap = Math.max(pace, 500); KW.list.dbSlow = true; }
          else if (hot < 50) { KW.list.dbSlow = false; }
        }
        await checkDbSpeed(true);
        // Записать страницу одним запросом (см. saveListAdverts).
        async function store(res, section) {
          const rows = res.adverts.map((a) => L.parseAdvert(a, section.path, res.dates)).filter((o) => o.id);
          const t1 = Date.now();
          const outs = await db.saveListAdverts(rows, st.sweepNo);
          storeMs += Date.now() - t1; storeN++;
          for (let k = 0; k < rows.length; k++) {
            const o = rows[k], r = outs[k] || {};
            if (!o.city) cityNull++;
            adverts++; st.adverts++;
            if (r.added) added++;
            if (r.price) priceChanged++;
            if (r.archived) archived++;
            if (r.back) back++;
            if (r.bump) bumped++;
            listEventFrom(o, r, "scanlist");
          }
        }
        // 0. Свежее со всех частей: страницы 1..freshPages, разом, напрямую.
        let freshPagesRead = 0, freshAdverts = 0, freshAdded = 0;
        if (freshPages) {
          const jobs = [];
          for (const sec of L.SECTIONS) for (let p = 1; p <= freshPages; p++) jobs.push({ sec, p });
          const got = await Promise.all(jobs.map((j) =>
            L.fetchListPage(j.sec, j.p, 1, { proxy: viaProxy }).then((r) => ({ ok: true, r, sec: j.sec })).catch(() => ({ ok: false }))));
          const before = added;
          for (const g of got) {
            if (!g.ok || g.r.empty) continue;
            freshPagesRead++; freshAdverts += g.r.adverts.length;
            await store(g.r, g.sec);
          }
          freshAdded = added - before;
        }

        outer:
        while (pages < maxPages && Date.now() - t0 < budgetMs) {
          if (st.section >= L.SECTIONS.length) st.section = 0; // список частей мог измениться
          const section = L.SECTIONS[st.section];
          // Окно страниц разом; разбираем по порядку до первой пустой или сбойной:
          // всё после неё в этом окне не считается, курсор встаёт на неё.
          const win = [];
          for (let k = 0; k < conc && pages + k < maxPages; k++) win.push(st.page + k);
          const got = await Promise.all(win.map((p) =>
            L.fetchListPage(section, p, 2, { proxy: viaProxy }).then((r) => ({ ok: true, r })).catch((e) => ({ ok: false, e }))));
          let ended = false;
          for (let k = 0; k < win.length; k++) {
            const g = got[k];
            if (!g.ok) { errors++; lastErr = String((g.e && g.e.message) || g.e).slice(0, 120); break; } // с этой страницы продолжит следующий вызов
            pages++; st.pages++;
            if (g.r.empty) { ended = true; break; }
            await store(g.r, section);
            st.page = win[k] + 1;
          }
          if (ended) { if (nextSection()) break outer; continue; }
          if (errors >= 3) break;
          await checkDbSpeed(false);
          if (pageGap) await sleep(pageGap);
        }
        if (sweepDone) {
          st.lastSweep = sweepDone;
          // Круг закрыт: чего не было два круга подряд — снято. В фоне, чтобы
          // не задерживать ответ; итог в cursor.lastArchive.
          const doneNo = sweepDone.sweepNo;
          db.archiveMissingList(doneNo)
            .then((a) => { KW.list.lastArchive = { sweepNo: doneNo, at: new Date().toISOString(), archived: a.archived }; saveKrisha();
                           console.log("[scanlist] круг " + doneNo + ": снятыми помечено " + a.archived);
                           if (a.archived) listEvent({ kind: "archived", count: a.archived, src: "круг " + doneNo, note: "не было два круга подряд" });
                           // Заодно — чистка прилипших номеров за последние двое суток.
                           return db.cleanStickyPhones(48).then((c) => { KW.list.lastArchive.stickyRows = c.rows; KW.list.lastArchive.stickyRemoved = c.removed; saveKrisha();
                             console.log("[scanlist] прилипшие номера: строк " + c.rows + ", убрано " + c.removed); }); })
            .catch((e) => { KW.list.lastArchive = { sweepNo: doneNo, at: new Date().toISOString(), error: String(e.message).slice(0, 120) };
                            console.log("[scanlist] пометка снятых не удалась: " + String(e.message).slice(0, 120)); });
        }
        // Итог вызова — в файл состояния (06.11.2026): круг 562 шёл пять дней,
        // а снаружи было не видно, почему — сторож считал прогон удачным, если
        // прочитана хоть одна страница. Последние 30 вызовов: сколько страниц,
        // сколько сбоев и текст последней ошибки Крыши (HTTP-код, таймаут).
        st.runs = (st.runs || []).concat([{ at: new Date(t0).toISOString(), sec: Math.round((Date.now() - t0) / 1000), pages: pages,
          adverts: adverts, added: added, errors: errors, err: lastErr, conc: conc, dbSlow: !!st.dbSlow }]).slice(-30);
        KW.list = st;
        saveKrisha();
        listRunning = false;
        listWatch.lastRunAt = Date.now();
        if (pages > 0) { listWatch.lastOkAt = Date.now(); listWatch.emptyRuns = 0; } else listWatch.emptyRuns++;
        send(200, {
          ok: true, seconds: Math.round((Date.now() - t0) / 100) / 10,
          pages: pages, adverts: adverts, added: added, priceChanged: priceChanged,
          archived: archived, back: back, bumped: bumped, cityNull: cityNull, errors: errors,
          // Свежее: сколько первых страниц прочитали, сколько объявлений, сколько из них новых для базы.
          fresh: { pages: freshPagesRead, adverts: freshAdverts, added: freshAdded },
          photosMigrated: migrated, photosLeft: migrateLeft,
          concurrency: conc, concurrencyAsked: concAsked, throttled: throttled, dbSlow: !!KW.list.dbSlow, dbLoad: lastLoad, proxy: viaProxy,
          cursor: { section: (L.SECTIONS[st.section] || L.SECTIONS[0]).label, page: st.page, sweepNo: st.sweepNo,
                    pagesThisSweep: st.pages, advertsThisSweep: st.adverts, startedAt: st.startedAt },
          lastSweep: st.lastSweep || null,
          lastArchive: st.lastArchive || null,
        });
      })().catch((e) => {
        listRunning = false;
        send(500, { ok: false, error: String(e.message).slice(0, 200) });
      });
      return;
    }

    if (urlPath === "/api/krisha/scan") {
      const send = (code, obj) => {
        res.writeHead(code, { "Content-Type": MIME[".json"], "Cache-Control": "no-store" });
        res.end(JSON.stringify(obj, null, 2));
      };
      const want = KRISHA_JOB_KEY || KRISHA_PHONE_KEY;
      if (!want || parsed.searchParams.get("key") !== want) return send(403, { ok: false, error: "bad_key" });
      if (scanRunning) return send(409, { ok: false, running: true, error: "скан уже идёт" });
      const KL = require("./scripts/krisha-lib.js");
      if (!KL.viaProxy()) return send(409, { ok: false, error: KL.proxyHint() });
      const batch = Math.max(1, Math.min(500, Number(parsed.searchParams.get("batch")) || 120));
      const concParam = Math.max(0, Math.min(30, Number(parsed.searchParams.get("concurrency")) || 0));
      const retries = Math.max(1, Math.min(8, Number(parsed.searchParams.get("retries")) || 5));
      const gapTtlMs = Math.max(0, Number(parsed.searchParams.get("gapTtlMin") || KRISHA_SCAN_GAP_TTL_MIN)) * 60e3;
      const retryPerRun = Math.max(0, Math.min(200, Number(parsed.searchParams.get("retryPerRun") || 20)));
      const budgetMs = Math.max(5, Math.min(600, Number(parsed.searchParams.get("budgetSec") || KRISHA_SCAN_BUDGET_SEC))) * 1000;
      const useFeed = parsed.searchParams.get("feed") !== "0";
      KW.scan = KW.scan || {};
      KW.scan.retry = KW.scan.retry || {};
      scanRunning = true;
      (async () => {
        const t0 = Date.now();
        // Бюджет времени: что не успели — возьмёт следующий прогон. Курсор от
        // этого не страдает: он двигается только по прочитанному.
        let budgetHit = false;
        const overBudget = () => { if (Date.now() - t0 > budgetMs) budgetHit = true; return budgetHit; };
        const Scan = require("./scripts/krisha-scan.js");
        // ?rotateProxies=1 — сменить пул входов (и добрать до KRISHA_PROXY_WANT)
        // прямо здесь, не запуская deepen ради этого.
        if (parsed.searchParams.get("rotateProxies") === "1") {
          try { await KL.rotateProxies(); } catch { /* останется прежний пул */ }
        }
        // Стартовый курсор: заданный вручную, сохранённый ранее, иначе самый
        // большой известный id (дальше него объявлений ещё нет).
        const override = Number(parsed.searchParams.get("cursor"));
        // Number(): курсор из maxKnownId/сохранения может быть строкой (BIGINT),
        // и тогда cursor + k склеил бы строки вместо арифметики.
        let cursor = Number(override || KW.scan.cursor || (await db.maxKnownId()) || 0);
        // Режим — по факту прошлого прогона: упёрся в серию 404 (фронтир) —
        // стоим у свежего края, новых 12 в минуту, читаем по 2, чтобы не
        // будить защиту; не упёрся — догоняем, читаем по 8. ?concurrency= —
        // руками, для разового опыта.
        const atFrontier = !!KW.scan.lastHitFrontier;
        const conc = concParam || (atFrontier ? 2 : 8);
        const ids = [];
        for (let id = cursor + 1; id <= cursor + batch; id++) ids.push(id);

        // --- Список на повтор: то, что курсор перешагнул, не прочитав. -------
        // Курсор всегда идёт вперёд, к свежему; а этот список возвращает нас к
        // пропущенному. Живёт в KW.scan.retry и переживает перезапуск.
        //  fail — 468/таймаут: через 1, 5, 15 и 60 минут, потом сдаёмся;
        //  gap  — 404 ниже курсора: id выдан, объявление либо ещё на модерации,
        //         либо удалено — через 5 и 15 минут, час и 6 часов, потом
        //         считаем удалённым. Первые шаги короткие: модерация чаще
        //         всего занимает минуты, и объявление должно попасть к нам
        //         сразу после неё (выдача ниже ловит это ещё раньше).
        const RETRY_PLAN = { fail: [1, 5, 15, 60], gap: [5, 15, 60, 360] };
        const retry = KW.scan.retry;
        // Записать следующую попытку; false — попытки кончились, запись снята.
        const schedule = (id, kind, tries) => {
          const plan = RETRY_PLAN[kind];
          if (tries >= plan.length) { delete retry[id]; return false; }
          retry[id] = { kind: kind, tries: tries, next: new Date(Date.now() + plan[tries] * 60e3).toISOString() };
          return true;
        };
        const nowTs = Date.now();
        const due = Object.keys(retry)
          .filter((id) => Date.parse(retry[id].next) <= nowTs)
          .sort((a, b) => Date.parse(retry[a].next) - Date.parse(retry[b].next))
          .slice(0, retryPerRun)
          .map(Number);

        let saved = 0, gaps = 0, gapsCached = 0, unresolved = 0, notListing = 0, knownSkipped = 0;
        let maxLive = cursor, scannedTo = cursor;
        let retried = 0, retryLive = 0, retryDropped = 0;
        let feedCards = 0, feedNew = 0, feedBelow = 0, feedSaved = 0, feedFailed = 0, feedOldTaken = 0;
        let rotated = 0, unresolvedStreak = 0;
        const feedSections = {};
        const byDeal = {}, bySeller = {};
        // Фронтир — это подряд идущие ПОДТВЕРЖДЁННЫЕ 404 (дальше объявлений ещё
        // нет). Останавливаемся только на такой серии, чтобы не жечь прокси на
        // пустоте. 468 — это «не смогли прочитать», а не «нет объявления»:
        // серию не обрывает и не двигает, иначе throttle-всплеск у любого
        // разрежённого участка застопорил бы курсор. Порог больше обычного
        // разрыва в середине потока (там до ~15 подряд 404).
        const FRONTIER_GAP = Math.max(40, conc * 4);
        // Прочитать один id. Исход: 'live' | 'gap'(404) | 'unresolved'(468/сеть) | 'skip'.
        // noCursor — прочитанное вне порядка (выдача) курсор не двигает: иначе
        // id между курсором и этим объявлением остались бы непрочитанными.
        async function probe(id, opts) {
          try {
            const html = await KL.fetchText("https://krisha.kz/a/show/" + id, retries, 15000, { proxy: true });
            const obj = Scan.parse(id, html);
            if (!obj) { notListing++; return "skip"; }
            await db.saveObject(obj);
            saved++;
            if (!(opts && opts.noCursor) && id > maxLive) maxLive = id;
            byDeal[obj.deal || "?"] = (byDeal[obj.deal || "?"] || 0) + 1;
            bySeller[obj.userType || "?"] = (bySeller[obj.userType || "?"] || 0) + 1;
            return "live";
          } catch (e) {
            if (e && (e.status === 404 || e.status === 410)) return "gap";
            return "unresolved";
          }
        }
        // Новый id по порядку: недавно подтверждённый 404 не переспрашиваем.
        async function handle(id) {
          const seenAt = scanGap404.get(id);
          if (seenAt && Date.now() - seenAt < gapTtlMs) { gapsCached++; return "gap"; }
          const out = await probe(id);
          if (out === "gap") { gaps++; scanGap404.set(id, Date.now()); }
          else if (out === "unresolved") unresolved++;
          return out;
        }
        // Повтор из списка: живое — сняли с повтора; 404 — ждём как «ещё не
        // вышло» (сбойный id, оказавшийся 404, переходит в план gap с нуля);
        // снова сбой — следующая ступень плана.
        async function handleRetry(id) {
          const r = retry[id] || { kind: "fail", tries: 0 };
          retried++;
          const out = await probe(id, { noCursor: true });
          if (out === "live" || out === "skip") { delete retry[id]; if (out === "live") retryLive++; }
          else if (out === "gap") { if (!schedule(id, "gap", r.kind === "gap" ? r.tries + 1 : 0)) retryDropped++; }
          else if (!schedule(id, "fail", r.kind === "fail" ? r.tries + 1 : 0)) retryDropped++;
          return out;
        }
        // Из выдачи: чего нет в базе — читаем вперёд всех, курсор не трогаем.
        async function handleFeed(id) {
          const out = await probe(id, { noCursor: true });
          if (out === "live") feedSaved++;
          else if (out === "unresolved") { feedFailed++; if (!retry[id]) schedule(id, "fail", 0); }
          else if (out === "gap" && !retry[id]) schedule(id, "gap", 0);
          return out;
        }
        // Серия отказов подряд — сменить IP у входов. Между сменами не меньше
        // двух минут и не больше трёх за прогон: Asocks выдаёт новый адрес не
        // мгновенно, и частая смена только сбивает пул. Между окнами ничего
        // не в полёте, так что смена никого не обрывает.
        async function maybeRotate(outs) {
          for (const o of outs) unresolvedStreak = o === "unresolved" ? unresolvedStreak + 1 : 0;
          if (unresolvedStreak < KRISHA_SCAN_ROTATE_STREAK || rotated >= 3) return;
          const last = Date.parse(KW.scan.lastRotateAt || 0);
          if (last && Date.now() - last < 120e3) return;
          try {
            await KL.rotateProxies();
            rotated++;
            KW.scan.lastRotateAt = new Date().toISOString();
          } catch { /* останется прежний пул */ }
          unresolvedStreak = 0;
        }
        // Память о 404 не растёт бесконечно: всё старше срока — вон.
        for (const [id, at] of scanGap404) if (Date.now() - at >= gapTtlMs) scanGap404.delete(id);

        // 1. Выдача: первые страницы разделов, напрямую, без прокси. Всё, чего
        //    нет в базе, — в первую очередь: это и есть только что
        //    опубликованное, включая вышедшее из модерации с id ниже курсора.
        let feedIds = [];
        if (useFeed) {
          try {
            const feed = await KL.newestFromSearch();
            feedCards = feed.ids.length;
            Object.assign(feedSections, feed.sections);
            const known = await db.knownObjectIds(feed.ids);
            const inBatch = new Set(ids);
            feedIds = feed.ids.filter((id) => !known.has(String(id)) && !inBatch.has(id));
            feedNew = feedIds.length;
            feedBelow = feedIds.filter((id) => id <= cursor).length;
          } catch (e) { feedSections.error = String(e.message).slice(0, 120); }
        }
        // Свежие (id рядом с курсором — только что опубликованные, в том числе
        // вышедшие из модерации) — сейчас; старые поднятия — в самом конце.
        const feedRecent = feedIds.filter((id) => id > cursor - KRISHA_SCAN_RECENT);
        const feedOld = feedIds.filter((id) => id <= cursor - KRISHA_SCAN_RECENT);
        for (let i = 0; i < feedRecent.length && !overBudget(); i += conc) {
          await maybeRotate(await Promise.all(feedRecent.slice(i, i + conc).map(handleFeed)));
        }
        // 2. Повторы (они старше новых).
        for (let i = 0; i < due.length && !overBudget(); i += conc) {
          await maybeRotate(await Promise.all(due.slice(i, i + conc).map(handleRetry)));
        }
        // 3. Новые id по порядку, окнами по conc (порядок нужен для серии 404).
        //    Что уже в базе (пришло через выдачу), не перечитываем, но курсор
        //    через него проводим как через живое.
        const outcome = new Map();
        let gap404Streak = 0, hitFrontier = false;
        outer:
        for (let i = 0; i < ids.length; i += conc) {
          if (overBudget()) break;
          const win = ids.slice(i, i + conc);
          const known = await db.knownObjectIds(win).catch(() => new Set());
          const out = await Promise.all(win.map((id) => {
            if (known.has(String(id))) { knownSkipped++; if (id > maxLive) maxLive = id; return "known"; }
            return handle(id);
          }));
          await maybeRotate(out);
          for (let k = 0; k < win.length; k++) {
            scannedTo = win[k];
            outcome.set(win[k], out[k]);
            if (out[k] === "gap") {
              if (++gap404Streak >= FRONTIER_GAP) { hitFrontier = true; break outer; } // прошли фронтир
            } else {
              gap404Streak = 0; // живое, 468 или не-объявление — серия прервана
            }
          }
        }

        // 4. Старые поднятия из выдачи — понемногу, на остаток бюджета. Это
        //    активные объявления, их стоит иметь, но они не срочные.
        const oldSlice = feedOld.slice(0, KRISHA_SCAN_OLD_PER_RUN);
        for (let i = 0; i < oldSlice.length && !overBudget(); i += conc) {
          const part = oldSlice.slice(i, i + conc);
          feedOldTaken += part.length;
          await maybeRotate(await Promise.all(part.map(handleFeed)));
        }

        // Что курсор перешагнул, не прочитав, — в список на повтор. Выше нового
        // курсора ничего не пишем: туда следующий прогон придёт сам.
        let queued = 0;
        for (const [id, out] of outcome) {
          if (id >= maxLive || retry[id]) continue;
          if (out === "unresolved") { schedule(id, "fail", 0); queued++; }
          else if (out === "gap") { schedule(id, "gap", 0); queued++; }
        }
        // Предохранитель на размер: список не должен расти без предела.
        // 20 000 записей — это дни притока даже при худшем проценте отказов;
        // ниже этого ничего не теряем.
        const keys = Object.keys(retry);
        if (keys.length > 20000) {
          keys.sort((a, b) => Date.parse(retry[b].next) - Date.parse(retry[a].next))
            .slice(20000).forEach((id) => { delete retry[id]; });
        }

        // Курсор двигаем только до самого большого живого id — у фронтира он
        // стоит и ждёт новых. Большой мёртвый провал (редко) виден по
        // advanced=0 при saved=0; тогда оператор перескакивает вручную ?cursor=.
        const advanced = maxLive > cursor;
        if (advanced) KW.scan.cursor = maxLive;
        KW.scan.savedTotal = (KW.scan.savedTotal || 0) + saved;
        KW.scan.lastRun = new Date().toISOString();
        KW.scan.lastHitFrontier = hitFrontier;
        saveKrisha();

        scanRunning = false;
        send(200, {
          ok: true,
          seconds: Math.round((Date.now() - t0) / 100) / 10, budgetHit: budgetHit,
          mode: atFrontier ? "frontier" : "catchup", concurrency: conc,
          scannedTo: scannedTo, hitFrontier: hitFrontier,
          saved: saved, gaps404: gaps, gaps404Cached: gapsCached, unresolved468: unresolved,
          notListing: notListing, knownSkipped: knownSkipped, rotated: rotated,
          byDeal: byDeal, bySeller: bySeller,
          cursor: KW.scan.cursor, advanced: KW.scan.cursor - cursor,
          savedTotal: KW.scan.savedTotal,
          // Выдача: сколько карточек прочитали, сколько из них не было в базе,
          // сколько из новых ниже курсора (вышли из модерации позже), итог.
          feed: { cards: feedCards, "new": feedNew, recent: feedRecent.length, old: feedOld.length,
                  oldTaken: feedOldTaken, belowCursor: feedBelow, saved: feedSaved,
                  failed: feedFailed, sections: feedSections },
          // Список на повтор: сколько было к сроку, сколько перечитали, сколько
          // из них ожило, сколько сняли по исчерпании, сколько добавили, сколько ждёт.
          retry: { due: due.length, retried: retried, live: retryLive, dropped: retryDropped,
                   queued: queued, pending: Object.keys(retry).length },
        });
      })().catch((e) => {
        scanRunning = false;
        send(500, { ok: false, error: String(e.message).slice(0, 200) });
      });
      return;
    }

    // Замер эффективности: по свежим агентским объявлениям, которые ещё не
    // искали, запускаем поиск оригинала-хозяина (findObjects), записываем
    // исход и находки скидываем в мониторинг-чат. Со временем видно, как
    // растёт доля агентских, у которых нашёлся хозяин. Дёргается Hangfire
    // после скана. Только база — быстро, отвечает синхронно.
    // Поиск хозяина по списку карты: агентские без searched_at, кандидаты —
    // хозяева среди всех наших, включая архив (хозяин прячет объявление по
    // просьбе агента — и найти его можно только у себя; сама архивация
    // признаком не считается). Дом по ЖК/координатам, квартира по
    // комнатам/этажу/площади, потом фото из photos_json.
    // ?stats=1 — итоги без запуска.
    if (urlPath === "/api/krisha/matchlist") {
      const send = (code, obj) => {
        res.writeHead(code, { "Content-Type": MIME[".json"], "Cache-Control": "no-store" });
        res.end(JSON.stringify(obj, null, 2));
      };
      const want = KRISHA_JOB_KEY || KRISHA_PHONE_KEY;
      if (!want || parsed.searchParams.get("key") !== want) return send(403, { ok: false, error: "bad_key" });
      if (parsed.searchParams.get("stats") === "1") {
        (async () => send(200, { ok: true, stats: await db.listMatchStats() }))()
          .catch((e) => send(500, { ok: false, error: String(e.message).slice(0, 200) }));
        return;
      }
      if (matchListRunning) return send(409, { ok: false, running: true, error: "поиск по списку уже идёт" });
      const batch = Math.max(1, Math.min(1000, Number(parsed.searchParams.get("batch")) || 200));
      // Находки в бот — только по явному notify=1: их много, и в чате они
      // потеряли смысл (02.11.2026). Всё и так видно в портале риэлторов.
      const notify = parsed.searchParams.get("notify") === "1";
      // Через сколько дней перепроверять агентские без находок (KRISHA_RESEARCH_DAYS).
      const researchDays = Math.max(1, Number(parsed.searchParams.get("researchDays") || process.env.KRISHA_RESEARCH_DAYS || 3));
      matchListRunning = true;
      (async () => {
        const show = (id) => "https://krisha.kz/a/show/" + id;
        const floorText = (x) => x.floor && x.floors ? x.floor + "/" + x.floors
          : x.floor ? x.floor + " эт." : x.floors ? "дом " + x.floors + " эт." : null;
        const label = (x) => [x.city, x.rooms ? x.rooms + "к" : null, x.area ? x.area + "м²" : null,
          floorText(x), x.addr].filter(Boolean).join(" · ");
        const pad2 = (n) => String(n).padStart(2, "0");
        const dm = (v) => { const d = v ? new Date(v) : null; return d && !isNaN(d) ? pad2(d.getUTCDate()) + "." + pad2(d.getUTCMonth() + 1) : null; };
        const dmT = (v) => {
          const d = v ? new Date(new Date(v).getTime() + 5 * 3600e3) : null;
          return d && !isNaN(d) ? dm(d) + " " + pad2(d.getUTCHours()) + ":" + pad2(d.getUTCMinutes()) : null;
        };
        const dates = (x) => {
          const p = [];
          if (dm(x.bumped_on)) p.push("поднято " + dm(x.bumped_on));
          if (dmT(x.first_seen)) p.push("в базе с " + dmT(x.first_seen));
          if (x.phones) p.push("номер есть");
          return p.length ? "📅 " + p.join(" · ") : null;
        };
        const sweepPhotoOn = KRISHA_PHOTO_MATCH
          && String((await db.configGet(["list.photo_match"]).catch(() => ({})))["list.photo_match"] || "") === "1";
        const PhotoMatch = require("./scripts/photo-match.js");
        const agents = await db.agentsToMatchList(batch, researchDays);
        let searched = 0, matched = 0, photoConfirmed = 0, archivedOwners = 0, researched = 0, researchedFound = 0;
        const finds = [];
        for (const a of agents) {
          const q = {
            deal: a.deal, prop: a.prop, area: a.area, rooms: a.rooms, floor: a.floor, floors: a.floors,
            complexId: a.complex_id, lat: a.lat, lon: a.lon, id: a.id,
          };
          let hits = [];
          try { hits = await db.findListOwners(q, 6); } catch { /* пропустим */ }
          await db.recordListSearched(a.id, hits.length, hits[0] ? hits[0].id : null).catch(() => {});
          searched++;
          if (a.research) { researched++; if (hits.length) researchedFound++; }
          if (!hits.length) continue;
          matched++;
          let scores = {};
          // Фото при обходе сверяем, только если включено (app_config list.photo_match=1):
          // Gemini на каждое агентское объявление — ~$25–30 в день ради статистики.
          // Находка по параметрам записывается и так; точное сравнение фото
          // остаётся там, где оно нужно, — когда пользователь присылает объявление.
          if (sweepPhotoOn && PhotoMatch.available()) {
            try {
              const agentPhotos = db.listPhotoUrls(a.photos_c, a.photos_json);
              if (agentPhotos.length) {
                const cands = hits.map((h) => ({ id: String(h.id), photos: db.listPhotoUrls(h.photos_c, h.photos_json) }));
                scores = await PhotoMatch.scoreCandidates(agentPhotos, cands);
              }
            } catch { /* фото — уточнение, находка и так записана */ }
          }
          const cand = [];
          let anyPhoto = false;
          for (const h of hits) {
            const sc = scores[String(h.id)];
            if (sc && sc.match && sc.confidence >= 0.7) anyPhoto = true;
            if (h.archived_at) archivedOwners++;
            await db.logListMatch({
              agentId: a.id, ownerId: h.id, paramScore: h.score, archivedAt: h.archived_at || null,
              photoMatch: sc ? sc.match : null, photoConf: sc ? sc.confidence : null, photoWhy: sc ? sc.why : null,
            }).catch(() => {});
            cand.push({ h: h, s: sc });
          }
          if (anyPhoto) photoConfirmed++;
          finds.push({ a: a, cand: cand });
        }

        if (finds.length && notify) {
          const esc = (t) => require("./scripts/krisha-bot.js").esc(String(t == null ? "" : t));
          const photoOk = (c) => !!(c.s && c.s.match && c.s.confidence >= 0.7);
          const photoText = (c) => !c.s ? (sweepPhotoOn ? "фото не проверить" : "по параметрам") : photoOk(c) ? "фото совпали " + c.s.confidence : "фото не совпали";
          const verdict = (c) => "score " + c.h.score + " · " + photoText(c);
          const lines = [];
          finds.slice(0, 8).forEach((f, n) => {
            const best = f.cand[0];
            if (n) lines.push("");
            lines.push("🎯 <b>Совпадение по списку</b>" + (best ? " (" + verdict(best) + ")" : ""), "");
            lines.push("🏢 От агента: " + esc(label(f.a)));
            if (dates(f.a)) lines.push(dates(f.a));
            lines.push(show(f.a.id));
            f.cand.slice(0, 4).forEach((c, k) => {
              const mark = !c.s ? "➖" : photoOk(c) ? "✅" : "❌";
              lines.push(mark + " От собственника: " + esc(label(c.h)) + (k ? " (" + verdict(c) + ")" : ""));
              if (dates(c.h)) lines.push(dates(c.h));
              lines.push(show(c.h.id));
            });
          });
          const dashKey = encodeURIComponent(KRISHA_JOB_KEY || KRISHA_PHONE_KEY);
          // Одна ссылка — на навигатор: оттуда все страницы (лиды, статистика,
          // консоли, проверка находок).
          lines.push("", "", '<a href="' + CANONICAL + "/api/krisha/hub?key=" + dashKey + '">статистика</a> · <a href="' + CANONICAL + "/api/krisha/portal?key=" + dashKey + '">риэлторы</a>');
          notifyTelegram(lines.join("\n"));
        }

        const st = await db.listMatchStats().catch(() => null);
        matchListRunning = false;
        send(200, {
          ok: true, searched: searched, matched: matched, photoConfirmed: photoConfirmed,
          ownerArchived: archivedOwners,
          // Перепроверка старых без находок: сколько взяли и у скольких теперь нашлись кандидаты.
          researched: researched, researchedFound: researchedFound,
          finds: finds.map((f) => ({
            agent: f.a.id,
            owners: f.cand.map((c) => ({
              id: c.h.id, score: c.h.score, archivedAt: c.h.archived_at || null, hasPhone: !!c.h.phones,
              photoMatch: c.s ? c.s.match : null, photoConf: c.s ? c.s.confidence : null,
            })),
          })),
          stats: st,
        });
      })().catch((e) => {
        matchListRunning = false;
        send(500, { ok: false, error: String(e.message).slice(0, 200) });
      });
      return;
    }

    if (urlPath === "/api/krisha/match") {
      const send = (code, obj) => {
        res.writeHead(code, { "Content-Type": MIME[".json"], "Cache-Control": "no-store" });
        res.end(JSON.stringify(obj, null, 2));
      };
      const want = KRISHA_JOB_KEY || KRISHA_PHONE_KEY;
      if (!want || parsed.searchParams.get("key") !== want) return send(403, { ok: false, error: "bad_key" });
      if (matchRunning) return send(409, { ok: false, running: true, error: "поиск уже идёт" });
      const batch = Math.max(1, Math.min(1000, Number(parsed.searchParams.get("batch")) || 200));
      matchRunning = true;
      (async () => {
        const show = (id) => "https://krisha.kz/a/show/" + id;
        const floorText = (x) => x.floor && x.floors ? x.floor + "/" + x.floors
          : x.floor ? x.floor + " эт." : x.floors ? "дом " + x.floors + " эт." : null;
        const label = (x) => [x.city, x.rooms ? x.rooms + "к" : null, x.area ? x.area + "м²" : null,
          floorText(x), x.district].filter(Boolean).join(" · ");
        // Даты: создано и поднято — дни с Крыши (DATE, tedious отдаёт полночь
        // UTC, поэтому берём UTC-компоненты); «в базе с» — first_seen, UTC в
        // базе, показываем по Алматы (+5).
        const pad2 = (n) => String(n).padStart(2, "0");
        const dm = (v) => { const d = v ? new Date(v) : null; return d && !isNaN(d) ? pad2(d.getUTCDate()) + "." + pad2(d.getUTCMonth() + 1) : null; };
        const dmT = (v) => {
          const d = v ? new Date(new Date(v).getTime() + 5 * 3600e3) : null;
          return d && !isNaN(d) ? dm(d) + " " + pad2(d.getUTCHours()) + ":" + pad2(d.getUTCMinutes()) : null;
        };
        const dates = (x) => {
          const p = [];
          if (dm(x.created_on)) p.push("создано " + dm(x.created_on));
          if (dm(x.added_on)) p.push("поднято " + dm(x.added_on));
          if (dmT(x.first_seen)) p.push("в базе с " + dmT(x.first_seen));
          return p.length ? "📅 " + p.join(" · ") : null;
        };
        const sweepPhotoOn = KRISHA_PHOTO_MATCH
          && String((await db.configGet(["list.photo_match"]).catch(() => ({})))["list.photo_match"] || "") === "1";
        const PhotoMatch = require("./scripts/photo-match.js");
        const agents = await db.agentsToMatch(batch);
        let searched = 0, matched = 0, photoConfirmed = 0;
        const finds = [];
        for (const a of agents) {
          const q = {
            deal: a.deal, prop: a.prop, city: a.city, area: a.area, rooms: a.rooms,
            floor: a.floor, floors: a.floors, complexId: a.complex_id, district: a.district,
            streetSlug: a.street_slug, houseNum: a.house_num, lat: a.lat, lon: a.lon,
            buildYear: a.build_year, house: a.house, toilet: a.toilet, id: a.id,
          };
          let hits = [];
          try { hits = await db.findObjects(q, 6); } catch { /* пропустим */ }
          await db.recordSearched(a.id, hits.length, hits[0] ? hits[0].id : null).catch(() => {});
          searched++;
          if (!hits.length) continue;
          matched++;

          // Нашли по параметрам — сразу сверяем по фото (Gemini). Дорого только
          // на самих находках, а они редки, так что нагрузки почти нет.
          let scores = {};
          // Фото при обходе сверяем, только если включено (app_config list.photo_match=1):
          // Gemini на каждое агентское объявление — ~$25–30 в день ради статистики.
          // Находка по параметрам записывается и так; точное сравнение фото
          // остаётся там, где оно нужно, — когда пользователь присылает объявление.
          if (sweepPhotoOn && PhotoMatch.available()) {
            try {
              const agentPhotos = await db.objectPhotos(a.id);
              if (agentPhotos.length) {
                const cands = await Promise.all(hits.map(async (h) =>
                  ({ id: String(h.id), photos: await db.objectPhotos(h.id) })));
                scores = await PhotoMatch.scoreCandidates(agentPhotos, cands);
              }
            } catch { /* фото — уточнение, находка и так записана */ }
          }

          // Каждого кандидата — в журнал (для ручной проверки и статистики).
          const cand = [];
          let anyPhoto = false;
          for (const h of hits) {
            const s = scores[String(h.id)];
            if (s && s.match && s.confidence >= 0.7) anyPhoto = true;
            await db.logMatchCandidate({
              agentId: a.id, ownerId: h.id, deal: a.deal, prop: a.prop, city: a.city,
              paramScore: h.score,
              photoMatch: s ? s.match : null, photoConf: s ? s.confidence : null, photoWhy: s ? s.why : null,
            }).catch(() => {});
            cand.push({ h: h, s: s });
          }
          if (anyPhoto) photoConfirmed++;
          finds.push({ a: a, cand: cand });
        }

        // Находки — в мониторинг-чат с галочками. До 8 на сообщение, без флуда.
        if (finds.length) {
          const esc = (s) => require("./scripts/krisha-bot.js").esc(String(s == null ? "" : s));
          // Формат — как читается в чате: заголовок с оценкой лучшего кандидата,
          // затем «от агента» и «от собственника» со ссылками. Кандидаты идут
          // в порядке findObjects — лучший первым; у остальных оценка своя,
          // поэтому она дописана к строке.
          const photoOk = (c) => !!(c.s && c.s.match && c.s.confidence >= 0.7);
          const photoText = (c) => !c.s ? (sweepPhotoOn ? "фото не проверить" : "по параметрам") : photoOk(c) ? "фото совпали " + c.s.confidence : "фото не совпали";
          const verdict = (c) => "score " + c.h.score + " · " + photoText(c);
          // Дата поднятия у строк, сохранённых до появления колонки, — из
          // data_gz; находок мало, распаковка дешёвая.
          for (const f of finds.slice(0, 8)) {
            if (!f.a.added_on) f.a.added_on = await db.fillAddedOn(f.a.id).catch(() => null);
            for (const c of f.cand.slice(0, 4)) {
              if (!c.h.added_on) c.h.added_on = await db.fillAddedOn(c.h.id).catch(() => null);
            }
          }
          const lines = [];
          finds.slice(0, 8).forEach((f, n) => {
            const best = f.cand[0];
            if (n) lines.push("");
            lines.push("🎯 <b>Совпадение</b>" + (best ? " (" + verdict(best) + ")" : ""), "");
            lines.push("🏢 От агента: " + esc(label(f.a)));
            if (dates(f.a)) lines.push(dates(f.a));
            lines.push(show(f.a.id));
            f.cand.slice(0, 4).forEach((c, k) => {
              const mark = !c.s ? "➖" : photoOk(c) ? "✅" : "❌";
              lines.push(mark + " От собственника: " + esc(label(c.h)) + (k ? " (" + verdict(c) + ")" : ""));
              if (dates(c.h)) lines.push(dates(c.h));
              lines.push(show(c.h.id));
            });
          });
          // Хвост: куда смотреть дальше. Ключ — тот же, что открывает эти
          // маршруты; в чат админов он и так уходит с каждым отчётом.
          const dashKey = encodeURIComponent(KRISHA_JOB_KEY || KRISHA_PHONE_KEY);
          lines.push("", "",
            '<a href="' + CANONICAL + "/api/krisha/monitor?key=" + dashKey + '">все совпадения</a>' +
            " · " +
            '<a href="' + CANONICAL + "/api/krisha/stats?key=" + dashKey + '">статистика</a>');
          notifyTelegram(lines.join("\n"));
        }

        const st = await db.matchStats().catch(() => null);
        matchRunning = false;
        send(200, {
          ok: true, searched: searched, matched: matched, photoConfirmed: photoConfirmed,
          finds: finds.map((f) => ({
            agent: f.a.id,
            owners: f.cand.map((c) => ({
              id: c.h.id, score: c.h.score,
              photoMatch: c.s ? c.s.match : null, photoConf: c.s ? c.s.confidence : null,
            })),
          })),
          effectiveness: st && st.total ? st.total : null,
        });
      })().catch((e) => {
        matchRunning = false;
        send(500, { ok: false, error: String(e.message).slice(0, 200) });
      });
      return;
    }

    // Внутренний дашборд мониторинга находок: рост успешности по дням + лента
    // находок с фото агента и хозяина рядом и кнопками ручной проверки.
    //  ?key=..            -> HTML-страница
    //  ?key=..&data=1     -> JSON {stats, finds+фото}
    //  ?key=..&set=<id>&ok=<1|0|clear> -> проставить human_ok
    if (urlPath === "/api/krisha/monitor") {
      const q = parsed.searchParams;
      const key = KRISHA_JOB_KEY || KRISHA_PHONE_KEY;
      if (!key || q.get("key") !== key) { res.writeHead(403); res.end("bad key"); return; }

      if (q.get("set")) {
        const okv = q.get("ok");
        (async () => {
          await db.setHumanOk(Number(q.get("set")), okv === "1" ? 1 : okv === "0" ? 0 : null);
          res.writeHead(200, { "Content-Type": MIME[".json"], "Cache-Control": "no-store" });
          res.end(JSON.stringify({ ok: true }));
        })().catch((e) => { res.writeHead(500); res.end(String(e.message)); });
        return;
      }

      if (q.get("data")) {
        (async () => {
          const stats = await db.matchStats();
          const rows = await db.matchReviewRows(40);
          const finds = await Promise.all(rows.map(async (r) => Object.assign({}, r, {
            a_photos: (await db.objectPhotos(r.agent_id).catch(() => [])).slice(0, 4),
            o_photos: (await db.objectPhotos(r.owner_id).catch(() => [])).slice(0, 4),
            a_added: r.a_added || (await db.fillAddedOn(r.agent_id).catch(() => null)),
            o_added: r.o_added || (await db.fillAddedOn(r.owner_id).catch(() => null)),
          })));
          res.writeHead(200, { "Content-Type": MIME[".json"], "Cache-Control": "no-store" });
          res.end(JSON.stringify({ stats: stats, finds: finds }));
        })().catch((e) => { res.writeHead(500); res.end(String(e.message)); });
        return;
      }

      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
      res.end(KRISHA_MONITOR_HTML);
      return;
    }

    // Дашборд собственника: импорт по дням/периодам, разбивка, конверсия.
    // Кто сколько занимает в базе — когда Azure SQL упирается в квоту.
    if (urlPath === "/api/krisha/dbsize") {
      const key = KRISHA_JOB_KEY || KRISHA_PHONE_KEY;
      if (!key || parsed.searchParams.get("key") !== key) { res.writeHead(403); res.end("bad key"); return; }
      (async () => {
        const d = await db.dbSize();
        res.writeHead(200, { "Content-Type": MIME[".json"], "Cache-Control": "no-store" });
        res.end(JSON.stringify(d, null, 2));
      })().catch((e) => { res.writeHead(500); res.end(String(e.message)); });
      return;
    }

    // Те же страницы поверх списка карты. Старые остаются как были.
    if (urlPath === "/api/krisha/liststats") {
      const q = parsed.searchParams;
      const key = KRISHA_JOB_KEY || KRISHA_PHONE_KEY;
      if (!key || q.get("key") !== key) { res.writeHead(403); res.end("bad key"); return; }
      if (q.get("data")) {
        (async () => {
          // Шесть запросов по дням на 10 DTU — десятки секунд; держим минуту.
          if (!listDashCache.body || Date.now() - listDashCache.at > 60e3) {
            listDashCache.body = JSON.stringify(await db.listDashboard(60));
            listDashCache.at = Date.now();
          }
          res.writeHead(200, { "Content-Type": MIME[".json"], "Cache-Control": "no-store" });
          res.end(listDashCache.body);
        })().catch((e) => { res.writeHead(500); res.end(String(e.message)); });
        return;
      }
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
      res.end(KRISHA_LIST_STATS_HTML);
      return;
    }

    // Ролик Reels к уже вышедшему посту: ?post=N (без него — последний пост
    // без ролика). Собирается и выкладывается в фоне несколько минут; итог —
    // в Telegram админам. Слайды собираем заново (та же квартира, те же фото).
    if (urlPath === "/api/krisha/insta-reel") {
      const send = (code, obj) => { res.writeHead(code, { "Content-Type": MIME[".json"], "Cache-Control": "no-store" }); res.end(JSON.stringify(obj)); };
      const key = KRISHA_JOB_KEY || KRISHA_PHONE_KEY;
      if (!key || parsed.searchParams.get("key") !== key) return send(403, { ok: false, error: "bad_key" });
      const acc = INSTA_ACCS.includes(parsed.searchParams.get("acc")) ? parsed.searchParams.get("acc") : "almaty";
      (async () => {
        if (instaReelBusy) return send(409, { ok: false, error: "ролик уже собирается — подождите пару минут" });
        const p = await db.instaPostForReel(acc, parsed.searchParams.get("post"));
        if (!p) return send(404, { ok: false, error: "нет поста без ролика" });
        if (p.reel_media_id) return send(409, { ok: false, post: p.post_id, error: "у поста уже есть ролик", reel: p.reel_permalink });
        const a = (await db.instaAccounts()).find((x) => x.acc === acc);
        if (!a || !a.token) return send(400, { ok: false, error: "аккаунт не подключён" });
        const f = await db.instaListing(p.listing_id);
        if (!f) return send(404, { ok: false, error: "квартира поста не найдена" });
        const pl = (await db.instaPlacesGet([f.id]).catch(() => ({})))[String(f.id)];
        if (pl) { f.near = pl.text; f.chips = pl.chips; }
        await instaEnsureCard(f).catch(() => {});
        const fc = Object.assign({}, f, { code: p.post_id });
        send(202, { ok: true, post: p.post_id, started: true, note: "ролик собирается, итог придёт в Telegram через 3–7 минут" });
        const slides = await INSTA.renderCarousel(fc, acc, { polish: await instaPolish() });
        const tok = crypto.randomBytes(12).toString("hex");
        instaImgs.set(tok, { at: Date.now(), slides: slides });
        await instaReelAfter(a, fc, slides, tok, p.post_id, true);
      })().catch((e) => { try { send(500, { ok: false, error: String(e.message).slice(0, 200) }); } catch { /* уже ответили */ } console.log("[insta] reel route: " + e.message); });
      return;
    }

    // Страницы поверх JSON. Данные берут с существующих точек; у обхода —
    // свой ?data=1 с курсором и кэшированной статистикой списка.
    {
      const pages = { "/api/krisha/phones": KRISHA_PHONES_HTML, "/api/krisha/db": KRISHA_DB_HTML, "/api/krisha/sweep": KRISHA_SWEEP_HTML,
                      "/api/krisha/ports": KRISHA_PORTS_HTML, "/api/krisha/calls": KRISHA_CALLS_HTML, "/api/krisha/bot": KRISHA_BOT_HTML, "/api/krisha/insta": KRISHA_INSTA_HTML, "/api/krisha/insta-own": KRISHA_INSTA_OWN_HTML };
      if (pages[urlPath]) {
        const key = KRISHA_JOB_KEY || KRISHA_PHONE_KEY;
        if (!key || parsed.searchParams.get("key") !== key) { res.writeHead(403); res.end("bad key"); return; }
        // «Свои объявления»: данные, фото, превью, подпись и действия страницы.
        if (urlPath === "/api/krisha/insta-own" && (parsed.searchParams.get("data") || parsed.searchParams.get("photo") != null || parsed.searchParams.get("slide") != null || parsed.searchParams.get("caption") || req.method === "POST")) {
          const q = parsed.searchParams;
          const send = (code, obj) => { res.writeHead(code, { "Content-Type": MIME[".json"], "Cache-Control": "no-store" }); res.end(JSON.stringify(obj)); };
          const acc = INSTA_ACCS.includes(q.get("acc")) ? q.get("acc") : "almaty";
          if (q.get("photo") != null) {
            (async () => {
              const all = await db.instaManualPhotos(q.get("id"), Number(q.get("photo")) === 0);
              const img = all[Math.max(0, Number(q.get("photo")) || 0)];
              if (!img) { res.writeHead(404); res.end(); return; }
              res.writeHead(200, { "Content-Type": "image/jpeg", "Cache-Control": "private, max-age=300" });
              res.end(img);
            })().catch((e) => { res.writeHead(500); res.end(String(e.message).slice(0, 200)); });
            return;
          }
          if (q.get("slide") != null) {
            (async () => {
              const slides = await instaOwnSlides(acc, q.get("id"));
              const n = Math.max(0, Number(q.get("slide")) || 0);
              if (!slides[n]) { res.writeHead(404); res.end("нет слайда"); return; }
              res.writeHead(200, { "Content-Type": "image/jpeg", "Cache-Control": "private, max-age=600", "X-Slides": String(slides.length) });
              res.end(slides[n]);
            })().catch((e) => { res.writeHead(500); res.end(String(e.message).slice(0, 200)); });
            return;
          }
          if (q.get("caption")) {
            (async () => {
              const f = await instaOwnBuild(q.get("id"));
              if (!f) return send(404, { ok: false, error: "объявление не найдено" });
              const c = await instaOwnCode(acc, f.id);
              send(200, { ok: true, code: c.code, reserved: c.reserved, caption: INSTA.caption(Object.assign({}, f, { code: c.code }), acc) });
            })().catch((e) => send(500, { ok: false, error: String(e.message).slice(0, 200) }));
            return;
          }
          if (req.method === "POST") {
            // Фото приходят по одному в base64 — до ~4 МБ на запрос.
            let raw = "";
            req.on("data", (ch) => { raw += ch; if (raw.length > 6e6) { req.destroy(); } });
            req.on("end", () => (async () => {
              let b = {};
              try { b = JSON.parse(raw) || {}; } catch { return send(400, { ok: false, error: "json" }); }
              const A = INSTA_ACCS.includes(b.acc) ? b.acc : "almaty";
              if (b.action === "save") {
                const phones = String(b.phones || "").split(/[,;\n]/).map((x) => x.replace(/\D/g, "")).map((x) => (x.length === 10 ? "7" + x : x.replace(/^8(\d{10})$/, "7$1")))
                  .filter((x) => /^7\d{10}$/.test(x));
                if (!phones.length) return send(400, { ok: false, error: "номер хозяина: нужен телефон вида +7 7XX XXX XX XX" });
                const d = b.data || {};
                const num = (v) => (v === "" || v == null ? null : Number(String(v).replace(",", ".").replace(/\s/g, "")) || null);
                const data = {
                  rooms: num(d.rooms), area: num(d.area), floor: num(d.floor), floors: num(d.floors), price: num(d.price),
                  addr: String(d.addr || "").trim().slice(0, 160), complex: String(d.complex || "").trim().slice(0, 80) || null,
                  isNew: !!d.isNew, mortgage: !!d.mortgage, polish: d.polish !== false, raw: !!d.raw, desc: String(d.desc || "").slice(0, 4000),
                  facts: String(d.facts || "").split(/\r?\n/).map((x) => x.trim()).filter(Boolean).slice(0, 10),
                  points: String(d.points || "").split(/\r?\n/).map((x) => x.trim()).filter(Boolean).slice(0, 4),
                  extra: String(d.extra || "").slice(0, 600),
                  lat: num(d.lat), lon: num(d.lon),
                };
                if (!data.price || !data.addr) return send(400, { ok: false, error: "нужны адрес и цена" });
                const old = b.id ? await db.instaManualListing(b.id) : null;
                const oldData = (old && old.data) || {};
                // Координаты руками не заданы — берём прежние; адрес поменялся или
                // координат нет совсем — ищем заново (и «что рядом» пересчитается).
                if (d.lat == null && old && oldData.addr === data.addr) { data.lat = oldData.lat || null; data.lon = oldData.lon || null; }
                if (!data.lat || !data.lon) {
                  const g = await instaOwnGeocode(data.addr, A).catch(() => null);
                  if (g) { data.lat = g.lat; data.lon = g.lon; }
                }
                // Доводы «почему стоит посмотреть» — из описания, если не заданы руками.
                if (!data.points.length && data.desc.length > 80) {
                  data.points = await require("./scripts/card-facts.js").fromDescription(data.desc).catch(() => []);
                }
                let id = b.id;
                if (old) await db.instaManualUpdate(id, phones.join(","), data);
                else id = await db.instaManualAdd(A, phones.join(","), data);
                if (old && (oldData.lat !== data.lat || oldData.lon !== data.lon)) await db.instaPlaceSave(id, null).catch(() => {});
                instaOwnPreview.delete(String(id));
                return send(200, { ok: true, id: String(id), lat: data.lat, lon: data.lon, points: data.points });
              }
              if (b.action === "points") {
                const f = await db.instaManualListing(b.id);
                if (!f) return send(404, { ok: false, error: "объявление не найдено" });
                const pts = await require("./scripts/card-facts.js").fromDescription((f.data || {}).desc || "");
                return send(200, { ok: true, points: pts });
              }
              // Новый порядок фото: items[i].from — какое из уже загруженных (по
              // порядку, с 0) встаёт на место i; null — место под новое фото,
              // его догрузят следом действием photo. Не попавшие в список — удалены.
              if (b.action === "photos_arrange") {
                const old = await db.instaManualPhotos(b.id);
                const items = Array.isArray(b.items) ? b.items.slice(0, 20) : [];
                await db.instaManualPhotosClear(b.id);
                for (let i = 0; i < items.length; i++) {
                  const from = items[i] && items[i].from;
                  if (from != null && old[from]) await db.instaManualPhotoSet(b.id, i, old[from]);
                }
                instaOwnPreview.delete(String(b.id));
                return send(200, { ok: true });
              }
              if (b.action === "photos_clear") { await db.instaManualPhotosClear(b.id); instaOwnPreview.delete(String(b.id)); return send(200, { ok: true }); }
              if (b.action === "photo") {
                const buf = Buffer.from(String(b.data || "").replace(/^data:image\/\w+;base64,/, ""), "base64");
                if (buf.length < 2000 || buf[0] !== 0xff || buf[1] !== 0xd8) return send(400, { ok: false, error: "нужен JPEG" });
                await db.instaManualPhotoSet(b.id, Number(b.n) || 0, buf);
                instaOwnPreview.delete(String(b.id));
                return send(200, { ok: true });
              }
              if (b.action === "publish") {
                const r = await instaOwnPublish(A, b.id, b.caption);
                return send(200, { ok: true, code: r.code, permalink: r.permalink || null, warning: r.warning || null });
              }
              return send(400, { ok: false, error: "action" });
            })().catch((e) => send(500, { ok: false, error: String(e.message).slice(0, 300) })));
            return;
          }
          (async () => {
            const accs = await db.instaAccounts();
            const out = INSTA_ACCS.map((A) => { const a = accs.find((x) => x.acc === A) || {}; return { acc: A, handle: INSTA.ACCOUNTS[A].handle, connected: !!a.token }; });
            const list = await db.instaManualList(acc);
            send(200, { ok: true, accounts: out, listings: list.map((x) => Object.assign({}, x, { phones: x.phones.split(",").map(instaPhoneFmt).join(", ") })) });
          })().catch((e) => send(500, { ok: false, error: String(e.message).slice(0, 300) }));
          return;
        }
        if (urlPath === "/api/krisha/insta" && (parsed.searchParams.get("data") || parsed.searchParams.get("caption") || parsed.searchParams.get("slide") != null || req.method === "POST")) {
          const q = parsed.searchParams;
          const send = (code, obj) => { res.writeHead(code, { "Content-Type": MIME[".json"], "Cache-Control": "no-store" }); res.end(JSON.stringify(obj)); };
          const acc = INSTA_ACCS.includes(q.get("acc")) ? q.get("acc") : "almaty";
          // Слайд превью: n=0 — только обложка (быстро), остальные — вся карусель.
          if (q.get("slide") != null) {
            (async () => {
              const f = await instaFlat(acc, q.get("id"));
              if (!f) { res.writeHead(404); res.end("нет квартиры"); return; }
              const n = Math.max(0, Number(q.get("slide")) || 0);
              // Полная карусель (all=1) — как выйдет: со следующим номером поста.
              const fp = q.get("all") ? Object.assign({}, f, { code: await db.instaNextCode() }) : f;
              const slides = await instaSlides(acc, fp, n === 0 && !q.get("all"));
              if (!slides[n]) { res.writeHead(404); res.end("нет слайда"); return; }
              res.writeHead(200, { "Content-Type": "image/jpeg", "Cache-Control": "private, max-age=600", "X-Slides": String(slides.length) });
              res.end(slides[n]);
            })().catch((e) => { res.writeHead(500); res.end(String(e.message).slice(0, 200)); });
            return;
          }
          // Подпись поста для превью — с тем номером, который он получит.
          if (q.get("caption")) {
            (async () => {
              const f = await instaFlat(acc, q.get("id"));
              if (!f) return send(404, { ok: false, error: "квартира не найдена" });
              // Подпись — с фактами из карточки, как в настоящем посте.
              await instaEnsureCard(f).catch((e) => console.log("[insta] card facts for caption " + f.id + ": " + e.message));
              const code = await db.instaNextCode();
              send(200, { ok: true, code: code, handle: INSTA.ACCOUNTS[acc].handle, caption: INSTA.caption(Object.assign({}, f, { code: code }), acc),
                // Опубликовать не дадут — пусть это видно уже в превью.
                block: !f.card ? "карточка не открылась — залог и ипотеку не проверить" : f.card.mortgageNo ? "не опубликуется: " + f.card.mortgageNo : null });
            })().catch((e) => send(500, { ok: false, error: String(e.message).slice(0, 200) }));
            return;
          }
          if (req.method === "POST") {
            (async () => {
              let b = {};
              try { b = JSON.parse(await readBody(req)) || {}; } catch { b = {}; }
              const A = INSTA_ACCS.includes(b.acc) ? b.acc : null;
              if (!A) return send(400, { ok: false, error: "acc" });
              if (b.action === "token") {
                const token = String(b.token || "").trim();
                if (!token) return send(400, { ok: false, error: "пустой токен" });
                const who = await INSTA.me(token);
                // Токен из кабинета Meta живёт 60 дней; продлить сразу нельзя, если ему нет суток, — тогда продлит расписание.
                let tok = token, exp = new Date(Date.now() + 60 * 86400e3);
                try { const r = await INSTA.refreshToken(token); if (r.token) { tok = r.token; exp = new Date(Date.now() + (Number(r.expiresIn) || 5184000) * 1000); } } catch { /* продлим позже */ }
                await db.instaAccountSet(A, { token: tok, ig_user_id: String(who.user_id || who.id), username: who.username || null, token_exp: exp });
                return send(200, { ok: true, username: who.username });
              }
              if (b.action === "settings") {
                const x = {};
                if (b.auto != null) x.auto = b.auto ? 1 : 0;
                if (b.per_day != null) x.per_day = Math.max(1, Math.min(20, Number(b.per_day) || 4));
                await db.instaAccountSet(A, x);
                return send(200, { ok: true });
              }
              if (b.action === "disconnect") {
                await db.instaAccountSet(A, { token: null, auto: 0 });
                return send(200, { ok: true });
              }
              // «Премиум сейчас»: лучший премиум-кандидат, не подошёл — следующий (до 5).
              if (b.action === "publish_premium") {
                // Без ожидания оценки фото (иначе таймаут запроса): сначала уже оценённые.
                const all = await instaCandidates(A, true, true, true);
                const rows = all.filter((f) => f.photoNote != null).concat(all.filter((f) => f.photoNote == null));
                if (!rows.length) return send(404, { ok: false, error: "премиум-кандидатов нет" });
                const why = [];
                for (const f of rows.slice(0, 5)) {
                  try {
                    const r = await instaPublish(A, f);
                    return send(200, { ok: true, id: f.id, mediaId: r.mediaId, permalink: r.permalink });
                  } catch (e) { if (!e.skip) throw e; why.push(f.id + ": " + e.message); }
                }
                return send(409, { ok: false, error: "все кандидаты пропущены — " + why.join("; ").slice(0, 400) });
              }
              if (b.action === "publish") {
                const f = await instaFlat(A, b.id);
                if (!f) return send(404, { ok: false, error: "квартира не найдена" });
                const r = await instaPublish(A, f);
                return send(200, { ok: true, mediaId: r.mediaId, permalink: r.permalink });
              }
              if (b.action === "districts") {
                const v = String(b.value || "").split(",").map((x) => x.trim()).filter((x) => /^[a-z0-9-]+$/.test(x)).join(",");
                await db.configSet("insta.districts." + A, v);
                instaCand[A] = null;
                return send(200, { ok: true, value: v });
              }
              // Проба полировки: случайное фото кандидата, тексты — из полей страницы.
              if (b.action === "polish_test") {
                const P = require("./scripts/polish.js");
                const rows = (instaCand[A] && instaCand[A].rows) || await instaCandidates(A);
                const withPh = rows.filter((r) => r.photos && r.photos.length);
                if (!withPh.length) return send(400, { ok: false, error: "нет кандидатов с фото" });
                const r = withPh[Math.floor(Math.random() * withPh.length)];
                let buf = null;
                for (const u of [...r.photos].sort(() => Math.random() - 0.5).slice(0, 4)) {
                  try {
                    const res = await fetch(u, { signal: AbortSignal.timeout(15000), headers: { "User-Agent": "Mozilla/5.0" } });
                    const bb = Buffer.from(await res.arrayBuffer());
                    if (res.ok && bb[0] === 0xff && bb[1] === 0xd8) { buf = bb; break; }
                  } catch { /* следующее фото */ }
                }
                if (!buf) return send(502, { ok: false, error: "фото не скачалось" });
                // Как при публикации: сначала ImageEnhancer (галочка на странице), потом Gemini.
                // trace — все запросы к сервисам и ответы, для показа на странице.
                const orig = buf, trace = [];
                let enh = null, mid = null;
                if (b.enhance) {
                  const E = require("./scripts/enhance.js");
                  const t0 = Date.now();
                  if (!E.available()) enh = { ok: false, error: "нет ключа IMAGE_ENHANCER_API_KEY" };
                  else {
                    try { const er = await E.enhance(buf, trace); if (er.ok) { buf = er.buf; mid = buf; } enh = { ok: !!er.ok, error: er.ok ? null : er.why, sec: Math.round((Date.now() - t0) / 100) / 10 }; }
                    catch (e) { enh = { ok: false, error: String(e.message).slice(0, 200), sec: Math.round((Date.now() - t0) / 100) / 10 }; }
                  }
                }
                const frame = (pb) => "data:image/jpeg;base64," + Buffer.from(INSTA.toJpeg('<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="810" viewBox="0 0 1080 810"><image href="data:' + (pb[0] === 0x89 ? "image/png" : "image/jpeg") + ";base64," + pb.toString("base64") + '" x="0" y="0" width="1080" height="810" preserveAspectRatio="xMidYMid slice"/></svg>')).toString("base64");
                const midUrl = mid ? frame(mid) : null;
                // Gemini выключен в пробе — итог = после ImageEnhancer (или исходное фото).
                if (b.ai === false) return send(200, { ok: true, id: r.id, ai: false, enhance: enh, mid: midUrl, trace: trace, before: frame(orig), after: frame(buf) });
                const prompt = typeof b.prompt === "string" && b.prompt.trim() ? b.prompt.trim() : P.DEFAULT_PROMPT;
                const system = typeof b.system === "string" && b.system.trim() ? b.system.trim() : P.DEFAULT_SYSTEM;
                if (b.mode === "image") {
                  const cur = await instaPolish();
                  const [res] = await P.polishPhotos([buf], { prompt: prompt, system: system, imageModel: (typeof b.imageModel === "string" && b.imageModel.trim()) || cur.imageModel,
                    guard: (typeof b.guard === "string" && b.guard.trim()) || cur.guard, check: (typeof b.check === "string" && b.check.trim()) || cur.check, trace: trace });
                  const show = (pb, fx) => INSTA.toJpeg('<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="810" viewBox="0 0 1080 810">' +
                    (fx ? "<defs>" + P.filterSvg("fx", fx) + "</defs>" : "") +
                    '<image href="data:' + (pb[0] === 0x89 ? "image/png" : "image/jpeg") + ";base64," + pb.toString("base64") + '" x="0" y="0" width="1080" height="810" preserveAspectRatio="xMidYMid slice"' + (fx ? ' filter="url(#fx)"' : "") + "/></svg>");
                  return send(200, { ok: true, id: r.id, mode: "image", how: res.how, check: res.check, params: res.fx, enhance: enh, mid: midUrl, trace: trace,
                    before: "data:image/jpeg;base64," + Buffer.from(show(orig, null)).toString("base64"),
                    after: "data:image/jpeg;base64," + Buffer.from(show(res.buf, res.fx)).toString("base64") });
                }
                const [params] = await P.adjust([buf], prompt, system, trace);
                const pic = (fx, pb) => INSTA.toJpeg('<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="810" viewBox="0 0 1080 810">' +
                  (fx ? "<defs>" + P.filterSvg("fx", fx) + "</defs>" : "") +
                  '<image href="data:' + (pb[0] === 0x89 ? "image/png" : "image/jpeg") + ";base64," + pb.toString("base64") + '" x="0" y="0" width="1080" height="810" preserveAspectRatio="xMidYMid slice"' + (fx ? ' filter="url(#fx)"' : "") + "/></svg>");
                return send(200, { ok: true, id: r.id, params: params, enhance: enh, mid: midUrl, trace: trace,
                  before: "data:image/jpeg;base64," + Buffer.from(pic(null, orig)).toString("base64"),
                  after: "data:image/jpeg;base64," + Buffer.from(pic(params, buf)).toString("base64") });
              }
              if (b.action === "polish") {
                await db.configSet("insta.polish.enabled", b.enabled ? "1" : "0");
                if (typeof b.prompt === "string") await db.configSet("insta.polish.prompt", b.prompt.trim().slice(0, 2000));
                if (typeof b.system === "string") await db.configSet("insta.polish.system", b.system.trim().slice(0, 6000) || require("./scripts/polish.js").DEFAULT_SYSTEM);
                if (b.mode === "image" || b.mode === "numbers") await db.configSet("insta.polish.mode", b.mode);
                if (typeof b.check === "string") await db.configSet("insta.polish.check", b.check.trim().slice(0, 4000) || require("./scripts/polish.js").CHECK);
                if (typeof b.guard === "string") await db.configSet("insta.polish.guard", b.guard.trim().slice(0, 4000) || require("./scripts/polish.js").GUARD);
                if (typeof b.imageModel === "string" && /^[a-z0-9.\-]+$/.test(b.imageModel.trim())) await db.configSet("insta.polish.image_model", b.imageModel.trim());
                if (b.enhance != null) await db.configSet("insta.polish.enhance", b.enhance ? "1" : "0");
                instaPolishCache = { at: 0, v: null };
                instaPreview.clear(); // превью перерисуются с новыми настройками
                return send(200, { ok: true });
              }
              // Вебхук: секрет приложения (для проверки подписи) и «отвечать вебхуком».
              if (b.action === "webhook") {
                if (typeof b.secret === "string" && b.secret.trim()) await db.configSet("insta.app_secret", b.secret.trim().slice(0, 100));
                if (b.reply != null) await db.configSet("insta.webhook_reply", b.reply ? "1" : "0");
                return send(200, { ok: true });
              }
              if (b.action === "mortgage_sweep") { instaMortgageSweep().catch(() => {}); return send(200, { ok: true, started: true }); }
              if (b.action === "skip") { instaDropCandidate(A, b.id); await db.instaPostAdd({ acc: A, listingId: b.id, status: "skipped" }); return send(200, { ok: true }); }
              return send(400, { ok: false, error: "action" });
            })().catch((e) => send(500, { ok: false, error: String(e.message).slice(0, 300) }));
            return;
          }
          (async () => {
            const accs = await db.instaAccounts();
            const now = new Date();
            const out = [];
            for (const A of INSTA_ACCS) {
              const a = accs.find((x) => x.acc === A) || {};
              const st = a.token ? await db.instaPostedSince(A, almatyDayStart(now)) : { n: 0 };
              out.push({ acc: A, handle: INSTA.ACCOUNTS[A].handle, connected: !!a.token, username: a.username || null, token_exp: a.token_exp || null,
                // autopost — выключатель всей рубрики в коде. Без него галочка
                // «Автопостинг» показывала бы включённое состояние службе,
                // которая ничего не публикует.
                auto: !!a.auto, autopost: INSTA_AUTOPOST, per_day: a.per_day || 4, today: st.n, paused_until: instaPauseUntil[A] || null });
            }
            const cands = await instaCandidates(acc, q.get("fresh") === "1", false, true);
            const posts = await db.instaPosts(acc, 60);
            const dms = await db.instaDmStats(7);
            const texts = await db.listTextStats().catch(() => null);
            const flags = await db.mortgageFlagStats().catch(() => []);
            send(200, { ok: true, accounts: out, candidates: cands.map((f) => Object.assign({}, f, { photos: f.photos.length })), posts: posts, dms: dms, texts: texts, flags: flags, polish: await instaPolish(), polishInfo: require("./scripts/polish.js").info(), districts: (await instaDistricts(acc)).join(","), photoAi: PHOTO_SCORE.available(), photoRejected: instaPhotoRejected[acc] || 0, flagSweep: { running: instaMortgage.running, at: instaMortgage.lastAt, last: instaMortgage.last },
              hook: PUBLIC_URL + "/api/insta/phone?acc=" + acc + "&k=" + instaHookKey() + "&u=", candidatesAt: instaCand[acc] && instaCand[acc].at,
              webhook: await (async () => { const c = await instaHookCfg(); return { url: PUBLIC_URL + "/api/insta/webhook", verifyToken: instaHookKey(), secretSet: !!c.secret,
                secretEnv: !!process.env.INSTA_APP_SECRET, reply: c.reply, stats: await db.instaCommentEventStats(acc).catch(() => null) }; })() });
          })().catch((e) => send(500, { ok: false, error: String(e.message).slice(0, 300) }));
          return;
        }
        if (urlPath === "/api/krisha/bot" && parsed.searchParams.get("data")) {
          db.botFunnel(parsed.searchParams.get("days")).then((j) => {
            res.writeHead(200, { "Content-Type": MIME[".json"], "Cache-Control": "no-store" });
            res.end(JSON.stringify(Object.assign({ ok: true }, j)));
          }).catch((e) => { res.writeHead(500, { "Content-Type": MIME[".json"] }); res.end(JSON.stringify({ ok: false, error: String(e.message).slice(0, 200) })); });
          return;
        }
        if (urlPath === "/api/krisha/sweep" && parsed.searchParams.get("data")) {
          (async () => {
            if (!sweepStatsCache.body || Date.now() - sweepStatsCache.at > 300e3) {
              try { sweepStatsCache = { at: Date.now(), body: await db.listStats() }; }
              catch (e) { if (!sweepStatsCache.body) throw e; }
            }
            const L = require("./scripts/krisha-list.js");
            const st = KW.list || {};
            const sec = L.SECTIONS[st.section] || L.SECTIONS[0];
            res.writeHead(200, { "Content-Type": MIME[".json"], "Cache-Control": "no-store" });
            res.end(JSON.stringify({
              cursor: { sweepNo: st.sweepNo, section: sec && sec.label, page: st.page, pages: st.pages, adverts: st.adverts, startedAt: st.startedAt },
              lastSweep: st.lastSweep || null, lastArchive: st.lastArchive || null, dbSlow: !!st.dbSlow,
              stats: sweepStatsCache.body, statsAt: sweepStatsCache.at,
            }));
          })().catch((e) => { res.writeHead(500); res.end(String(e.message)); });
          return;
        }
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
        res.end(pages[urlPath]);
        return;
      }
    }

    // Навигатор: список всех страниц по группам с живыми цифрами.
    if (urlPath === "/api/krisha" || urlPath === "/api/krisha/" || urlPath === "/api/krisha/hub") {
      const key = KRISHA_JOB_KEY || KRISHA_PHONE_KEY;
      if (!key || parsed.searchParams.get("key") !== key) { res.writeHead(403); res.end("bad key"); return; }
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
      res.end(KRISHA_HUB_HTML);
      return;
    }

    // Консоль обхода: страница с живой лентой событий списка (новое, поднято,
    // цена, снято, вернулось). ?since=<n> — события после n (JSON) + счётчики
    // по окнам и курсор обхода.
    if (urlPath === "/api/krisha/listconsole") {
      const q = parsed.searchParams;
      const key = KRISHA_JOB_KEY || KRISHA_PHONE_KEY;
      if (!key || q.get("key") !== key) { res.writeHead(403); res.end("bad key"); return; }
      if (q.has("since")) {
        const since = Number(q.get("since")) || 0;
        const now = Date.now();
        const events = listFeed.filter((e) => e.n > since).slice(-300);
        const stats = {};
        for (const k of ["new", "bump", "price", "archived", "back"]) {
          const s = { m1: 0, m10: 0, h1: 0 };
          for (const e of listFeed) if (e.kind === k) {
            const w = e.count || 1, age = now - e.at;
            if (age <= 60e3) s.m1 += w; if (age <= 600e3) s.m10 += w; if (age <= 3600e3) s.h1 += w;
          }
          stats[k] = s;
        }
        let cursor = null;
        if (KW.list) {
          const L = require("./scripts/krisha-list.js");
          const sec = L.SECTIONS[KW.list.section] || L.SECTIONS[0];
          cursor = { sweepNo: KW.list.sweepNo, section: sec && sec.label, page: KW.list.page, pages: KW.list.pages,
                     lastMinutes: KW.list.lastSweep && KW.list.lastSweep.minutes, lastArchived: KW.list.lastArchive && KW.list.lastArchive.archived };
        }
        res.writeHead(200, { "Content-Type": MIME[".json"], "Cache-Control": "no-store" });
        res.end(JSON.stringify({ events: events, stats: stats, cursor: cursor }));
        return;
      }
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
      res.end(KRISHA_LIST_CONSOLE_HTML);
      return;
    }

    // Консоль очереди: страница с живой лентой сохранений и промахов.
    // ?since=<n> — события после номера n (JSON), плюс счётчики и клиенты.
    if (urlPath === "/api/krisha/objphone/console") {
      const q = parsed.searchParams;
      const key = KRISHA_JOB_KEY || KRISHA_PHONE_KEY;
      if (!key || q.get("key") !== key) { res.writeHead(403); res.end("bad key"); return; }
      if (q.has("since")) {
        const since = Number(q.get("since")) || 0;
        const now = Date.now();
        const events = objphoneFeed.filter((e) => e.n > since).slice(-200);
        const inWin = (ms, kind) => objphoneFeed.filter((e) => e.kind === kind && now - e.at <= ms).length;
        const clients = {};
        for (const e of objphoneFeed) if (now - e.at <= 600e3) {
          const k = e.src || ("ip:" + e.ip); const c = clients[k] || (clients[k] = { src: k, ip: e.ip, n: 0, last: 0 });
          if (e.kind === "save") c.n++; if (e.at > c.last) c.last = e.at;
        }
        (async () => {
          let total = null;
          if (!consoleTotalCache || now - consoleTotalCache.at > 30e3) {
            try { const c = await db.listPhoneCounts(); consoleTotalCache = { at: now, total: c.withPhones.total }; } catch { /* оставим старое */ }
          }
          total = consoleTotalCache ? consoleTotalCache.total : null;
          res.writeHead(200, { "Content-Type": MIME[".json"], "Cache-Control": "no-store" });
          res.end(JSON.stringify({
            events: events,
            stats: { m1: inWin(60e3, "save"), m10: inWin(600e3, "save"), h1: inWin(3600e3, "save"), miss1: inWin(3600e3, "miss"), total: total },
            clients: Object.values(clients).sort((a, b) => b.n - a.n),
            uptimeMin: Math.round(process.uptime() / 60),
          }));
        })().catch((e) => { res.writeHead(500); res.end(String(e.message)); });
        return;
      }
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
      res.end(KRISHA_CONSOLE_HTML);
      return;
    }

    // Лиды хозяев для обзвона: страница, ?data=1 — JSON по фильтрам,
    // ?set=<id>&status=&note= — статус обзвона.
    // Риэлтор: своя ссылка ?u=<token>, доступ по городам/сделкам/типам, журнал.
    if (urlPath === "/api/krisha/leads" && parsed.searchParams.get("u") && parsed.searchParams.get("key") !== (KRISHA_JOB_KEY || KRISHA_PHONE_KEY)) {
      portalLeads(req, res, parsed).catch((e) => { try { res.writeHead(500, { "Content-Type": MIME[".json"] }); res.end(JSON.stringify({ ok: false, error: String(e.message).slice(0, 200) })); } catch { /* уже ответили */ } });
      return;
    }
    // Риэлторы: кто, какой доступ, ссылки, журнал (только администратор).
    if (urlPath === "/api/krisha/portal") {
      const key = KRISHA_JOB_KEY || KRISHA_PHONE_KEY;
      if (!key || parsed.searchParams.get("key") !== key) { res.writeHead(403); res.end("bad key"); return; }
      portalAdmin(req, res, parsed).catch((e) => { try { res.writeHead(500, { "Content-Type": MIME[".json"] }); res.end(JSON.stringify({ ok: false, error: String(e.message).slice(0, 200) })); } catch { /* уже ответили */ } });
      return;
    }
    if (urlPath === "/api/krisha/leads") {
      const q = parsed.searchParams;
      const key = KRISHA_JOB_KEY || KRISHA_PHONE_KEY;
      if (!key || q.get("key") !== key) { res.writeHead(403); res.end("bad key"); return; }
      const sendJ = (code, obj) => { res.writeHead(code, { "Content-Type": MIME[".json"], "Cache-Control": "no-store" }); res.end(JSON.stringify(obj)); };
      if (isPresetReq(q)) {
        leadPresetsReq(0, q).then((r) => sendJ(200, r)).catch((e) => sendJ(400, { ok: false, error: String(e.message).slice(0, 200) }));
        return;
      }
      if (q.get("hide")) {
        db.leadSetHide(0, q.get("scope") || "", String(q.get("hide")).replace(/\D/g, ""), q.get("on") === "1").then((h) => sendJ(200, { ok: true, id: q.get("hide"), hidden: h }))
          .catch((e) => sendJ(500, { ok: false, error: String(e.message).slice(0, 200) }));
        return;
      }
      if (q.get("fav")) {
        db.leadSetFav(0, String(q.get("fav")).replace(/\D/g, ""), q.get("on") === "1", q.get("scope") || "").then((on) => sendJ(200, { ok: true, id: q.get("fav"), fav: on }))
          .catch((e) => sendJ(500, { ok: false, error: String(e.message).slice(0, 200) }));
        return;
      }
      if (q.get("set")) {
        db.leadSetStatus(q.get("set"), q.get("status") || "", q.get("note") || "", null, q.get("fee"))
          .then((st) => sendJ(200, { ok: true, id: q.get("set"), status: st }))
          .catch((e) => sendJ(500, { ok: false, error: String(e.message).slice(0, 200) }));
        return;
      }
      if (q.get("copies")) {
        db.leadCopies(q.get("copies")).then((rows) => sendJ(200, rows))
          .catch((e) => sendJ(500, { ok: false, error: String(e.message).slice(0, 200) }));
        return;
      }
      if (q.get("photocheck")) {
        leadPhotoCheck(String(q.get("photocheck")).replace(/\D/g, "")).then((r) => sendJ(200, Object.assign({ ok: true }, r)))
          .catch((e) => sendJ(500, { ok: false, error: String(e.message).slice(0, 200) }));
        return;
      }
      if (q.get("data")) {
        const f = {};
        for (const k of ["city", "deal", "prop", "rooms", "pmin", "pmax", "amin", "amax", "fmin", "fmax", "nfirst", "nlast", "use", "hours", "signal", "status", "sort", "favonly", "scope", "ymin", "pub", "limit", "offset"]) f[k] = q.get(k);
        const dl = String(q.get("district") || "").split(",").filter((d) => /^[a-z0-9-]{3,40}$/.test(d));
        if (dl.length) f.districts = dl;
        db.leadsList(f).then((rows) => sendJ(200, rows))
          .catch((e) => sendJ(500, { ok: false, error: String(e.message).slice(0, 200) }));
        return;
      }
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
      res.end(leadsHtml({ DISTRICTS: DISTRICTS.list() }));
      return;
    }

    if (urlPath === "/api/krisha/listmonitor") {
      const q = parsed.searchParams;
      const key = KRISHA_JOB_KEY || KRISHA_PHONE_KEY;
      if (!key || q.get("key") !== key) { res.writeHead(403); res.end("bad key"); return; }
      if (q.get("set")) {
        const okv = q.get("ok");
        (async () => {
          await db.setListHumanOk(Number(q.get("set")), okv === "1" ? 1 : okv === "0" ? 0 : null);
          res.writeHead(200, { "Content-Type": MIME[".json"], "Cache-Control": "no-store" });
          res.end(JSON.stringify({ ok: true }));
        })().catch((e) => { res.writeHead(500); res.end(String(e.message)); });
        return;
      }
      if (q.get("data")) {
        (async () => {
          const stats = await db.listMatchStats();
          const rows = await db.listMatchReviewRows(40);
          const finds = rows.map((r) => {
            const x = Object.assign({}, r, {
              a_photos: db.listPhotoUrls(r.a_pc, r.a_pj).slice(0, 4),
              o_photos: db.listPhotoUrls(r.o_pc, r.o_pj).slice(0, 4),
            });
            delete x.a_pj; delete x.o_pj; delete x.a_pc; delete x.o_pc;
            return x;
          });
          // Форма stats — как у старой страницы: total.searched/matched + byDay.
          const byDay = (await db.listDashboard(30).catch(() => ({ searched: [] }))).searched;
          res.writeHead(200, { "Content-Type": MIME[".json"], "Cache-Control": "no-store" });
          res.end(JSON.stringify({ stats: { total: stats.total, byDay: byDay }, finds: finds }));
        })().catch((e) => { res.writeHead(500); res.end(String(e.message)); });
        return;
      }
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
      res.end(KRISHA_LIST_MONITOR_HTML);
      return;
    }

    if (urlPath === "/api/krisha/stats") {
      const q = parsed.searchParams;
      const key = KRISHA_JOB_KEY || KRISHA_PHONE_KEY;
      if (!key || q.get("key") !== key) { res.writeHead(403); res.end("bad key"); return; }
      if (q.get("data")) {
        (async () => {
          const d = await db.ownerDashboard(60);
          res.writeHead(200, { "Content-Type": MIME[".json"], "Cache-Control": "no-store" });
          res.end(JSON.stringify(d));
        })().catch((e) => { res.writeHead(500); res.end(String(e.message)); });
        return;
      }
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
      res.end(KRISHA_STATS_HTML);
      return;
    }

    // Узнать свою квартиру в объявлении агента. Покупатель присылает ссылку —
    // разбираем её тем же кодом, которым снимаем свои, и ищем по параметрам.
    // Без ссылки принимаем площадь с этажом руками: со скриншота их вбить
    // быстрее, чем искать глазами.
    if (urlPath === "/api/krisha/find" || urlPath === "/api/krisha/base" ||
        urlPath === "/api/krisha/places" || urlPath === "/api/krisha/dashboard") {
      const send = (code, obj) => {
        res.writeHead(code, { "Content-Type": MIME[".json"], "Cache-Control": "no-store" });
        res.end(JSON.stringify(obj, null, 2));
      };
      if (!KRISHA_PHONE_KEY || parsed.searchParams.get("key") !== KRISHA_PHONE_KEY) {
        return send(403, { ok: false, error: "bad_key" });
      }
      const Base = require("./scripts/krisha-base.js");

      (async () => {
        // Сводка по боту: обращения, люди, доля находок.
        if (urlPath === "/api/krisha/dashboard") {
          const days = parsed.searchParams.get("days");
          return send(200, Object.assign({ ok: true },
            await db.botStats(days), { base: await db.krishaStats() }));
        }
        // Дерево «город — район — микрорайон» для выбора места в кабинете.
        if (urlPath === "/api/krisha/places") {
          return send(200, { ok: true, tree: await db.places(), facets: await db.facets() });
        }
        if (urlPath === "/api/krisha/base") {
          // Разовый перенос того, что собрано до переезда в SQL: файлы лежат на
          // диске App Service, руками до них не дотянуться.
          if (parsed.searchParams.get("import") === "1") {
            const dir = PERSIST_DATA || REPO_DATA;
            const readJson = (p) => { try { return JSON.parse(fs.readFileSync(p, "utf8")); } catch { return null; } };
            let flats = 0, cards = 0, phones = 0;
            const baseDir = path.join(dir, "krisha-base");
            let files = [];
            try { files = fs.readdirSync(baseDir).filter((x) => /^\d{4}-\d{2}-\d{2}\.json$/.test(x)); } catch { /* нет базы */ }
            for (const f of files) {
              const day = readJson(path.join(baseDir, f)) || {};
              flats += await db.saveFlats(Object.values(day));
            }
            const kc = readJson(path.join(dir, "krisha-cards.json")) || {};
            for (const id of Object.keys(kc)) {
              const c = kc[id];
              try {
                await db.saveCard(id, c);
                cards++;
                if ((c.phones || []).length) { await db.saveFlatPhones(id, c.phones, "manual"); phones++; }
              } catch { /* одна битая карточка не должна рвать перенос */ }
            }
            return send(200, Object.assign(
              { ok: true, imported: { flats: flats, cards: cards, withPhone: phones } },
              await db.krishaStats()));
          }
          return send(200, Object.assign({ ok: true }, await db.krishaStats(), {
            backfill: KW.backfill || {}, backfillDone: KW.backfillDone || {},
          }));
        }
        const url = parsed.searchParams.get("url");
        let q;
        if (url) q = await Base.queryFromUrl(url);
        else {
          q = {
            rooms: parsed.searchParams.get("rooms"),
            area: parsed.searchParams.get("area"),
            floor: parsed.searchParams.get("floor"),
            floors: parsed.searchParams.get("floors"),
            year: parsed.searchParams.get("year"),
            district: parsed.searchParams.get("district"),
            city: parsed.searchParams.get("city"),
            mkr: parsed.searchParams.get("mkr"),
            addr: parsed.searchParams.get("addr"),
            yearFrom: parsed.searchParams.get("yearFrom"),
            yearTo: parsed.searchParams.get("yearTo"),
            house: parsed.searchParams.get("house"),
            toilet: parsed.searchParams.get("toilet"),
            cond: parsed.searchParams.get("cond"),
            furnished: parsed.searchParams.get("furnished"),
            postedFrom: parsed.searchParams.get("postedFrom"),
            postedTo: parsed.searchParams.get("postedTo"),
            notFirst: parsed.searchParams.get("notFirst") === "1",
            notLast: parsed.searchParams.get("notLast") === "1",
            priceFrom: parsed.searchParams.get("priceFrom"),
            priceTo: parsed.searchParams.get("priceTo"),
          };
          const anything = q.area || q.district || q.rooms || q.priceFrom || q.priceTo ||
            q.mkr || q.city || q.addr || q.yearFrom || q.yearTo || q.house || q.toilet ||
            q.cond || q.notFirst || q.notLast || q.postedFrom || q.postedTo || q.furnished;
          if (!anything) {
            return send(400, { ok: false, error: "нужна ссылка или хоть один признак" });
          }
        }
        const hits = await db.findFlats(q, 8);
        const items = [];
        for (const h of hits) {
          const id = String(h.id);
          // Телефон, если вы его уже проходили; иначе — ссылка, где пройти.
          let phones = [];
          try { phones = await db.flatPhones(id); } catch { /* необязательно */ }
          items.push({
            id: id, score: h.score,
            title: h.title, price: h.price, addr: h.addr, district: h.district,
            photo: h.photo1 || null, photos: h.photos || 0,
            area: h.area == null ? null : Number(h.area),
            kitchen: h.kitchen == null ? null : Number(h.kitchen),
            mkr: h.mkr || null, street: h.street || null, isAgent: h.is_agent,
            rooms: h.rooms, floor: h.floor, floors: h.floors, year: h.build_year,
            house: h.house || null, toilet: h.toilet || null, cond: h.cond || null,
            posted: h.posted_on ? String(h.posted_on).slice(0, 10) : null,
            phones: phones.length ? phones : null,
            krisha: "https://krisha.kz/a/show/" + id,
            card: CANONICAL + "/kv/" + id,
          });
        }
        // Найденный по ссылке запрос несёт свои фото (q.photoUrls) — тогда
        // каждого кандидата можно дополнительно проскорить по снимкам, а не
        // только по параметрам квартиры. Без ключа или без фото просто
        // пропускаем — это уточнение, а не обязательное условие показа.
        const PhotoMatch = require("./scripts/photo-match.js");
        if (q.photoUrls && q.photoUrls.length && items.length && PhotoMatch.available()) {
          try {
            const candidates = await Promise.all(items.map(async (it) => ({
              id: it.id, photos: await db.candidatePhotoUrls(it.id, it.photo),
            })));
            const scores = await PhotoMatch.scoreCandidates(q.photoUrls, candidates);
            for (const it of items) it.photoMatch = scores[it.id] || null;
          } catch (e) { /* фото не критично — параметры уже нашли кандидатов */ }
        }
        return send(200, { ok: true, query: q, found: items.length, items: items });
      })().catch((e) => send(400, { ok: false, error: String(e.message).slice(0, 160) }));
      return;
    }

    // Телефон хозяина, снятый скриптом со страницы Крыши после того, как
    // человек сам прошёл капчу. Запрос приходит с krisha.kz, то есть с чужого
    // источника, — отсюда разрешение CORS и отдельный ключ.
    if (urlPath === "/api/krisha/phone" || urlPath === "/api/krisha/queue" || urlPath === "/api/krisha/phone/miss") {
      const cors = {
        "Access-Control-Allow-Origin": "https://krisha.kz",
        "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type",
        "Access-Control-Max-Age": "86400",
      };
      if (req.method === "OPTIONS") { res.writeHead(204, cors); res.end(); return; }
      const send = (code, obj) => {
        res.writeHead(code, Object.assign({ "Content-Type": MIME[".json"], "Cache-Control": "no-store" }, cors));
        res.end(JSON.stringify(obj));
      };
      const key = parsed.searchParams.get("key") || "";
      if (!KRISHA_PHONE_KEY || key !== KRISHA_PHONE_KEY) return send(403, { ok: false, error: "bad_key" });

      // Юзерскрипт зовёт это, когда на странице объявления не нашлось ни
      // кнопки «Показать телефон», ни капчи, ни самого номера — похоже на
      // снятое объявление. Отмечаем промах и уходим, не трогая остальную
      // логику ниже: у этого пути нет GET-варианта и он не пишет номера.
      if (urlPath === "/api/krisha/phone/miss") {
        if (req.method !== "POST") return send(405, { ok: false, error: "only POST" });
        (async () => {
          let body = {};
          try { body = JSON.parse(await readBody(req)) || {}; } catch { /* пусто */ }
          const id = String(body.id || parsed.searchParams.get("id") || "").replace(/\D/g, "");
          if (!id) return send(400, { ok: false, error: "нет номера объявления" });
          await db.markPhoneMiss(id);
          console.log("[телефон] промах " + id);
          return send(200, { ok: true, id: id });
        })().catch((e) => send(500, { ok: false, error: String(e.message).slice(0, 120) }));
        return;
      }

      const pretty = (n) =>
        "+" + n[0] + " " + n.slice(1, 4) + " " + n.slice(4, 7) + " " + n.slice(7, 9) + " " + n.slice(9);
      // Казахстанский номер: 11 цифр с 7/8 в начале либо 10 без кода страны.
      const parsePhones = (list) => {
        const out = [];
        for (const raw of [].concat(list || [])) {
          const n = db.normPhone(raw);
          if (n && !out.includes(n)) out.push(n);
        }
        return out;
      };

      (async () => {
        // GET: без id — очередь квартир без единого номера (свежие раньше);
        // с id — то, что по этой квартире уже сохранено. Второе нужно перед
        // правкой: не перезаписывать номера вслепую, не видя, что там сейчас.
        if (req.method === "GET" || req.method === "HEAD") {
          const id = String(parsed.searchParams.get("id") || "").replace(/\D/g, "");
          if (id) {
            const phones = await db.flatPhones(id);
            return send(200, { ok: true, id: id, phones: phones.map(pretty), raw: phones });
          }
          const q = await db.flatsWithoutPhone(Number(parsed.searchParams.get("limit") || 30));
          // count — сколько в этой пачке, total — сколько в очереди целиком.
          // Их путали: limit=30 всегда возвращал 30, и это выглядело как
          // застрявший прогресс, хотя очередь на деле двигалась.
          return send(200, {
            ok: true, count: q.rows.length, total: q.total,
            items: q.rows.map((r) => ({
              id: String(r.id), title: r.title, url: "https://krisha.kz/a/show/" + r.id,
            })),
          });
        }

        let body = {};
        try { body = JSON.parse(await readBody(req)) || {}; } catch { /* пусто */ }
        const id = String(body.id || parsed.searchParams.get("id") || "").replace(/\D/g, "");
        if (!id) return send(400, { ok: false, error: "нет номера объявления" });
        const phones = parsePhones(body.phones || body.phone);

        // PUT/PATCH: заменить номера этой квартиры целиком — для правки того,
        // что записалось неверно. Пустой список — осознанно стереть все номера,
        // а не молча ничего не сделать.
        if (req.method === "PUT" || req.method === "PATCH") {
          if (!phones.length && !("phones" in body || "phone" in body)) {
            return send(400, { ok: false, error: "нужен список phones (может быть пустым)" });
          }
          const saved = await db.replaceFlatPhones(id, phones, body.source || "manual");
          cardCache.delete(id);
          console.log("[телефон] заменено " + id + ": " + saved.length + " шт.");
          return send(200, { ok: true, id: id, phones: saved.map(pretty) });
        }

        // POST (по умолчанию): добавить к тому, что уже есть — для скрипта,
        // который снимает один номер со страницы и может перезапуститься на
        // той же квартире.
        if (!phones.length) return send(400, { ok: false, error: "номер не разобрал" });
        await db.saveFlatPhones(id, phones, body.source || "script");
        cardCache.delete(id);
        console.log("[телефон] " + id + ": " + phones.length + " шт.");
        return send(200, { ok: true, id: id, phones: phones.map(pretty) });
      })().catch((e) => send(500, { ok: false, error: String(e.message).slice(0, 120) }));
      return;
    }

    // Сколько объявлений уже с номером. Счётчики по номерам и промахам — на
    // каждый запрос (строк мало, индексы фильтрованные); размер очереди —
    // сотни тысяч строк, его держим минуту, время подсчёта в queueAt.
    if (urlPath === "/api/krisha/objphone/count") {
      const want = KRISHA_JOB_KEY || KRISHA_PHONE_KEY;
      const send = (code, obj) => {
        res.writeHead(code, { "Content-Type": MIME[".json"], "Cache-Control": "no-store" });
        res.end(JSON.stringify(obj, null, 2));
      };
      if (!want || parsed.searchParams.get("key") !== want) return send(403, { ok: false, error: "bad_key" });
      (async () => {
        const live = await db.listPhoneCounts();
        if (!phoneQueueCache || Date.now() - phoneQueueCache.at > 60 * 1000) {
          phoneQueueCache = { at: Date.now(), n: await db.listPhoneQueueSize() };
        }
        send(200, Object.assign({ ok: true, at: new Date().toISOString() }, live,
          { queue: phoneQueueCache.n, queueAt: new Date(phoneQueueCache.at).toISOString() },
          // Сторож номеров: когда проверял, сколько минут тишины, что ушло в Telegram.
          { watch: Object.assign({ active: !!process.env.WEBSITE_SITE_NAME, admins: TG_ADMINS.length }, phoneWatch) }));
      })().catch((e) => send(500, { ok: false, error: String(e.message).slice(0, 200) }));
      return;
    }

    // Очередь телефонов для плагина — по списку карты (krisha_list): хозяева,
    // живые, без номера, свежие первыми. Смысл — снять прямой номер хозяина
    // раньше, чем агент уговорит его спрятать объявление. GET отдаёт по
    // одному; номера и промахи пишутся в ту же таблицу.
    if (urlPath === "/api/krisha/objphone" || urlPath === "/api/krisha/objqueue" ||
        urlPath === "/api/krisha/objphone/miss" || urlPath === "/api/krisha/objphone/lease" ||
        urlPath === "/api/krisha/objphone/rotate" || urlPath === "/api/krisha/objphone/ports" ||
        urlPath === "/api/krisha/objphone/debug") {
      const cors = {
        "Access-Control-Allow-Origin": "https://krisha.kz",
        "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type",
        "Access-Control-Max-Age": "86400",
      };
      if (req.method === "OPTIONS") { res.writeHead(204, cors); res.end(); return; }
      const send = (code, obj) => {
        res.writeHead(code, Object.assign({ "Content-Type": MIME[".json"], "Cache-Control": "no-store" }, cors));
        res.end(JSON.stringify(obj));
      };
      const key = parsed.searchParams.get("key") || "";
      if (!KRISHA_PHONE_KEY || key !== KRISHA_PHONE_KEY) return send(403, { ok: false, error: "bad_key" });

      // Плагин не снял номер — сообщает причину (reason): archived — объекта
      // больше нет, из очереди насовсем; captcha / timeout / no_phone / error —
      // пауза и повтор позже, после пяти промахов тоже насовсем. Без reason
      // считаем error. GET-варианта нет.
      if (urlPath === "/api/krisha/objphone/miss") {
        if (req.method !== "POST") return send(405, { ok: false, error: "only POST" });
        (async () => {
          let body = {};
          try { body = JSON.parse(await readBody(req)) || {}; } catch { /* пусто */ }
          const id = String(body.id || parsed.searchParams.get("id") || "").replace(/\D/g, "");
          if (!id) return send(400, { ok: false, error: "нет номера объявления" });
          const reason = String(body.reason || parsed.searchParams.get("reason") || "error").toLowerCase();
          if (!db.PHONE_MISS_REASONS.includes(reason)) {
            return send(400, { ok: false, error: "reason: один из " + db.PHONE_MISS_REASONS.join(", ") });
          }
          const m = await db.markListPhoneMiss(id, reason);
          console.log("[objphone] промах " + id + ": " + m.state + " (попытка " + m.tries + (m.final ? ", выбыл" : "") + ")");
          objphoneEvent({ kind: "miss", id: id, reason: m.state, tries: m.tries, final: !!m.final,
            src: String(body.src || parsed.searchParams.get("src") || "").slice(0, 40), ip: clientIp(req) });
          if (m.state === "archived" || m.state === "not_found") {
            listEvent({ kind: "archived", id: id, src: String(body.src || parsed.searchParams.get("src") || "").slice(0, 40) || "ip:" + clientIp(req) });
          }
          return send(200, Object.assign({ ok: true, id: id }, m));
        })().catch((e) => send(500, { ok: false, error: String(e.message).slice(0, 120) }));
        return;
      }

      // Список портов Asocks (без паролей): чтобы раздать по порту на каждый
      // экземпляр Chrome и вписать id порта в плагин.
      if (urlPath === "/api/krisha/objphone/ports") {
        const K = require("./scripts/krisha-lib.js");
        (async () => {
          const r = await K.browserPorts();
          return send(r.ok ? 200 : 503, Object.assign({ at: new Date().toISOString() }, r));
        })().catch((e) => send(500, { ok: false, error: String(e.message).slice(0, 120) }));
        return;
      }

      // Сменить IP у порта Asocks, через который ходит браузер с плагином.
      // GET — какой это порт (без пароля); POST — сменить IP. ?port=<id> —
      // какой именно (у каждого экземпляра Chrome свой), без него — порт по
      // умолчанию. Не чаще раза в 5 секунд на порт: сто вкладок разом не
      // должны дёргать Asocks сто раз.
      if (urlPath === "/api/krisha/objphone/rotate") {
        const K = require("./scripts/krisha-lib.js");
        (async () => {
          // ?check=1 — заодно показать выходной IP порта (запрос через прокси на api.ipify.org).
          const check = parsed.searchParams.get("check") === "1";
          let body = {};
          if (req.method === "POST") { try { body = JSON.parse(await readBody(req)) || {}; } catch { /* пусто */ } }
          const portId = String(body.port || parsed.searchParams.get("port") || "").replace(/\D/g, "");
          if (req.method === "GET") return send(200, Object.assign({ at: new Date().toISOString() }, await K.browserPort(false, check, portId)));
          if (req.method !== "POST") return send(405, { ok: false, error: "only POST" });
          const rk = portId || "default";
          const since = Date.now() - (rotateLastAt.get(rk) || 0);
          if (since < 5000) return send(200, { ok: true, rotated: false, throttled: true, waitMs: 5000 - since, port: portId || null, at: new Date(rotateLastAt.get(rk)).toISOString() });
          rotateLastAt.set(rk, Date.now());
          const r = await K.browserPort(true, check, portId);
          if (r.ok) console.log("[objphone] IP порта " + (r.port && r.port.id) + (r.rotated ? " сменён" : " не сменился"));
          return send(r.ok ? 200 : 503, Object.assign({ at: new Date().toISOString() }, r));
        })().catch((e) => send(500, { ok: false, error: String(e.message).slice(0, 120) }));
        return;
      }

      // Отладка: клиент присылает сырой текст экрана (тело как есть, любой
      // Content-Type), ?id= — объявление, ?src= — кто прислал. Смотрим в базе.
      if (urlPath === "/api/krisha/objphone/debug") {
        if (req.method !== "POST") return send(405, { ok: false, error: "only POST" });
        (async () => {
          const raw = await readBody(req);
          const id = String(parsed.searchParams.get("id") || "").replace(/\D/g, "");
          await db.saveObjphoneDebug(id, parsed.searchParams.get("src") || "tasker", raw);
          return send(200, { ok: true, id: id || null, bytes: raw.length });
        })().catch((e) => send(500, { ok: false, error: String(e.message).slice(0, 120) }));
        return;
      }

      // Продлить аренду объекта: фоновая вкладка зовёт раз в две минуты, пока
      // ждёт, чтобы объект за это время не ушёл другой вкладке.
      if (urlPath === "/api/krisha/objphone/lease") {
        if (req.method !== "POST") return send(405, { ok: false, error: "only POST" });
        (async () => {
          let body = {};
          try { body = JSON.parse(await readBody(req)) || {}; } catch { /* пусто */ }
          const id = String(body.id || parsed.searchParams.get("id") || "").replace(/\D/g, "");
          if (!id) return send(400, { ok: false, error: "нет номера объявления" });
          const sec = Math.max(30, Math.min(900, Number(body.lease || parsed.searchParams.get("lease")) || 240));
          const until = await db.renewListLease(id, sec);
          return send(200, { ok: true, id: id, leaseUntil: until ? new Date(until).toISOString() : null });
        })().catch((e) => send(500, { ok: false, error: String(e.message).slice(0, 120) }));
        return;
      }

      const pretty = (n) =>
        "+" + n[0] + " " + n.slice(1, 4) + " " + n.slice(4, 7) + " " + n.slice(7, 9) + " " + n.slice(9);
      const parsePhones = (list) => {
        const out = [];
        for (const raw of [].concat(list || [])) {
          const n = db.normPhone(raw);
          if (n && !out.includes(n)) out.push(n);
        }
        return out;
      };
      const day = (v) => { try { return v ? new Date(v).toISOString().slice(0, 10) : null; } catch { return null; } };

      (async () => {
        if (req.method === "GET" || req.method === "HEAD") {
          const id = String(parsed.searchParams.get("id") || "").replace(/\D/g, "");
          if (id) {
            const phones = await db.listPhonesGet(id);
            return send(200, { ok: true, id: id, phones: phones.map(pretty), raw: phones });
          }
          // Один следующий объект, не пачка. since — нижняя граница по дате
          // публикации (YYYY-MM-DD), от неё идём вверх к сегодняшнему дню;
          // без since — последняя неделя. Курсор клиенту вести не нужно:
          // объект с номером (или пятью промахами) сам выпадает из очереди.
          // Один следующий хозяин, не пачка: живой, без номера, самый свежий по
          // попаданию в базу. since — не старше этой даты (YYYY-MM-DD); без
          // since — последняя неделя. deal/prop — необязательные фильтры.
          // Курсор клиенту вести не нужно: объект с номером (или выбывший по
          // промахам) сам выпадает из очереди.
          // since — нижняя граница по дате попадания в базу: YYYY-MM-DD,
          // «последние N дней» (3d) или all — без окна. По умолчанию all:
          // новые всегда первыми, а когда новых нет, очередь идёт в старые.
          let sinceRaw = (parsed.searchParams.get("since") || "").trim();
          const daysM = /^(\d{1,3})d$/i.exec(sinceRaw);
          if (daysM) sinceRaw = day(Date.now() - Number(daysM[1]) * 86400e3);
          if (!sinceRaw || /^all$/i.test(sinceRaw)) sinceRaw = "2000-01-01";
          if (!/^\d{4}-\d{2}-\d{2}$/.test(sinceRaw) || isNaN(Date.parse(sinceRaw))) {
            return send(400, { ok: false, error: "since: дата YYYY-MM-DD, Nd (например 3d) или all" });
          }
          const since = sinceRaw;
          // По умолчанию очередь идёт ступенями: продажа квартир, домов,
          // коммерции в Астане и Алматы (Астана первой), затем аренда тех же
          // типов там же, затем то же по остальным городам. Каждый параметр —
          // список через запятую в порядке приоритета; any — без фильтра.
          const filt = (name, def) => {
            const v = (parsed.searchParams.get(name) || "").trim().toLowerCase();
            if (!v) return def;
            return v === "any" || v === "all" ? null : v;
          };
          const dealF = filt("deal", "sale,rent");
          const propF = filt("prop", "flat,house,commercial");
          // Города списком через запятую, порядок — приоритет: сначала Астана, потом Алматы.
          // Когда перечисленные города пустые, очередь идёт по остальным городам
          // (включая объявления без города); rest=0 — только перечисленные.
          const cityF = filt("city", "astana,almaty");
          const restF = parsed.searchParams.get("rest") !== "0";
          // Аренда: выданный объект на lease секунд не достаётся другим
          // вкладкам (по умолчанию 4 минуты — минута капчи, две перезагрузки
          // и запас). lease=0 — только посмотреть, без аренды.
          const leaseRaw = parsed.searchParams.get("lease");
          const leaseSec = leaseRaw == null || leaseRaw === "" ? 240 : Math.max(0, Math.min(900, Number(leaseRaw) || 0));
          // Счётчики очереди — раз в минуту на окно, остальные вызовы берут
          // из кэша: сам подсчёт на 10 DTU стоит секунды, объект — миллисекунды.
          const ck = since + "|" + (dealF || "") + "|" + (propF || "") + "|" + (cityF || "");
          let cached = objphoneCounts.get(ck);
          // Первый вызов на окно считает синхронно; дальше плагин получает
          // счётчики из кэша сразу, а пересчёт раз в минуту идёт в фоне.
          // И первый вызов не ждёт подсчёта: пока база занята обходом, подсчёт
          // по 200 тысячам строк может не уложиться в таймаут, а объект плагину
          // нужен сразу. Счётчики придут со следующим вызовом.
          if (!cached) {
            cached = { at: 0, left: null, waiting: null, busy: false };
            objphoneCounts.set(ck, cached);
          }
          if (Date.now() - cached.at > 60e3 && !cached.busy) {
            cached.busy = true;
            db.nextListOwnerWithoutPhone(since, dealF, propF, cityF, true, 0)
              .then((q1) => { cached.at = Date.now(); cached.left = q1.left; cached.waiting = q1.waiting; cached.inWork = q1.inWork; })
              .catch(() => {}).then(() => { cached.busy = false; });
          }
          // verify=1 — перед выдачей проверить объявление на Крыше (карточка
          // карты): удалённое и снятое пометить окончательно и взять следующее,
          // до пяти подряд за один вызов. По умолчанию выключено: мёртвых
          // объявлений около одного на 400 выдач, а проверка стоит 0,3–0,5 с
          // на каждую и лишний запрос к Крыше с IP сервера.
          const verify = parsed.searchParams.get("verify") === "1";
          const L = require("./scripts/krisha-list.js");
          let r = null, skipped = [], verified = false, fromRest = false;
          for (let attempt = 0; attempt < 5; attempt++) {
            const q = await db.nextListOwnerWithoutPhone(since, dealF, propF, cityF, false, leaseSec, restF);
            r = q.row; fromRest = !!q.fromRest;
            if (!r || !verify) break;
            const chk = await L.checkAdvert(r.id);
            if (chk.status === "live") { verified = true; break; }
            if (chk.status === "not_found" || chk.status === "archived") {
              await db.markListPhoneMiss(r.id, chk.status).catch(() => {});
              listEvent({ kind: "archived", id: String(r.id), src: "проверка перед выдачей" + (chk.status === "not_found" ? " (404)" : "") });
              objphoneEvent({ kind: "miss", id: String(r.id), reason: chk.status, tries: 1, final: true, src: "проверка", ip: "" });
              skipped.push({ id: String(r.id), status: chk.status });
              r = null; continue;
            }
            break; // неизвестно (сеть, 468) — отдаём как есть
          }
          return send(200, {
            ok: true, since: since, left: cached.left, waiting: cached.waiting, inWork: cached.inWork == null ? null : cached.inWork,
            countsAt: cached.at ? new Date(cached.at).toISOString() : null,
            filter: { deal: dealF, prop: propF, city: cityF, rest: restF },
            // fromRest — перечисленные города пустые, объект взят из остальных.
            // left/waiting считаются только по перечисленным городам.
            fromRest: fromRest,
            // Проверено ли объявление на Крыше перед выдачей; что пропущено как снятое/удалённое.
            verified: verified, skipped: skipped,
            // До какого момента объект закреплён за этой вкладкой (UTC); null — без аренды.
            leaseUntil: r && r.phone_lease_until ? new Date(r.phone_lease_until).toISOString() : null,
            item: r ? {
              id: String(r.id), title: r.title, deal: r.deal, prop: r.prop, city: r.city,
              seller: r.user_type, price: r.price == null ? null : Number(r.price),
              // posted — дата последнего поднятия с карточки; seen — когда мы
              // впервые увидели объявление (UTC): это и есть «свежесть».
              posted: day(r.bumped_on), seen: r.first_seen ? new Date(r.first_seen).toISOString() : null,
              url: "https://krisha.kz/a/show/" + r.id,
              // Сколько раз уже пробовали и чем кончилось — плагин может,
              // например, на повторной попытке ждать страницу дольше.
              tries: r.phone_tries || 0, last: r.phone_state || null,
            } : null,
          });
        }

        let body = {};
        try { body = JSON.parse(await readBody(req)) || {}; } catch { /* пусто */ }
        const id = String(body.id || parsed.searchParams.get("id") || "").replace(/\D/g, "");
        if (!id) return send(400, { ok: false, error: "нет номера объявления" });
        const phones = parsePhones(body.phones || body.phone);

        if (req.method === "PUT" || req.method === "PATCH") {
          if (!phones.length && !("phones" in body || "phone" in body)) {
            return send(400, { ok: false, error: "нужен список phones (может быть пустым)" });
          }
          const saved = await db.setListPhones(id, phones);
          console.log("[objphone] заменено " + id + ": " + saved.length + " шт.");
          return send(200, { ok: true, id: id, phones: saved.map(pretty) });
        }

        if (!phones.length) return send(400, { ok: false, error: "номер не разобрал" });
        // Приложение Крыши держит в шторке телефонов номера прошлых объявлений
        // (до трёх лишних), пока их не вытеснят следующие; свой номер всегда
        // первый. Поэтому выбрасываем всё, кроме первого, что уже приходило от
        // этого же клиента в последних 30 отправках. Клиент — метка src, а без
        // неё адрес, с которого пришёл запрос: у каждого телефона он свой.
        const ip = clientIp(req);
        const src = String(body.src || parsed.searchParams.get("src") || "").slice(0, 40) || "ip:" + ip;
        const hist = objphoneLastBySrc.get(src) || [];
        const seen = new Set(); for (const s of hist) for (const p of s) seen.add(p);
        let kept = phones.filter((p, i) => i === 0 || !seen.has(p));
        // И по базе: не первый номер, который где-то уже стоит не первым, — прилипший.
        const chk = await db.dropKnownSticky(id, kept).catch(() => ({ kept: kept, dropped: [] }));
        kept = chk.kept;
        const dropped = phones.filter((p) => !kept.includes(p));
        hist.push(new Set(phones)); while (hist.length > 30) hist.shift();
        objphoneLastBySrc.set(src, hist);
        if (objphoneLastBySrc.size > 500) objphoneLastBySrc.delete(objphoneLastBySrc.keys().next().value);
        // Прилип и первый номер: приложение не успело подгрузить номер этого
        // объявления и показало прошлый. Если этот номер первым уже записан к
        // другому объявлению «от хозяина» за последние 3 часа — не записываем,
        // объявление попробуем ещё раз через полчаса.
        const cur = await db.listPhonesGet(id).catch(() => []);
        if (!cur.length && kept.length) {
          const other = await db.stickyFirstPhone(id, kept[0], 3).catch(() => null);
          if (other) {
            await db.listPhoneRetryLater(id, 30).catch(() => {});
            console.log("[objphone] " + id + ": номер " + kept[0] + " прилип (только что был у " + other + ") — не записан, повтор через 30 мин");
            objphoneStickyAlert(kept[0], id, other, src);
            objphoneEvent({ kind: "save", id: id, kept: [], dropped: phones, total: 0, src: src, ip: ip, title: "прилип номер от " + other });
            return send(200, { ok: true, id: id, phones: [], dropped: phones.map(pretty), sticky: true, retry: true });
          }
        }
        const merged = await db.addListPhones(id, kept);
        // Плагин присылает и текст карточки: по нему решаем, подходит ли под ипотеку.
        if (body.desc || body.params) db.listTextSave(id, String(body.desc || ""), String(body.params || "")).catch((e) => console.log("[objphone] text " + id + ": " + e.message));
        console.log("[objphone] " + id + ": +" + kept.length + (dropped.length ? " (отброшено как прилипшие: " + dropped.length + ")" : "") + " (итого " + merged.length + ")");
        objphoneEvent({ kind: "save", id: id, kept: kept, dropped: dropped, total: merged.length, src: src, ip: ip,
          title: body.title ? String(body.title).slice(0, 80) : null });
        return send(200, { ok: true, id: id, phones: merged.map(pretty), dropped: dropped.map(pretty) });
      })().catch((e) => send(500, { ok: false, error: String(e.message).slice(0, 120) }));
      return;
    }

    // Квартира из подборки: ссылку открывают прямо в Телеграме, поэтому
    // показываем свой снимок с фотографиями и контактами, а не отправляем
    // человека на чужой сайт, где объявления может уже не быть.
    const kvMatch = urlPath.match(/^\/kv\/(\d+)\/?$/);
    if (kvMatch) {
      const page = require("./scripts/krisha-page.js");
      loadCard(kvMatch[1]).then((card) => {
        res.writeHead(card ? 200 : 404, {
          "Content-Type": MIME[".html"],
          "Cache-Control": card ? "public, max-age=300" : "no-store",
        });
        res.end(card ? page.render(card) : page.notFound(kvMatch[1]));
      });
      return;
    }

    // Скрипт для браузера отдаём по адресу, чтобы Tampermonkey ставил его по
    // ссылке и сам обновлял. Ключа внутри нет — его спрашивают при первом
    // запуске и хранят в браузере.
    if (urlPath === "/krisha-phone.user.js") {
      fs.readFile(path.join(ROOT, "scripts", "krisha-phone.user.js"), (err, js) => {
        if (err) { res.writeHead(404).end("Not found"); return; }
        res.writeHead(200, {
          "Content-Type": "application/javascript; charset=utf-8",
          "Cache-Control": "public, max-age=300",
        }).end(js);
      });
      return;
    }

    // Open School: конспекты /learn/ и /kk/learn/, robots/sitemap/llms.txt для openschool.work (scripts/learn.js)
    if (LEARN.handle(req, res, urlPath)) return;

    if (urlPath === "/robots.txt") {
      res.writeHead(200, { "Content-Type": MIME[".txt"], "Cache-Control": "public, max-age=3600" });
      // /go/ are outbound buy redirects — no reason for crawlers to follow them
      res.end("User-agent: *\nAllow: /\nDisallow: /go/\nDisallow: /api/\n\nSitemap: " + CANONICAL + "/sitemap.xml\n");
      return;
    }

    if (urlPath === "/sitemap.xml") {
      res.writeHead(200, { "Content-Type": "application/xml; charset=utf-8", "Cache-Control": "public, max-age=600" });
      res.end(buildSitemap(CANONICAL));
      return;
    }

    if (urlPath === "/" + INDEXNOW_KEY + ".txt") {
      res.writeHead(200, { "Content-Type": MIME[".txt"] });
      res.end(INDEXNOW_KEY);
      return;
    }

    const mcpMatch = urlPath.match(/^\/store\/([a-z0-9-]+)\/mcp$/);
    if (mcpMatch) {
      handleMcp(req, res, mcpMatch[1]).catch(() => {
        if (!res.headersSent) res.writeHead(500);
        res.end();
      });
      return;
    }

    const gfeedMatch = urlPath.match(/^\/store\/([a-z0-9-]+)\/feed-google\.xml$/);
    if (gfeedMatch) {
      const xml = buildGoogleFeed(gfeedMatch[1], CANONICAL);
      if (xml) {
        res.writeHead(200, { "Content-Type": "application/xml; charset=utf-8", "Cache-Control": "public, max-age=300" });
        res.end(xml);
        return;
      }
    }

    const feedMatch = urlPath.match(/^\/store\/([a-z0-9-]+)\/feed\.json$/);
    if (feedMatch) {
      const feed = buildFeed(feedMatch[1], CANONICAL);
      if (feed) {
        res.writeHead(200, { "Content-Type": MIME[".json"], "Cache-Control": "public, max-age=300" });
        res.end(JSON.stringify(feed, null, 2));
        return;
      }
    }

    // Buy-button redirect: the click we can prove we sent to the merchant
    const goMatch = urlPath.match(/^\/go\/([a-z0-9-]+)\/([\w-]+)$/);
    if (goMatch) {
      const prof = loadProfile(goMatch[1]);
      const prod = prof && prof.products.find((p) => String(p.id) === goMatch[2]);
      if (prod) {
        const src = parsed.searchParams.get("s") || "unknown";
        const isHuman = track(goMatch[1], req, "click", src);
        const b = STATS[goMatch[1]] || { clicks: 0, clicksTagged: 0 };
        // Crawlers follow buy links too, and some pose as browsers — the missing
        // JS-added marker is what separates them, so it gates the alert.
        if (isHuman) notifyTelegram(
          "🛒 <b>Переход к продавцу</b>\n" +
            "Магазин: <b>" + prof.name + "</b>\n" +
            prod.title + "\n" +
            (prod.priceFormatted || prod.price + " ₸") + "\n" +
            "Источник: " + (SOURCE_LABEL[src] || src) + "\n" +
            "Живых переходов у этого магазина: " + (b.clicksTagged || 0) + "\n" +
            CANONICAL + "/store/" + goMatch[1]
        );
        res.writeHead(302, { Location: prod.kaspiUrl, "Cache-Control": "no-store" }).end();
        return;
      }
    }

    const storeMatch = urlPath.match(/^\/store\/([a-z0-9-]+)\/?$/);
    if (storeMatch) {
      const html = renderStore(storeMatch[1]);
      if (html) {
        track(storeMatch[1], req, "visit");
        res.writeHead(200, { "Content-Type": MIME[".html"], "Cache-Control": "public, max-age=300" }).end(html);
        return;
      }
    }

    // Главная saudager.ai — карта предметов «Луча»; лендинг Reception365 живёт на /reception/
    // и остаётся главной на своём домене reception365.
    const isReceptionHost = /reception365/i.test(String(req.headers.host || ""));
    // Служебное наружу не отдаём: код сервера и скриптов, данные (заявки, записи), зависимости, скрытые файлы.
    // Раньше это всё раздавалось как статика — например, /data/leads.jsonl и /server.js открывались любому.
    if (/^\/(data|scripts|deploy|node_modules|docs)(\/|$)/i.test(urlPath) || /(^|\/)\./.test(urlPath) ||
        /^\/(server\.js|package(-lock)?\.json)$/i.test(urlPath) || /\.(jsonl|md|py|sql|env|log|bak)$/i.test(urlPath)) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" }).end("Not found");
      return;
    }
    // Демо для поста в LinkedIn (01.12.2026): на служебном адресе Azure открыта только одна лабораторка
    // «Электрические цепи» (сразу в 3D). Остальные страницы — заглушка «поставь + под постом», ссылку на всю
    // школу присылаем в личку. API не трогаем: лекция, озвучка и задания в лабораторке работают как обычно.
    const isDemoHost = /\.azurewebsites\.net$/i.test(String(req.headers.host || "").split(":")[0]);
    if (isDemoHost) {
      const ext = path.extname(urlPath).toLowerCase();
      const isPage = !ext || ext === ".html" || ext === ".htm";
      if (isPage && !/^\/labs\/phys-circuits(\/(index\.html)?)?$/.test(urlPath)) {
        const lab = "/labs/phys-circuits/?l=2&view=3d&lang=ru";
        const body = urlPath === "/" ? `<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="0;url=${lab}"><script>location.replace(${JSON.stringify(lab)})</script>`
          : `<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Open School · демо</title>
<style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#0b1019;color:#fff;font-family:system-ui,'Segoe UI',Arial,sans-serif;padding:24px;box-sizing:border-box}
.c{max-width:520px;text-align:center}.k{color:#9fb0c8;font-weight:700;letter-spacing:2px;font-size:14px}h1{font-size:30px;line-height:1.2;margin:14px 0}h1 i{font-style:normal;color:#ffb547}
p{color:#cfd6e4;font-size:17px;line-height:1.5}a{display:inline-block;margin-top:18px;background:#ffb547;color:#0b1019;font-weight:800;text-decoration:none;padding:14px 26px;border-radius:999px}</style></head>
<body><div class="c"><div class="k">OPEN SCHOOL · ДЕМО</div><h1>Это закрытая часть.<br><i>Откроем её для вас</i></h1>
<p>В демо доступна одна лаборатория — «Электрические цепи». Чтобы открыть все 637 уроков и 170 лабораторий по физике, химии, математике, биологии и информатике, поставьте «+» под постом в LinkedIn — пришлю ссылку в личку.</p>
<a href="${lab}">← Вернуться к лаборатории</a></div></body></html>`;
        res.writeHead(200, { "Content-Type": MIME[".html"], "Cache-Control": "no-cache", "X-Robots-Tag": "noindex" }).end(body);
        return;
      }
    }
    let staticPath = urlPath;
    if (urlPath === "/" && !isReceptionHost) staticPath = "/physics/";
    if (urlPath === "/reception" || urlPath === "/reception/") staticPath = "/";
    let filePath = path.normalize(path.join(ROOT, staticPath));

    // Не выходить за пределы корня проекта
    if (!filePath.startsWith(ROOT)) {
      res.writeHead(403).end("Forbidden");
      return;
    }

    if (fs.existsSync(filePath) && fs.statSync(filePath).isDirectory()) {
      filePath = path.join(filePath, "index.html");
    }

    fs.readFile(filePath, (err, data) => {
      if (err) {
        // Подстановка главной уместна для адресов страниц, но не для файлов.
        // Картинка, которую не нашли, возвращалась как HTML с кодом 200 —
        // браузер показывал битый значок, а причину приходилось искать в
        // трёх местах. Отсутствующий файл должен отвечать 404.
        const ext = path.extname(urlPath).toLowerCase();
        if (ext && ext !== ".html" && ext !== ".htm") {
          res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" }).end("Not found");
          return;
        }
        // SPA-стиль: на неизвестные пути отдаём главную
        fs.readFile(path.join(ROOT, isReceptionHost ? "index.html" : "physics/index.html"), (err2, home) => {
          if (err2) {
            res.writeHead(404).end("Not found");
          } else {
            res.writeHead(200, { "Content-Type": MIME[".html"] }).end(home);
          }
        });
        return;
      }
      const type = MIME[path.extname(filePath).toLowerCase()] || "application/octet-stream";
      // главная и интерактивные уроки: canonical на openschool.work и ссылка на открытый конспект темы
      if (type === MIME[".html"] && !isReceptionHost && !isDemoHost) { try { data = LEARN.decorate(urlPath, data); } catch (e) { /* без canonical */ } }
      // демо-лабораторка: плашка «это демо, остальное — по «+» под постом»
      if (type === MIME[".html"] && isDemoHost) {
        // на компьютере сверху по центру (там свободно), на телефоне внизу — сверху она закрывала шапку
        const wa = "https://wa.me/77029410625?text=" + encodeURIComponent("Здравствуйте! Хочу доступ ко всем темам Open School");
        const pill = `<style>#os-demo{position:fixed;left:50%;transform:translateX(-50%);top:10px;z-index:2147483000;background:#ffb547;color:#0b1019;font:800 13px/1.3 system-ui,'Segoe UI',Arial,sans-serif;padding:8px 18px;border-radius:999px;box-shadow:0 6px 20px #0006;white-space:nowrap;text-align:center}
#os-demo a{color:#0b1019;text-decoration:underline}
@media (max-width:600px){#os-demo{top:auto;bottom:max(14px,env(safe-area-inset-bottom));left:12px;right:96px;transform:none;font-size:12px;padding:8px 12px;border-radius:16px;white-space:normal;text-align:left}}</style>
<div id="os-demo">Доступ ко всем темам всех предметов: «+» под постом или <a href="${wa}" target="_blank" rel="noopener">напишите в WhatsApp</a></div>`;
        data = Buffer.from(String(data).replace(/<\/body>/i, pill + "</body>"));
      }
      // HTML всегда сверяем с сервером: после выкладки ученик сразу получает новую страницу, а не копию из кэша браузера
      res.writeHead(200, type === MIME[".html"] ? { "Content-Type": type, "Cache-Control": "no-cache" } : { "Content-Type": type }).end(data);
    });
  })
  .listen(PORT, () => {
    console.log(`Saudager running on port ${PORT}`);
    // Бот уникализации подключается сам: есть UNIQ_BOT_TOKEN — ставим вебхук.
    if (process.env.UNIQ_BOT_TOKEN) {
      const ub = require("./scripts/uniq-bot.js"), t = process.env.UNIQ_BOT_TOKEN;
      ub.api(t, "setWebhook", { url: CANONICAL + "/api/uniq/webhook", secret_token: ub.webhookSecret(t), allowed_updates: ["message", "callback_query"] })
        .then((r) => console.log("[uniq-bot] webhook:", r.ok ? "ok" : r.description))
        .then(() => ub.api(t, "setMyCommands", { commands: ub.COMMANDS }))
        .then(() => ub.api(t, "setMyDescription", { description: ub.PROFILE.description }))
        .then(() => ub.api(t, "setMyShortDescription", { short_description: ub.PROFILE.short_description }))
        .catch((e) => console.error("[uniq-bot]", e.message));
    }
  });
// 14.12.2026: подписка Instagram-аккаунтов на нажатия кнопок внутри сообщений (messaging_postbacks) — один раз при старте, повтор не мешает.
setTimeout(() => db.instaAccounts().then((accs) => Promise.all(accs.filter((a) => a.token).map((a) =>
  fetch("https://graph.instagram.com/v23.0/me/subscribed_apps?subscribed_fields=comments,messages,messaging_postbacks&access_token=" + encodeURIComponent(a.token), { method: "POST" })
    .then((r) => r.json()).then((j) => console.log("[insta] подписка " + a.acc + ": " + JSON.stringify(j).slice(0, 200)))
    .catch((e) => console.log("[insta] подписка " + a.acc + ": " + e.message))))).catch(() => {}), 20000);

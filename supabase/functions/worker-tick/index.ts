// GMIB edge function: worker-tick v1
import { createClient } from "npm:@supabase/supabase-js@2.58.0";
import { formatReport, Market, ReportData } from "./report-format.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Client-Info, Apikey",
};

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const TELEGRAM_TOKEN = Deno.env.get("TELEGRAM_BOT_TOKEN") ?? "";

const db = createClient(SUPABASE_URL, SERVICE_ROLE);

function nowStr(lang: string): string {
  return new Date().toISOString().slice(0, 16).replace("T", " ") + (lang === "fa" ? " UTC" : " UTC");
}

// ---- Data fetchers (free public APIs, no key) ----

async function fetchJson(url: string, timeoutMs = 8000): Promise<any | null> {
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), timeoutMs);
    const res = await fetch(url, { signal: ctrl.signal });
    clearTimeout(t);
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

async function fetchText(url: string, timeoutMs = 8000): Promise<string | null> {
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), timeoutMs);
    const res = await fetch(url, { signal: ctrl.signal });
    clearTimeout(t);
    if (!res.ok) return null;
    return await res.text();
  } catch {
    return null;
  }
}

const STABLECOINS = new Set([
  "usdt", "usdc", "dai", "tusd", "usde", "fdusd", "usds", "busd", "usdd", "frax",
]);
const MIN_LIQ_RANK = 70;

interface CoinGeckoCoin {
  id: string; symbol: string; name: string;
  current_price: number; market_cap: number; market_cap_rank: number;
  price_change_percentage_24h: number | null; total_volume: number;
}

async function cryptoReport(lang: "fa" | "en"): Promise<ReportData> {
  const g = await fetchJson(
    "https://api.coingecko.com/api/v3/global"
  );
  const coins = await fetchJson(
    "https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=100&page=1&price_change_percentage=24h"
  );

  const metrics: ReportData["metrics"] = [];
  let quality: ReportData["dataQuality"] = "live";

  if (g?.data) {
    const d = g.data;
    metrics.push({ label: lang === "fa" ? "ارزش کل بازار" : "Total market cap", value: `$${Math.round(d.total_market_cap.usd / 1e9).toLocaleString()}B`, quality: "live" });
    metrics.push({ label: lang === "fa" ? "غلبه BTC" : "BTC dominance", value: `${d.market_cap_percentage.btc?.toFixed(1)}%`, quality: "live" });
    metrics.push({ label: lang === "fa" ? "غلبه ETH" : "ETH dominance", value: `${d.market_cap_percentage.eth?.toFixed(1)}%`, quality: "live" });
    metrics.push({ label: "24h volume", value: `$${Math.round(d.total_volume.usd / 1e9).toLocaleString()}B`, quality: "live" });
    metrics.push({
      label: lang === "fa" ? "تغییر ۲۴ ساعته بازار" : "24h market change",
      value: "",
      change: `${d.market_cap_change_percentage_24h_usd >= 0 ? "+" : ""}${d.market_cap_change_percentage_24h_usd?.toFixed(2)}%`,
      quality: "live",
    });
  } else {
    quality = "unavailable";
  }

  const arr: CoinGeckoCoin[] = Array.isArray(coins) ? coins : [];
  if (arr.length > 0) {
    const top10 = arr.slice(0, 10);
    metrics.push({
      label: lang === "fa" ? "۱۰ ارز برتر" : "Top 10",
      value: top10.map((c, i) => `${i + 1}. ${c.symbol.toUpperCase()} $${c.current_price?.toLocaleString?.() ?? "?"}`).join(" | "),
      quality: "live",
    });

    const eligible = arr.filter(
      (c) => !STABLECOINS.has(c.symbol?.toLowerCase?.() ?? "") && (c.market_cap_rank ?? 999) <= MIN_LIQ_RANK
    );
    const sorted = [...eligible].sort(
      (a, b) => (b.price_change_percentage_24h ?? 0) - (a.price_change_percentage_24h ?? 0)
    );
    const gainers = sorted.slice(0, 3);
    const losers = sorted.slice(-3).reverse();
    metrics.push({
      label: lang === "fa" ? "بیشترین رشد" : "Top gainers",
      value: gainers.map((c) => `${c.symbol.toUpperCase()} +${c.price_change_percentage_24h?.toFixed(1)}%`).join(" | "),
      quality: "live",
    });
    metrics.push({
      label: lang === "fa" ? "بیشترین افت" : "Top losers",
      value: losers.map((c) => `${c.symbol.toUpperCase()} ${c.price_change_percentage_24h?.toFixed(1)}%`).join(" | "),
      quality: "live",
    });
  } else if (quality === "live") {
    quality = "delayed";
  }

  const news = await getNews("crypto", 4);

  return {
    metrics,
    news,
    summary: "",
    dataQuality: quality,
    lastUpdated: nowStr(lang),
  };
}

// Free metal price (gold/silver), no key required
async function metalPrice(sym: string): Promise<number | null> {
  const r = await fetchJson(`https://api.gold-api.com/price/${sym}`);
  return r?.price ?? null;
}

async function forexReport(lang: "fa" | "en"): Promise<ReportData> {
  const metrics: ReportData["metrics"] = [];
  let quality: ReportData["dataQuality"] = "delayed";

  const PAIRS: Array<{ label: { fa: string; en: string }; from: string; to: string; flag: string }> = [
    { label: { fa: "یورو / دلار", en: "EUR/USD" }, from: "EUR", to: "USD", flag: "🇪🇺" },
    { label: { fa: "پوند / دلار", en: "GBP/USD" }, from: "GBP", to: "USD", flag: "🇬🇧" },
    { label: { fa: "دلار / یِن", en: "USD/JPY" }, from: "USD", to: "JPY", flag: "🇯🇵" },
  ];

  for (const p of PAIRS) {
    const r = await fetchJson(`https://api.frankfurter.app/latest?from=${p.from}&to=${p.to}`);
    if (r?.rates) {
      const k = Object.keys(r.rates)[0];
      metrics.push({
        label: `${p.flag} ${lang === "fa" ? p.label.fa : p.label.en}`,
        value: String(r.rates[k]),
        quality: "delayed",
      });
    } else {
      metrics.push({
        label: `${p.flag} ${lang === "fa" ? p.label.fa : p.label.en}`,
        value: lang === "fa" ? "در دسترس نیست" : "unavailable",
        quality: "unavailable",
      });
    }
  }

  const gold = await metalPrice("XAU");
  if (gold) {
    metrics.push({ label: `🥇 ${lang === "fa" ? "طلا (انسی)" : "Gold (XAU/USD)"}`, value: `${gold.toLocaleString()}`, quality: "delayed" });
  } else {
    metrics.push({ label: `🥇 ${lang === "fa" ? "طلا (انسی)" : "Gold (XAU/USD)"}`, value: lang === "fa" ? "در دسترس نیست" : "unavailable", quality: "unavailable" });
  }

  const news = await getNews("forex", 4);
  return { metrics, news, summary: "", dataQuality: quality, lastUpdated: nowStr(lang) };
}

const COMMODITIES: Array<{ label: { fa: string; en: string }; sym: string }> = [
  { label: { fa: "طلا", en: "Gold" }, sym: "XAUUSD" },
  { label: { fa: "نقره", en: "Silver" }, sym: "XAGUSD" },
  { label: { fa: "نفت WTI", en: "Crude WTI" }, sym: "WTIUSD" },
  { label: { fa: "نفت برنت", en: "Brent" }, sym: "BRENTUSD" },
  { label: { fa: "گاز طبیعی", en: "Natural gas" }, sym: "NGUSD" },
  { label: { fa: "مس", en: "Copper" }, sym: "COPPER" },
];

async function commoditiesReport(lang: "fa" | "en"): Promise<ReportData> {
  const metrics: ReportData["metrics"] = [];
  let anyOk = false;
  for (const c of COMMODITIES) {
    if (c.sym === "XAUUSD" || c.sym === "XAGUSD") {
      const price = await metalPrice(c.sym === "XAUUSD" ? "XAU" : "XAG");
      if (price) {
        anyOk = true;
        metrics.push({
          label: lang === "fa" ? c.label.fa : c.label.en,
          value: `${price.toLocaleString(undefined, { maximumFractionDigits: 2 })}`,
          quality: "delayed",
        });
        continue;
      }
    }
    metrics.push({
      label: lang === "fa" ? c.label.fa : c.label.en,
      value: lang === "fa" ? "در دسترس نیست" : "unavailable",
      quality: "unavailable",
    });
  }
  const news = await getNews("commodities", 3);
  return { metrics, news, summary: "", dataQuality: anyOk ? "delayed" : "unavailable", lastUpdated: nowStr(lang) };
}

async function iranianReport(lang: "fa" | "en"): Promise<ReportData> {
  const metrics: ReportData["metrics"] = [];
  // USD/IRR via free open exchange rates aggregator (no key)
  const r = await fetchJson("https://open.er-api.com/v6/latest/USD");
  if (r?.rates?.IRR) {
    metrics.push({ label: lang === "fa" ? "دلار آمریکا (ریال)" : "USD/IRR", value: `${r.rates.IRR.toLocaleString()} IRR`, quality: "delayed" });
  } else {
    metrics.push({ label: lang === "fa" ? "دلار آمریکا (ریال)" : "USD/IRR", value: lang === "fa" ? "در دسترس نیست" : "unavailable", quality: "unavailable" });
  }
  const news = await getNews("iranian", 3);
  return { metrics, news, summary: "", dataQuality: "delayed", lastUpdated: nowStr(lang) };
}

async function stocksReport(lang: "fa" | "en"): Promise<ReportData> {
  const news = await getNews("stocks", 4);
  return {
    metrics: [],
    news,
    summary: "",
    dataQuality: "unavailable",
    lastUpdated: nowStr(lang),
  };
}

async function economyReport(lang: "fa" | "en"): Promise<ReportData> {
  const news = await getNews("economy", 4);
  return {
    metrics: [],
    news,
    summary: "",
    dataQuality: "delayed",
    lastUpdated: nowStr(lang),
  };
}

// ---- News from DB ----

async function getNews(market: string, limit: number) {
  const { data } = await db
    .from("news_items")
    .select("title, url, published_at, importance")
    .eq("market", market)
    .order("published_at", { ascending: false })
    .limit(limit);
  return (data ?? []).map((n: any) => ({
    title: n.title,
    url: n.url,
    published_at: n.published_at,
    importance: n.importance,
  }));
}

// ---- Telegram ----

async function sendTelegram(chatId: number, text: string): Promise<number | null> {
  if (!TELEGRAM_TOKEN) return null;
  const res = await fetch(`https://api.telegram.org/bot${TELEGRAM_TOKEN}/sendMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat_id: chatId, text }),
  });
  const j = await res.json().catch(() => null);
  return j?.result?.message_id ?? null;
}

const REPORTERS: Record<Market, (lang: "fa" | "en") => Promise<ReportData>> = {
  crypto: cryptoReport,
  forex: forexReport,
  commodities: commoditiesReport,
  iranian: iranianReport,
  stocks: stocksReport,
  economy: economyReport,
};

async function processChat(chatId: string, telegramChatId: number, lang: "fa" | "en", types: Market[], manual: boolean) {
  for (const type of types) {
    try {
      const data = await REPORTERS[type](lang);
      const text = formatReport(type, data, lang);
      const msgId = await sendTelegram(telegramChatId, text);
      await db.from("reports").insert({
        chat_id: chatId,
        report_type: type,
        language: lang,
        content: data as any,
        data_quality: data.dataQuality,
        telegram_message_id: msgId,
      });
    } catch (e) {
      await db.from("system_logs").insert({
        scope: "worker-tick",
        level: "error",
        message: `report ${type} for chat ${chatId}: ${String(e?.message ?? e)}`,
      });
    }
  }
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 200, headers: corsHeaders });

  // verify_jwt is enabled; Supabase already validated the Bearer token.
  try {
    let manualChatDbId: string | null = null;
    let manual = false;
    try {
      const body = await req.json();
      manualChatDbId = body?.chat_db_id ?? null;
      manual = !!body?.manual;
    } catch {
      // no body -> scheduled run
    }

    let targets: Array<{ chat: any; types: Market[]; lang: "fa" | "en" }> = [];

    if (manualChatDbId) {
      const { data: chat } = await db.from("chats").select("*").eq("id", manualChatDbId).maybeSingle();
      if (chat) {
        const types = ((chat.enabled_markets as string[]) ?? []) as Market[];
        targets = [{ chat, types, lang: chat.language === "en" ? "en" : "fa" }];
      }
    } else {
      // Scheduled: find enabled schedules whose time has come (cron-less simple tick)
      const { data: dueSchedules } = await db
        .from("schedules")
        .select("*, chats(*)")
        .eq("enabled", true)
        .limit(200);
      const nowHourMin = new Date().toISOString().slice(11, 16);
      for (const s of dueSchedules ?? []) {
        const alreadyRan = s.last_run_at && new Date(s.last_run_at).toISOString().slice(11, 16) === nowHourMin;
        if (alreadyRan) continue;
        if (s.time_of_day !== nowHourMin) continue;
        targets.push({
          chat: s.chats,
          types: ((s.chats?.enabled_markets as string[]) ?? []).includes(s.report_type) ? [s.report_type as Market] : [],
          lang: s.chats?.language === "en" ? "en" : "fa",
        });
        await db.from("schedules").update({ last_run_at: new Date().toISOString() }).eq("id", s.id);
      }
    }

    let sent = 0;
    for (const t of targets) {
      if (t.types.length === 0) continue;
      await processChat(t.chat.id, t.chat.chat_id, t.lang, t.types, manual);
      sent++;
    }

    return new Response(JSON.stringify({ ok: true, sent }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (err) {
    await db.from("system_logs").insert({
      scope: "worker-tick",
      level: "error",
      message: String((err as any)?.message ?? err),
    });
    return new Response(JSON.stringify({ error: "internal" }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});

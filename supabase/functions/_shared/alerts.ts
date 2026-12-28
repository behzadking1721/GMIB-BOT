import { headlineTopicFa } from "./market-data.ts";
import {
  buildShareSupportButtons, isolateAuto, isolateLtr,
  normalizeTelegramMessage,
} from "./telegram-text.ts";

// Pure breaking-news / calendar / sharp-move alert logic (slice 6).
// No network, Deno, Supabase, or Telegram dependencies: worker-tick owns IO,
// this module owns eligibility, relevance, anti-spam decisions, and format.

export type AlertLang = "fa" | "en";
export type AlertKind = "breaking_news" | "calendar_warning_30" | "calendar_warning_15" | "calendar_result" | "sharp_move";
export type AlertMarket = "crypto" | "forex" | "stocks" | "iranian" | "economy" | "commodities";

export interface AlertSettings {
  breakingEnabled: boolean;
  calendarEnabled: boolean;
  sharpMovesEnabled: boolean;
  pinImportant: boolean;
  pinRedCalendarEvents: boolean;
  quietHoursEnabled: boolean;
  quietStart: string; // HH:MM chat-local
  quietEnd: string;
  quietBypassCritical: boolean;
  breakingDailyCap: number;
  breakingCooldownMinutes: number;
  calendarDailyCap: number;
  sharpDailyCap: number;
  sharpCooldownMinutes: number;
}

export const DEFAULT_ALERT_SETTINGS: AlertSettings = {
  breakingEnabled: true,
  calendarEnabled: true,
  sharpMovesEnabled: true,
  pinImportant: false,
  pinRedCalendarEvents: false,
  quietHoursEnabled: true,
  quietStart: "23:00",
  quietEnd: "07:00",
  quietBypassCritical: true,
  breakingDailyCap: 3,
  breakingCooldownMinutes: 60,
  calendarDailyCap: 6,
  sharpDailyCap: 3,
  sharpCooldownMinutes: 240,
};

function bool(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}
function boundedInt(value: unknown, fallback: number, min: number, max: number): number {
  const n = typeof value === "number" ? Math.round(value) : NaN;
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
}
function timeOfDay(value: unknown, fallback: string): string {
  return typeof value === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(value) ? value : fallback;
}

/** Accepts the dashboard JSON shape (snake_case) and legacy/missing values. */
export function normalizeAlertSettings(raw: unknown, breakingNewsEnabled = true): AlertSettings {
  const r = raw && typeof raw === "object" && !Array.isArray(raw)
    ? raw as Record<string, unknown> : {};
  return {
    // chats.breaking_news_enabled is the single source of truth; ignore
    // any stale breaking_enabled copy inside alert_settings JSON.
    breakingEnabled: breakingNewsEnabled,
    calendarEnabled: bool(r.calendar_enabled, true),
    sharpMovesEnabled: bool(r.sharp_moves_enabled, true),
    pinImportant: bool(r.pin_important, false),
    pinRedCalendarEvents: bool(r.pin_red_calendar_events, false),
    quietHoursEnabled: bool(r.quiet_hours_enabled, true),
    quietStart: timeOfDay(r.quiet_start, DEFAULT_ALERT_SETTINGS.quietStart),
    quietEnd: timeOfDay(r.quiet_end, DEFAULT_ALERT_SETTINGS.quietEnd),
    quietBypassCritical: bool(r.quiet_bypass_critical, true),
    breakingDailyCap: boundedInt(r.breaking_daily_cap, 3, 0, 10),
    breakingCooldownMinutes: boundedInt(r.breaking_cooldown_minutes, 60, 0, 720),
    calendarDailyCap: boundedInt(r.calendar_daily_cap, 6, 0, 20),
    sharpDailyCap: boundedInt(r.sharp_daily_cap, 3, 0, 10),
    sharpCooldownMinutes: boundedInt(r.sharp_cooldown_minutes, 240, 30, 1440),
  };
}

export function alertSettingsToJson(s: AlertSettings): Record<string, unknown> {
  return {
    breaking_enabled: s.breakingEnabled,
    calendar_enabled: s.calendarEnabled,
    sharp_moves_enabled: s.sharpMovesEnabled,
    pin_important: s.pinImportant,
    pin_red_calendar_events: s.pinRedCalendarEvents,
    quiet_hours_enabled: s.quietHoursEnabled,
    quiet_start: s.quietStart,
    quiet_end: s.quietEnd,
    quiet_bypass_critical: s.quietBypassCritical,
    breaking_daily_cap: s.breakingDailyCap,
    breaking_cooldown_minutes: s.breakingCooldownMinutes,
    calendar_daily_cap: s.calendarDailyCap,
    sharp_daily_cap: s.sharpDailyCap,
    sharp_cooldown_minutes: s.sharpCooldownMinutes,
  };
}

// ---------- Breaking-news eligibility ----------

export interface BreakingCandidate {
  title: string;
  summary?: string | null;
  market: string;
  topic?: string | null;
  importance?: number;
  is_breaking?: boolean;
  published_at?: string | null;
  source_name?: string;
  url: string;
}

export interface BreakingAssessment {
  eligible: boolean;
  score: number; // 0..100
  critical: boolean;
  reasons: string[];
  suppressedBy?: string;
}

const SUPPRESSORS: Array<[RegExp, string]> = [
  [/\b(markets?|exchanges?|banks?)\s+(closed|closure|holiday|holidays)\b|closed over the .*holiday|holiday schedule|trading hours/i, "holiday-closure"],
  [/\b(preview|what to watch|week ahead|outlook|forecast|prediction|price target|analysts? (say|expect)|opinion)\b/i, "preview-or-opinion"],
  [/\b(earnings (preview|calendar)|dividend|stock split|conference|webinar|interview)\b/i, "routine-corporate"],
];

const STRONG_SIGNALS: Array<[RegExp, number, string]> = [
  [/\b(federal reserve|fed|ecb|bank of england|bank of japan|central bank)\b.*\b(cuts?|hikes?|raises?|lowers?|holds?|surprise|emergency)\b.*\b(rate|rates|interest)\b|\b(rate (cut|hike|decision)|interest rate decision)\b/i, 55, "central-bank-rate"],
  [/\b(nonfarm payroll|non-farm payroll|nfp|consumer price index|\bcpi\b|core pce|inflation (rose|fell|jumped|cooled|accelerated))\b/i, 45, "major-macro-release"],
  [/\b(war|invasion|missile strike|airstrike|ceasefire|sanctions? (imposed|announced)|embargo|blockade)\b/i, 50, "geopolitical-shock"],
  [/\b(opec\+?|saudi arabia)\b.*\b(cut|increase|raise|lower|extend)\b.*\b(output|production)\b/i, 48, "opec-supply"],
  [/\b(bitcoin|ethereum|crypto|gold|oil|stocks?|nasdaq|s&p 500|dow)\b.*\b(crash|plunge|plunges|tumbles?|soars?|surges?|jumps?|drops?|falls?|rallies)\b.*\b(\d+(\.\d+)?%|record|all-time)\b/i, 48, "large-market-move"],
  [/\b(sec|cftc|regulators?|court|judge)\b.*\b(approves?|rejects?|bans?|sues?|charges?|halts?|blocks?)\b.*\b(etf|bitcoin|crypto|exchange|stablecoin)\b|\b(etf (approved|rejected))\b/i, 48, "major-regulation"],
  [/\b(binance|coinbase|kraken|bybit|okx)\b.*\b(halt|halts|halted|suspend|suspends|bankrupt|insolv|withdrawals? (paused|halted|frozen))\b/i, 55, "major-exchange-distress"],
  [/\b(defaults?|bankruptcy|bankrupt|collapse|collapses|bailout|rescue package)\b.*\b(bank|sovereign|government|exchange|fund)\b|\b(bank|sovereign)\b.*\b(default|collapse|bailout)\b/i, 52, "systemic-distress"],
  [/\b(emergency meeting|emergency rate|circuit breaker|trading halt|market halt)\b/i, 55, "market-emergency"],
];

function sourceTrust(name: string | undefined, url: string): number {
  const hay = `${name ?? ""} ${url}`.toLowerCase();
  if (/reuters|bloomberg|associated press|apnews/.test(hay)) return 18;
  if (/cnbc|financial times|wall street journal|bbc|al jazeera|federalreserve|ecb\.europa|bls\.gov|bea\.gov/.test(hay)) return 14;
  if (/coindesk|the block|cointelegraph|decrypt|investing|forexlive/.test(hay)) return 8;
  return 3;
}

export function assessBreakingNews(item: BreakingCandidate, now = new Date()): BreakingAssessment {
  const title = item.title.trim();
  const text = `${title} ${item.summary ?? ""}`;
  for (const [pattern, reason] of SUPPRESSORS) {
    if (pattern.test(text)) return { eligible: false, score: 5, critical: false, reasons: [], suppressedBy: reason };
  }

  // A hack is breaking only when it is plausibly systemic: a major venue,
  // a very large stated loss, or halted withdrawals. "Evernode hack" style
  // items stay ordinary report news.
  const hack = /\b(hack|hacked|exploit|breach|stolen|drained)\b/i.test(text);
  const majorVenue = /\b(binance|coinbase|kraken|bybit|okx|bitfinex|gemini|tether|circle|major exchange)\b/i.test(text);
  const largeLoss = /\$\s?(\d{3,}|\d+(\.\d+)?\s?(billion|bn))\b/i.test(text) ||
    /\b(over|more than)\s+\$\s?\d{2,}\s?million\b/i.test(text);
  if (hack && !majorVenue && !largeLoss) {
    return { eligible: false, score: 15, critical: false, reasons: ["minor-security-incident"], suppressedBy: "minor-hack" };
  }

  let score = sourceTrust(item.source_name, item.url);
  const reasons: string[] = [];
  for (const [pattern, points, reason] of STRONG_SIGNALS) {
    if (pattern.test(text)) { score += points; reasons.push(reason); }
  }
  if (hack && (majorVenue || largeLoss)) { score += 50; reasons.push("major-security-incident"); }
  if (/\bbreaking\b/i.test(title)) { score += 5; reasons.push("source-breaking-label"); }
  if ((item.importance ?? 0) >= 5) score += 5;

  const published = item.published_at ? new Date(item.published_at).getTime() : NaN;
  const ageMinutes = Number.isFinite(published) ? (now.getTime() - published) / 60_000 : Infinity;
  if (!Number.isFinite(ageMinutes) || ageMinutes < -10 || ageMinutes > 180) {
    return { eligible: false, score: Math.min(score, 40), critical: false, reasons, suppressedBy: "stale-or-undated" };
  }
  if (ageMinutes <= 30) score += 10;
  else if (ageMinutes <= 90) score += 5;

  score = Math.min(100, score);
  return {
    eligible: reasons.length > 0 && score >= 62,
    score,
    critical: score >= 82,
    reasons,
    ...(reasons.length ? {} : { suppressedBy: "no-strong-signal" }),
  };
}

/** Ranking adjustment for ordinary reports: suppressed items sink. */
export function breakingRankAdjustment(item: BreakingCandidate, now = new Date()): number {
  const a = assessBreakingNews(item, now);
  if (a.suppressedBy === "holiday-closure" || a.suppressedBy === "preview-or-opinion") return -18;
  if (a.suppressedBy === "minor-hack") return -10;
  if (a.eligible) return 10;
  return a.score >= 45 ? 3 : 0;
}

// ---------- Relevance ----------

export function commodityAssets(preferences: unknown): string[] {
  if (!preferences || typeof preferences !== "object" || Array.isArray(preferences)) return ["gold", "oil"];
  const raw = (preferences as Record<string, unknown>).commodities;
  if (!Array.isArray(raw)) return ["gold", "oil"];
  const chosen = raw.filter((x): x is string => x === "gold" || x === "oil");
  return chosen.length ? Array.from(new Set(chosen)) : [];
}

export function newsRelevantToChat(
  item: { market: string; title: string },
  enabledMarkets: string[],
  assetPreferences: unknown,
): boolean {
  if (!enabledMarkets.includes(item.market)) {
    // A USD macro shock is relevant to every priority market, but only when
    // it is classified economy/forex; it never leaks into unrelated chats
    // with no priority market enabled.
    const priority = ["crypto", "forex", "commodities"].some((m) => enabledMarkets.includes(m));
    if (!(priority && ["economy", "forex"].includes(item.market) &&
      /\b(federal reserve|fed|nfp|nonfarm|cpi|inflation|interest rate)\b/i.test(item.title))) return false;
  }
  if (item.market === "commodities") {
    const assets = commodityAssets(assetPreferences);
    const gold = /\b(gold|bullion|xau|silver)\b/i.test(item.title);
    const oil = /\b(oil|crude|brent|wti|opec|natural gas)\b/i.test(item.title);
    if (gold && !oil) return assets.includes("gold");
    if (oil && !gold) return assets.includes("oil");
    return assets.length > 0;
  }
  return true;
}

// ---------- Anti-spam decision ----------

export interface DeliveryHistoryEntry { kind: AlertKind; sentAt: string; dedupeKey?: string }
export interface AlertDecision { allowed: boolean; reason?: "quiet-hours" | "daily-cap" | "cooldown" | "disabled" }

function minutesOfDay(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
}
export function inQuietHours(localMinutes: number, start: string, end: string): boolean {
  const s = minutesOfDay(start), e = minutesOfDay(end);
  if (s === e) return false;
  return s < e ? localMinutes >= s && localMinutes < e : localMinutes >= s || localMinutes < e;
}

export function decideAlertDelivery(args: {
  kind: AlertKind;
  settings: AlertSettings;
  history: DeliveryHistoryEntry[];
  now: Date;
  localMinutes: number;
  critical?: boolean;
  cooldownScope?: string; // e.g. asset symbol for sharp moves
}): AlertDecision {
  const { kind, settings, history, now } = args;
  const enabled = kind === "breaking_news" ? settings.breakingEnabled
    : kind === "sharp_move" ? settings.sharpMovesEnabled
    : settings.calendarEnabled;
  if (!enabled) return { allowed: false, reason: "disabled" };

  if (settings.quietHoursEnabled && inQuietHours(args.localMinutes, settings.quietStart, settings.quietEnd)) {
    if (!(args.critical && settings.quietBypassCritical)) {
      return { allowed: false, reason: "quiet-hours" };
    }
  }

  const cap = kind === "breaking_news" ? settings.breakingDailyCap
    : kind === "sharp_move" ? settings.sharpDailyCap
    : settings.calendarDailyCap;
  const sent = history
    .map((h) => ({ ...h, at: new Date(h.sentAt).getTime() }))
    .filter((h) => Number.isFinite(h.at));
  const sameFamily = sent.filter((h) =>
    kind.startsWith("calendar") ? h.kind.startsWith("calendar") : h.kind === kind);
  const last24h = sameFamily.filter((h) => now.getTime() - h.at < 24 * 3600_000);
  if (last24h.length >= cap) return { allowed: false, reason: "daily-cap" };

  const cooldownMinutes = kind === "breaking_news" ? settings.breakingCooldownMinutes
    : kind === "sharp_move" ? settings.sharpCooldownMinutes : 0;
  if (cooldownMinutes > 0) {
    const scoped = args.cooldownScope
      ? last24h.filter((h) => (h.dedupeKey ?? "").includes(`:${args.cooldownScope}:`))
      : last24h;
    const latest = Math.max(0, ...scoped.map((h) => h.at));
    if (latest && now.getTime() - latest < cooldownMinutes * 60_000) {
      return { allowed: false, reason: "cooldown" };
    }
  }
  return { allowed: true };
}

// ---------- Sharp moves ----------

export interface PriceObservation {
  asset: "BTC" | "GOLD" | "BRENT" | "WTI";
  price: number;
  observedAt: string;
  source: string;
  sourceUrl?: string;
}
export const SHARP_THRESHOLDS: Record<PriceObservation["asset"], number> = {
  BTC: 3, GOLD: 1, BRENT: 2, WTI: 2,
};
export interface SharpMove {
  asset: PriceObservation["asset"];
  current: PriceObservation;
  baseline: PriceObservation;
  changePct: number;
  threshold: number;
  critical: boolean;
}

/**
 * A move is only real with two timestamped observations about an hour
 * apart and a fresh current price. Daily/delayed series can never pass:
 * their newest point is stale, and no baseline is invented.
 */
export function evaluateSharpMove(
  observations: PriceObservation[],
  asset: PriceObservation["asset"],
  now = new Date(),
): SharpMove | null {
  const rows = observations
    .filter((o) => o.asset === asset && Number.isFinite(o.price) && o.price > 0)
    .map((o) => ({ ...o, at: new Date(o.observedAt).getTime() }))
    .filter((o) => Number.isFinite(o.at))
    .sort((a, b) => a.at - b.at);
  const current = rows.at(-1);
  if (!current) return null;
  const ageMs = now.getTime() - current.at;
  if (ageMs < -5 * 60_000 || ageMs > 10 * 60_000) return null;
  const target = current.at - 60 * 60_000;
  const baseline = rows
    .filter((o) => Math.abs(o.at - target) <= 15 * 60_000 && o.at < current.at)
    .sort((a, b) => Math.abs(a.at - target) - Math.abs(b.at - target))[0];
  if (!baseline) return null;
  const changePct = ((current.price - baseline.price) / baseline.price) * 100;
  const threshold = SHARP_THRESHOLDS[asset];
  if (Math.abs(changePct) < threshold) return null;
  return {
    asset,
    current,
    baseline,
    changePct,
    threshold,
    critical: Math.abs(changePct) >= threshold * 1.5,
  };
}

export function sharpMoveRelevant(
  asset: PriceObservation["asset"],
  enabledMarkets: string[],
  assetPreferences: unknown,
): boolean {
  if (asset === "BTC") return enabledMarkets.includes("crypto");
  if (!enabledMarkets.includes("commodities")) return false;
  const assets = commodityAssets(assetPreferences);
  return asset === "GOLD" ? assets.includes("gold") : assets.includes("oil");
}

// ---------- Formatting ----------

export function escapeAlertHtml(value: string): string {
  return String(value).replace(/[&<>"]/g, (ch) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;",
  })[ch]!);
}
export function displayAlertSource(name: string | undefined, url?: string): string {
  let clean = (name ?? "").trim();
  while (/(?:[\s\-–—|:·]+)(?:rss|atom|feed|xml)$/i.test(clean)) {
    clean = clean.replace(/(?:[\s\-–—|:·]+)(?:rss|atom|feed|xml)$/i, "").trim();
  }
  if (clean && !/^(rss|atom|feed|xml)$/i.test(clean)) return clean;
  try { return url ? new URL(url).hostname.replace(/^www\./, "") : "GMIB"; }
  catch { return "GMIB"; }
}
function safeHref(url: string | undefined): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed.toString() : null;
  } catch { return null; }
}
function sourceLine(lang: AlertLang, name: string | undefined, url: string | undefined, timeText: string): string {
  const rawName = displayAlertSource(name, url);
  const faNames: Record<string, string> = {
    "Federal Reserve": "فدرال رزرو", "Census Bureau": "ادارهٔ سرشماری آمریکا",
    "Reuters World": "Reuters", "CNBC Economy": "CNBC",
    "Investing.com Forex": "Investing.com", "Investing.com Commodities": "Investing.com",
    "Al Jazeera Economy": "Al Jazeera",
  };
  const shownName = lang === "fa" ? (faNames[rawName] ?? rawName) : rawName;
  const label = /[\u0600-\u06FF]/.test(shownName) ? isolateAuto(escapeAlertHtml(shownName)) : isolateLtr(escapeAlertHtml(shownName));
  const href = safeHref(url);
  const linked = href ? `<a href="${escapeAlertHtml(href)}">${label}</a>` : label;
  return `${lang === "fa" ? "منبع" : "Source"}: ${linked}${timeText ? ` · ${isolateAuto(escapeAlertHtml(timeText))}` : ""}`;
}
export type AlertHashtagKind = "breaking" | "calendar" | "sharp";

export function alertHashtags(
  market: string,
  lang: AlertLang,
  kind: AlertHashtagKind = "breaking",
): string {
  const tag: Record<string, { fa: string; en: string }> = {
    crypto: { fa: "#کریپتو", en: "#Crypto" },
    forex: { fa: "#فارکس", en: "#Forex" },
    commodities: { fa: "#طلا_و_نفت", en: "#GoldAndOil" },
    gold: { fa: "#طلا", en: "#Gold" },
    oil: { fa: "#نفت", en: "#Oil" },
    stocks: { fa: "#سهام", en: "#Stocks" },
    economy: { fa: "#اقتصاد", en: "#Economy" },
    iranian: { fa: "#بازار_ایران", en: "#IranMarkets" },
  };
  const kindTag: Record<AlertHashtagKind, { fa: string; en: string }> = {
    breaking: { fa: "#خبر_فوری", en: "#BreakingNews" },
    calendar: { fa: "#تقویم_اقتصادی", en: "#EconomicCalendar" },
    sharp: { fa: "#حرکت_بازار", en: "#MarketMove" },
  };
  const marketTag = (tag[market] ?? tag.economy)[lang];
  return lang === "fa"
    ? `${marketTag} ${kindTag[kind].fa} #اخبار_بازار #GMIB`
    : `${marketTag} ${kindTag[kind].en} #MarketNews #GMIB`;
}

export interface AlertButton {
  text: string;
  url: string;
}

function safeAlertUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" ? url.toString() : null;
  } catch {
    return null;
  }
}

export function buildAlertButtons(args: {
  kind: AlertHashtagKind;
  lang: AlertLang;
  sourceUrl?: string | null;
  privateUrl?: string | null;
  relatedNewsUrl?: string | null;
  chatType?: string;
  botUsername?: string | null;
  supportAvailable?: boolean;
}): AlertButton[][] {
  // Channels are ordinary-facing: no feature/action buttons, only share
  // and voluntary support in private chat.
  if (args.chatType === "channel") {
    return buildShareSupportButtons({
      lang: args.lang,
      botUsername: args.botUsername,
      supportAvailable: args.supportAvailable,
    });
  }
  const fa = args.lang === "fa";
  const privateUrl = safeAlertUrl(args.privateUrl);
  const relatedNewsUrl = safeAlertUrl(args.relatedNewsUrl);
  const row: AlertButton[] = [];
  // No source button in any chat: the source name in the message is the link.
  if (args.kind === "breaking") {
    if (privateUrl) row.push({ text: fa ? "🤖 چرا مهم است؟" : "🤖 Why it matters", url: privateUrl });
  } else if (args.kind === "calendar") {
    if (privateUrl) row.push({ text: fa ? "🗓 تقویم اقتصادی" : "🗓 Economic calendar", url: privateUrl });
  } else {
    if (privateUrl) row.push({ text: fa ? "💹 قیمت کنونی" : "💹 Current price", url: privateUrl });
    if (relatedNewsUrl) row.push({ text: fa ? "📰 خبرهای مرتبط" : "📰 Related headlines", url: relatedNewsUrl });
  }
  return row.length ? [row] : [];
}

const MARKET_SQUARE: Record<string, string> = {
  crypto: "🟧", forex: "🟦", stocks: "🟩", iranian: "🟩", economy: "🟪", commodities: "🟨", gold: "🟨", oil: "🟫",
};

export function formatBreakingAlert(args: {
  lang: AlertLang; market: string; title: string; summary?: string | null;
  sourceName?: string; url: string; timeText: string; critical?: boolean;
}): string {
  const fa = args.lang === "fa";
  const square = MARKET_SQUARE[args.market] ?? "🟪";
  const rawSummary = (args.summary ?? "").replace(/\s+/g, " ").trim();
  const summary = rawSummary.length <= 280 ? rawSummary : (() => {
    const cut = rawSummary.slice(0, 279);
    const boundary = cut.lastIndexOf(" ");
    return `${(boundary > 160 ? cut.slice(0, boundary) : cut).trimEnd()}…`;
  })();
  const title = fa && !/[\u0600-\u06FF]/.test(args.title)
    ? `[${headlineTopicFa(args.title)}] ${args.title.trim()}`
    : args.title.trim();
  const body = [
    escapeAlertHtml(title),
    ...(summary ? ["", escapeAlertHtml(summary)] : []),
    "",
    sourceLine(args.lang, args.sourceName, args.url, args.timeText),
  ].join("\n");
  return normalizeTelegramMessage([
    `${square} ${args.critical ? "🔴" : "🟠"} <b>${fa ? (args.critical ? "خبر فوری بسیار مهم" : "خبر فوری") : (args.critical ? "Critical breaking news" : "Breaking news")}</b>`,
    "",
    "",
    `<blockquote>${body}</blockquote>`,
    "",
    "",
    `${square} GMIB | ${fa ? "اخبار بازار" : "Market News"} · ${fa ? "این پیام صرفاً اطلاع‌رسانی است و توصیهٔ خرید یا فروش نیست" : "Information only, not buy/sell advice"}`,
    "",
    alertHashtags(args.market, args.lang, "breaking"),
  ].join("\n"), args.lang);
}

export function formatCalendarAlert(args: {
  lang: AlertLang; kind: "warning30" | "warning15" | "result";
  title: string; titleFa?: string; currency: string; timeText: string;
  forecast?: string; previous?: string; actual?: string;
  sourceName: string; url?: string; market?: string;
  impact?: string; resultNote?: string; official?: boolean;
}): string {
  const fa = args.lang === "fa";
  const market = args.market ?? "forex";
  const square = MARKET_SQUARE[market] ?? "🟦";
  const heading = args.kind === "result"
    ? (fa ? "نتیجه رویداد اقتصادی" : "Economic data release")
    : args.kind === "warning15"
      ? (fa ? "هشدار ۱۵ دقیقه‌ای رویداد بسیار مهم" : "15-minute warning: very important event")
      : (fa ? "هشدار ۳۰ دقیقه‌ای رویداد اقتصادی" : "30-minute economic event warning");
  const title = fa && args.titleFa ? args.titleFa : args.title;
  const rows: string[] = [
    `${isolateAuto(escapeAlertHtml(title))} · ${isolateLtr(escapeAlertHtml(args.currency))}`,
    "",
    `${fa ? "زمان انتشار" : "Release time"}: ${isolateAuto(escapeAlertHtml(args.timeText))}`,
    ...(args.impact ? ["", `${fa ? "اهمیت رویداد" : "Expected impact"}: ${isolateAuto(escapeAlertHtml(args.impact))}`] : []),
    "",
  ];
  if (args.kind === "result") {
    if (args.actual) rows.push(`${fa ? "رقم منتشرشده" : "Actual"}: <b>${isolateLtr(escapeAlertHtml(args.actual))}</b>`);
    if (!args.official && args.forecast) rows.push(`${fa ? "پیش‌بینی تحلیلگران" : "Forecast"}: ${isolateLtr(escapeAlertHtml(args.forecast))}`);
    if (args.previous) rows.push(`${fa ? "رقم قبلی" : "Previous"}: ${isolateLtr(escapeAlertHtml(args.previous))}`);
    if (args.official) rows.push(fa ? "منبع رسمی · بدون پیش‌بینی تحلیلگران" : "Official source · no consensus forecast");
    if (args.actual && args.forecast && !args.official) {
      rows.push("", fa
        ? "رقم منتشرشده را با پیش‌بینی تحلیلگران مقایسه کنید؛ اثر آن به جزئیات گزارش و واکنش بازار بستگی دارد."
        : "Compare actual with forecast above; market impact depends on the full release.");
    }
  } else {
    if (!args.official && args.forecast) rows.push(`${fa ? "پیش‌بینی تحلیلگران" : "Forecast"}: ${isolateLtr(escapeAlertHtml(args.forecast))}`);
    if (args.previous) rows.push(`${fa ? "رقم قبلی" : "Previous"}: ${isolateLtr(escapeAlertHtml(args.previous))}`);
    if (args.official) rows.push(fa ? "منبع رسمی · بدون پیش‌بینی تحلیلگران" : "Official source · no consensus forecast");
    if (args.resultNote) rows.push(escapeAlertHtml(args.resultNote));
    rows.push("", fa
      ? "ممکن است بازار در کوتاه‌مدت نوسان کند؛ این هشدار توصیهٔ معاملاتی نیست."
      : "Expect possible short-term volatility; this is not trading advice.");
  }
  rows.push("", sourceLine(args.lang, args.sourceName, args.url, ""));
  const headingIcon = args.kind === "result" ? "🟢" : args.kind === "warning15" ? "🔴" : "🟠";
  return normalizeTelegramMessage([
    `${square} ${headingIcon} <b>${heading}</b>`,
    "",
    "",
    `<blockquote>${rows.join("\n")}</blockquote>`,
    "",
    "",
    `${square} GMIB | ${fa ? "اخبار بازار" : "Market News"}`,
    "",
    alertHashtags(market, args.lang, "calendar"),
  ].join("\n"), args.lang);
}

export function formatSharpMoveAlert(args: {
  lang: AlertLang; move: SharpMove; timeText: string; baselineTimeText: string;
}): string {
  const fa = args.lang === "fa";
  const { move } = args;
  const names: Record<PriceObservation["asset"], { fa: string; en: string; market: string }> = {
    BTC: { fa: "بیت‌کوین BTC", en: "Bitcoin BTC", market: "crypto" },
    GOLD: { fa: "طلای جهانی XAU/USD", en: "Gold XAU/USD", market: "gold" },
    BRENT: { fa: "نفت برنت", en: "Brent crude", market: "oil" },
    WTI: { fa: "نفت WTI", en: "WTI crude", market: "oil" },
  };
  const meta = names[move.asset];
  const up = move.changePct >= 0;
  const square = MARKET_SQUARE[meta.market];
  const fmt = (n: number) => new Intl.NumberFormat("en-US", {
    minimumFractionDigits: 2, maximumFractionDigits: 2,
  }).format(n);
  const body = [
    `${up ? "🟢 ▲" : "🔴 ▼"} ${isolateAuto(escapeAlertHtml(meta[args.lang]))} · ${isolateLtr(`${up ? "+" : ""}${move.changePct.toFixed(2)}%`)} ${fa ? "طی حدود یک ساعت" : "in about one hour"}`,
    "",
    `${fa ? "قیمت کنونی" : "Current"}: ${isolateLtr(`${fmt(move.current.price)} USD`)} · ${isolateAuto(escapeAlertHtml(args.timeText))}`,
    "",
    `${fa ? "قیمت حدود یک ساعت قبل" : "About one hour ago"}: ${isolateLtr(`${fmt(move.baseline.price)} USD`)} · ${isolateAuto(escapeAlertHtml(args.baselineTimeText))}`,
    "",
    sourceLine(args.lang, move.current.source, move.current.sourceUrl, ""),
  ].join("\n");
  return normalizeTelegramMessage([
    `${square} ${move.critical ? "🔴" : "🟠"} <b>${fa ? "جهش یا افت شدید قیمت" : "Sharp market move"}</b>`,
    "",
    "",
    `<blockquote>${body}</blockquote>`,
    "",
    "",
    `${square} GMIB | ${fa ? "اخبار بازار" : "Market News"} · ${fa ? "این پیام صرفاً اطلاع‌رسانی است و توصیهٔ خرید یا فروش نیست" : "Information only, not buy/sell advice"}`,
    "",
    alertHashtags(meta.market, args.lang, "sharp"),
  ].join("\n"), args.lang);
}

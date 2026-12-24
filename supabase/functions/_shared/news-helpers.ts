// Pure RSS/news helpers shared by the news-collector Edge Function and tests.
// Keep this module free of Deno, Supabase, and network dependencies.

export type Category = { market: string; topic: string; importance: number; isBreaking: boolean };

export function decodeEntities(value: string): string {
  return value
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&amp;/gi, "&").replace(/&lt;/gi, "<").replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([\da-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)));
}

export function extractTag(block: string, tag: string): string | null {
  const escaped = tag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = block.match(new RegExp("<" + escaped + "(?:\\s[^>]*)?>([\\s\\S]*?)</" + escaped + "\\s*>", "i"));
  return match ? decodeEntities(match[1]).trim() : null;
}

export function cleanSummary(value: string | null): string | null {
  if (!value) return null;
  const text = decodeEntities(value)
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return text ? text.slice(0, 2000) : null;
}

export function splitFeedItems(xml: string): string[] {
  const matches = xml.match(/<(?:item|entry)\b[^>]*>[\s\S]*?<\/(?:item|entry)\s*>/gi);
  return matches ?? [];
}

export function extractLink(item: string): string | null {
  const textLink = extractTag(item, "link");
  if (textLink) return textLink;
  const atomLink = item.match(/<link\b[^>]*\bhref=["']([^"']+)["'][^>]*\/?\s*>/i)?.[1];
  return atomLink ? decodeEntities(atomLink).trim() : null;
}

export function normalizeUrl(raw: string): string | null {
  try {
    const url = new URL(raw.trim());
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    url.hash = "";
    return url.toString();
  } catch {
    return null;
  }
}

export function validPublishedAt(raw: string | null): string | null {
  if (!raw) return null;
  const date = new Date(raw);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

export function isRelevantTitle(title: string, sourceCategory: string): boolean {
  const t = title.toLowerCase();
  const category = sourceCategory.toLowerCase();
  const financeTerms = ["market", "stock", "share", "equity", "bond", "yield", "investor", "investment", "trading", "earning", "revenue", "profit", "loss", "ipo", "etf", "fund", "central bank", "federal reserve", "fed ", "ecb", "bank of england", "interest rate", "inflation", "cpi", "pce", "gdp", "economic growth", "recession", "unemployment", "payroll", "currency", "forex", "exchange rate", "bitcoin", "crypto", "oil price", "gold price", "commodit", "tariff", "trade deal", "export", "import", "sanction", "layoff", "worker", "employment", "debt", "deficit", "budget", "fiscal", "monetary policy"];
  const iranSignal = ["iran", "iranian", "tehran", "toman", "rial"].some((term) => t.includes(term));
  const hasFinanceSignal = financeTerms.some((term) => t.includes(term));

  // Dedicated market feeds are trusted by their declared subject;
  // broad economy feeds must contain a clear financial/economic signal.
  if (["crypto", "forex", "commodities"].includes(category)) return true;
  if (category === "iranian") return iranSignal && hasFinanceSignal;
  if (category === "stocks") return hasFinanceSignal;
  return hasFinanceSignal;
}

export function categorize(title: string, sourceCategory: string): Category {
  const t = title.toLowerCase();
  const has = (pattern: RegExp) => pattern.test(t);

  // Strong subject signals take precedence over a broad source category.
  let market = sourceCategory || "economy";
  if (has(/\b(bitcoin|btc|ethereum|eth|crypto|cryptocurrency|altcoin|binance|coinbase|stablecoin|tether|usdt|solana|xrp)\b/)) {
    market = "crypto";
  } else if (has(/\b(gold|bullion|silver|copper|platinum|palladium|oil|crude|brent|wti|natural gas|commodit)\b/)) {
    market = "commodities";
  } else if (has(/\b(iran|iranian|rial|toman|tehran|tsetmc|tehran stock exchange)\b/)) {
    market = "iranian";
  } else if (has(/\b(nasdaq|s&p 500|sp500|dow jones|stocks?|shares|equities|ipo|earnings|ftse|nikkei)\b/)) {
    market = "stocks";
  } else if (has(/\b(forex|foreign exchange|eur\/usd|gbp\/usd|usd\/jpy|dxy|currency pair|exchange rate|fx market)\b/)) {
    market = "forex";
  } else if (!["crypto", "forex", "stocks", "iranian", "economy", "commodities"].includes(market)) {
    market = "economy";
  }

  let topic = "general";
  if (has(/\b(hack|exploit|breach|cyberattack|security)\b/)) topic = "security";
  else if (has(/\b(etf|institutional|fund|asset manager)\b/)) topic = "institutional";
  else if (has(/\b(regulat|sec |cftc|legislation|law|ban)\b/)) topic = "regulation";
  else if (has(/\b(rate decision|interest rate|inflation|cpi|pce|jobs report|payrolls|gdp)\b/)) topic = "macro";
  else if (has(/\b(exchange|trading platform)\b/)) topic = "exchange";

  // Slice 6: "breaking" is reserved for plausibly market-moving events.
  // Holiday closures and minor hacks must never inherit importance 5;
  // worker-tick re-scores with assessBreakingNews before any alert.
  const suppressed = /\b(markets?|exchanges?)\s+(closed|closure|holiday)|closed over the .*holiday|holiday schedule/.test(t);
  const hack = /\b(hack|exploit|breach)\b/.test(t);
  const majorHack = hack && (/\b(binance|coinbase|kraken|bybit|okx|tether|circle|major exchange)\b/.test(t) || /\$\s?(\d{3,}|\d+(\.\d+)?\s?(billion|bn))\b/.test(t));
  const breaking = !suppressed && (majorHack ||
    /\b(emergency rate|rate decision|surprise rate|circuit breaker|trading halt)\b/.test(t) ||
    /\b(bitcoin|crypto|gold|oil|stocks?|nasdaq)\b.*\b(crash|plunge|soars?|surges?)\b.*\b\d+(\.\d+)?%/.test(t));
  const importance = suppressed ? 1 : hack && !majorHack ? 2 : breaking ? 5 : 3;
  return { market, topic, importance, isBreaking: breaking };
}

import type { AiSourceDocument } from "./types.ts";

const STOP_WORDS = new Set([
  "the", "and", "for", "with", "what", "why", "how", "when", "today",
  "news", "market", "price", "latest", "about", "this", "that",
  "چی", "چرا", "چطور", "امروز", "خبر", "اخبار", "بازار", "قیمت",
  "درباره", "این", "آن", "را", "در", "از", "به", "با", "است", "شد",
]);

const ALIASES: Record<string, string[]> = {
  "بیت‌کوین": ["bitcoin", "btc"],
  "بیت کوین": ["bitcoin", "btc"],
  "طلا": ["gold", "xau"],
  "نفت": ["oil", "brent", "wti", "crude", "opec"],
  "دلار": ["dollar", "usd", "dxy"],
  "تورم": ["inflation", "cpi", "pce"],
  "بهره": ["rate", "federal reserve", "fed", "fomc"],
  "فدرال": ["federal reserve", "fed", "fomc"],
};

export function questionTerms(question: string): string[] {
  const normalized = question.toLowerCase();
  const terms = normalized
    .replace(/[^\p{L}\p{N}\s/-]/gu, " ")
    .split(/\s+/)
    .filter((term) => term.length >= 3 && !STOP_WORDS.has(term));
  for (const [alias, expansions] of Object.entries(ALIASES)) {
    if (normalized.includes(alias)) terms.push(...expansions);
  }
  return Array.from(new Set(terms)).slice(0, 16);
}

/** Small deterministic retriever; replaceable by embeddings later. */
export function rankDocumentsForQuestion(
  question: string,
  documents: AiSourceDocument[],
  limit = 6,
  now = new Date(),
): AiSourceDocument[] {
  const terms = questionTerms(question);
  return documents
    .map((doc) => {
      const haystack = `${doc.title} ${doc.summary ?? ""} ${doc.market ?? ""}`
        .toLowerCase();
      let score = (doc.importance ?? 1) * 2 + (doc.isBreaking ? 4 : 0);
      for (const term of terms) {
        if (haystack.includes(term)) score += term.length >= 5 ? 8 : 5;
      }
      const published = doc.publishedAt ? new Date(doc.publishedAt).getTime() : 0;
      if (published) {
        const ageHours = Math.max(0, (now.getTime() - published) / 3_600_000);
        score += Math.max(0, 12 - ageHours / 6);
      }
      return { doc, score };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map(({ doc }) => doc);
}

const MARKET_PATTERNS: Array<[string, RegExp]> = [
  ["commodities", /(طلا|gold|xau|نفت|oil|brent|wti|opec|اوپک)/i],
  ["crypto", /(بیت.?کوین|bitcoin|btc|اتریوم|ethereum|eth|کریپتو|crypto|solana|سولانا|xrp|bnb)/i],
  ["forex", /(فارکس|forex|eur\/usd|gbp\/usd|usd\/jpy|یورو|پوند|ین|dxy|شاخص دلار)/i],
  ["economy", /(تورم|inflation|cpi|pce|نرخ بهره|فدرال|federal reserve|fomc|nfp|اشتغال|gdp|رشد اقتصادی)/i],
  ["stocks", /(سهام|stocks?|s&p|nasdaq|داوجونز|بورس آمریکا)/i],
  ["iranian", /(بورس تهران|شاخص کل|بازار ایران)/i],
];

/** Explicit asset/market in the question wins over a saved favorite. */
export function detectQuestionMarket(question: string): string | undefined {
  return MARKET_PATTERNS.find(([, pattern]) => pattern.test(question))?.[0];
}

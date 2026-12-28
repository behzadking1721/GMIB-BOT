import type { AiOutput, AiTaskInput } from "./types.ts";

const ADVICE_PATTERNS = [
  /\b(buy|sell|short|long)\s+(now|immediately|this|btc|bitcoin|gold|oil)\b/i,
  /\b(entry|exit|stop[- ]?loss|take[- ]?profit|leverage)\b/i,
  /(خرید|فروش)\s+(کن|کنید|بزن|بزنید)/,
  /(سیگنال|حد ضرر|حد سود|ورود به معامله|خروج از معامله)/,
  /(قطعاً|حتماً|بدون شک).{0,40}(رشد|افت|صعود|نزول|بالا|پایین)/,
  /\b(will|guaranteed to)\s+(rise|fall|pump|crash|moon)\b/i,
];

function cleanText(value: unknown, max: number): string {
  return String(value ?? "")
    .replace(/<[^>]*>/g, " ")
    .replace(/https?:\/\/\S+/gi, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

function extractJson(text: string): unknown {
  const trimmed = text.trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/, "");
  const candidates = [trimmed];
  const start = trimmed.indexOf("{");
  if (start >= 0) {
    // First balanced object only: models occasionally append prose or a
    // second object after otherwise valid JSON.
    let depth = 0, inString = false, escaped = false;
    for (let i = start; i < trimmed.length; i++) {
      const ch = trimmed[i];
      if (inString) {
        if (escaped) escaped = false;
        else if (ch === "\\") escaped = true;
        else if (ch === '"') inString = false;
        continue;
      }
      if (ch === '"') inString = true;
      else if (ch === "{") depth++;
      else if (ch === "}" && --depth === 0) {
        candidates.push(trimmed.slice(start, i + 1));
        break;
      }
    }
  }
  for (const candidate of candidates) {
    try { return JSON.parse(candidate); } catch { /* try repair below */ }
    try {
      return JSON.parse(candidate.replace(/,\s*([}\]])/g, "$1"));
    } catch { /* next candidate */ }
  }
  throw new Error("ai_output_not_json");
}

export function validateAiOutput(
  rawText: string,
  input: AiTaskInput,
): AiOutput {
  const parsed = extractJson(rawText) as Record<string, unknown>;
  const maxText = input.task === "news_summary" ? 700
    : input.task === "why_important" ? 1_000 : 1_400;
  const text = cleanText(parsed.text, maxText);
  const headline = cleanText(parsed.headline, 220);
  if (text.length < 12) throw new Error("ai_output_too_short");
  if (input.language === "fa") {
    // Gibberish guard: invented compounds seen live, repeated words, and
    // numbers that do not exist in the source document.
    const GIBBERISH = /(فدرال\s*سوزن|سودآوری\s+فدرال|سوزن\s+درصدی|فورچس|یان\s+ژاپن|یون\s+به\s+پایین|احتمالاً\s+است|بازخوردی\s+نشان\s+ندهد)/;
    if (GIBBERISH.test(text) || (headline && GIBBERISH.test(headline))) {
      throw new Error("ai_output_gibberish");
    }
    const sourceText = input.documents.map((d) => `${d.title} ${d.summary ?? ""}`).join(" ");
    if (/\b(yen|jpy|japanese yen)\b/i.test(sourceText) &&
        /(?:^|\s)یون(?:\s|$)/.test(`${headline} ${text}`)) {
      throw new Error("ai_output_gibberish");
    }
    const words = text.split(/\s+/);
    if (words.some((w, i) => w.length > 2 && w === words[i + 1])) {
      throw new Error("ai_output_gibberish");
    }
    const normDigits = (v: string) => v
      .replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d)))
      .replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)))
      .replace(/٫/g, ".").replace(/٬/g, "");
    const sourceNumbers = new Set(
      (normDigits(input.documents.map((d) => `${d.title} ${d.summary ?? ""}`).join(" "))
        .match(/\d+(?:\.\d+)?/g) ?? []),
    );
    const outputNumbers = normDigits(`${headline} ${text}`).match(/\d+(?:\.\d+)?/g) ?? [];
    // Years and small counts are often spelled out in the source; only
    // flag decimal/large figures that appear nowhere in the document.
    const invented = outputNumbers.filter((n) =>
      (n.includes(".") || Number(n) >= 100) && !sourceNumbers.has(n) &&
      !Array.from(sourceNumbers).some((src) => Math.abs(Number(src) - Number(n)) < 0.051));
    if (invented.length) throw new Error("ai_output_invented_number");
    if (input.task === "news_summary" && !headline) {
      throw new Error("ai_output_missing_headline");
    }
    const persianRatio = (value: string) => {
      const faLetters = (value.match(/[\u0600-\u06FF]/g) ?? []).length;
      const latinLetters = (value.match(/[A-Za-z]/g) ?? []).length;
      return faLetters + latinLetters ? faLetters / (faLetters + latinLetters) : 0;
    };
    if (persianRatio(text) <= 0.6 || (headline && persianRatio(headline) <= 0.6)) {
      throw new Error("ai_output_not_persian");
    }
  }
  if (ADVICE_PATTERNS.some((pattern) => pattern.test(text) ||
      (headline && pattern.test(headline)))) {
    throw new Error("ai_output_contains_advice");
  }
  const allowedIds = new Set(input.documents.map((doc) => doc.id));
  const rawIds = Array.isArray(parsed.source_ids) ? parsed.source_ids : [];
  const sourceIds = Array.from(new Set(
    rawIds.filter((id): id is string => typeof id === "string" && allowedIds.has(id)),
  ));
  const insufficientEvidence = parsed.insufficient_evidence === true;
  if (!insufficientEvidence && input.documents.length && sourceIds.length === 0) {
    throw new Error("ai_output_missing_sources");
  }
  return {
    text,
    headline: headline || undefined,
    sourceIds,
    insufficientEvidence,
  };
}

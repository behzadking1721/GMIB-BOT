import type { AiOutput, AiTaskInput } from "../types.ts";

const FA_DIGITS = "۰۱۲۳۴۵۶۷۸۹";
function faNumber(value: number): string {
  return String(value).replace(/\d/g, (digit) => FA_DIGITS[Number(digit)]);
}
function clean(value: string | null | undefined, max: number): string {
  return String(value ?? "")
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

/**
 * Deterministic no-AI fallback. It never synthesizes a cause or answer:
 * summaries reuse the feed summary, why-important explains only the
 * editorial importance signal, and Q&A lists matching sourced headlines.
 */
export function extractiveFallback(input: AiTaskInput): AiOutput {
  const docs = input.documents.slice(0, 6);
  const fa = input.language === "fa";
  if (!docs.length) {
    return {
      text: fa
        ? "در خبرهای تازه‌ی GMIB شواهد کافی برای پاسخ مطمئن پیدا نشد."
        : "GMIB's fresh headlines do not contain enough evidence for a reliable answer.",
      sourceIds: [],
      insufficientEvidence: true,
    };
  }
  if (input.task === "news_summary") {
    const doc = docs[0];
    const rawSummary = clean(doc.summary, 420);
    const summary = fa && !/[\u0600-\u06FF]/.test(rawSummary) ? "" : rawSummary;
    return {
      headline: fa && !/[\u0600-\u06FF]/.test(doc.title) ? undefined : clean(doc.title, 220),
      text: summary || (fa
        ? "خلاصه‌ی فارسی این خبر فعلاً در دسترس نیست؛ عنوان و منبع خبر را ببین."
        : "A summary is not available yet; see the headline and source."),
      sourceIds: [doc.id],
      insufficientEvidence: !summary,
    };
  }
  if (input.task === "why_important") {
    const doc = docs[0];
    const importance = doc.importance ?? 1;
    return {
      text: fa
        ? `اهمیت این خبر در رتبه‌بندی GMIB ${faNumber(importance)} از ۵ است${doc.isBreaking ? " و به‌عنوان خبر فوری مشخص شده است" : ""}.`
        : `GMIB ranks this headline ${importance}/5${doc.isBreaking ? " and flags it as breaking" : ""}.`,
      sourceIds: [doc.id],
    };
  }
  const headlines = docs.slice(0, 4)
    .map((doc, index) => `${fa ? faNumber(index + 1) : index + 1}. ${clean(doc.title, 220)}`)
    .join("\n");
  return {
    text: fa
      ? `مرتبط‌ترین خبرهای تازه:\n${headlines}`
      : `Most relevant fresh headlines:\n${headlines}`,
    sourceIds: docs.slice(0, 4).map((doc) => doc.id),
    insufficientEvidence: true,
  };
}

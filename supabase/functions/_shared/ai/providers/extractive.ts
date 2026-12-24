import type { AiOutput, AiTaskInput } from "../types.ts";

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
    const summary = clean(doc.summary, 420);
    return {
      headline: clean(doc.title, 220),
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
        ? `این خبر در رتبه‌بندی GMIB اهمیت ${importance} از ۵ دارد${doc.isBreaking ? " و به‌عنوان خبر فوری علامت خورده است" : ""}. برای اثر دقیق بر بازار، متن و منبع خبر را بررسی کن؛ GMIB بدون شواهد کافی جهت حرکت قیمت را حدس نمی‌زند.`
        : `GMIB ranks this headline ${importance}/5${doc.isBreaking ? " and flags it as breaking" : ""}. Check the source for market impact; GMIB does not guess price direction without enough evidence.`,
      sourceIds: [doc.id],
    };
  }
  const headlines = docs.slice(0, 4)
    .map((doc, index) => `${index + 1}. ${clean(doc.title, 220)}`)
    .join("\n");
  return {
    text: fa
      ? `پاسخ هوش مصنوعی فعلاً در دسترس نیست. مرتبط‌ترین خبرهای تازه:\n${headlines}`
      : `AI answering is temporarily unavailable. Most relevant fresh headlines:\n${headlines}`,
    sourceIds: docs.slice(0, 4).map((doc) => doc.id),
    insufficientEvidence: true,
  };
}

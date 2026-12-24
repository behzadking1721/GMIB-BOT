import { escapeTelegramHtml } from "../onboarding.ts";
import type { AiServiceResult, AiSourceDocument, AiTaskInput } from "./types.ts";

function safeUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:"
      ? url.toString()
      : null;
  } catch {
    return null;
  }
}

function displaySourceName(value: string | null | undefined): string {
  let name = String(value ?? "").trim();
  while (/(?:[\s\-–—|:·]+)(?:rss|atom|feed|xml)$/i.test(name)) {
    name = name.replace(/(?:[\s\-–—|:·]+)(?:rss|atom|feed|xml)$/i, "").trim();
  }
  return /^(?:rss|atom|feed|xml)$/i.test(name) ? "" : name;
}

export function formatAiTelegramMessage(args: {
  input: AiTaskInput;
  result: AiServiceResult;
}): string {
  const { input, result } = args;
  const fa = input.language === "fa";
  const title = input.task === "why_important"
    ? (fa ? "🤖 چرا این خبر مهم است؟" : "🤖 Why this matters")
    : input.task === "grounded_qa"
      ? (fa ? "🤖 پاسخ GMIB" : "🤖 GMIB answer")
      : (fa ? "🤖 خلاصه خبر" : "🤖 News summary");
  const byId = new Map(input.documents.map((doc) => [doc.id, doc]));
  const sources = result.output.sourceIds
    .map((id) => byId.get(id))
    .filter((doc): doc is AiSourceDocument => Boolean(doc))
    .slice(0, 4)
    .map((doc) => {
      const name = displaySourceName(doc.sourceName) || (fa ? "منبع" : "Source");
      const url = safeUrl(doc.url);
      return url
        ? `<a href="${escapeTelegramHtml(url)}">${escapeTelegramHtml(name)}</a>`
        : escapeTelegramHtml(name);
    });
  const originNote = result.origin === "fallback"
    ? (fa
        ? "هوش مصنوعی فعلاً در دسترس نیست؛ این پاسخ بدون AI و فقط از خبرهای موجود ساخته شده."
        : "AI is temporarily unavailable; this no-AI answer uses only the headlines below.")
    : (fa
        ? "خلاصه با هوش مصنوعی از منابع زیر ساخته شده؛ ممکن است خطا داشته باشد."
        : "AI-generated from the sources below; it may contain errors.");
  return [
    `<b>${title}</b>`,
    result.output.headline
      ? `<b>${escapeTelegramHtml(result.output.headline)}</b>`
      : "",
    `<blockquote>${escapeTelegramHtml(result.output.text)}</blockquote>`,
    sources.length
      ? `${fa ? "منبع" : "Source"}: ${sources.join(" · ")}`
      : "",
    `<i>${originNote} ${fa ? "اطلاع‌رسانی است، نه توصیه خرید یا فروش." : "Information only, not buy/sell advice."}</i>`,
    result.quota ? `🤖 ${result.quota.used}/${result.quota.total}` : "",
    fa ? "#اخبار_بازار #GMIB" : "#MarketNews #GMIB",
  ].filter(Boolean).join("\n\n").slice(0, 3900);
}

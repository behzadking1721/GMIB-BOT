import { headlineTopicFa } from "../market-data.ts";
import { escapeTelegramHtml } from "../onboarding.ts";
import {
  isolateAuto, isolateLtr, normalizeTelegramMessage,
} from "../telegram-text.ts";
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
  const canonical: Record<string, string> = {
    "reuters world": "Reuters", "cnbc economy": "CNBC",
    "investing.com forex": "Investing.com", "investing.com commodities": "Investing.com",
    "al jazeera economy": "Al Jazeera", "federal reserve": "Federal Reserve",
    "census bureau": "Census Bureau",
  };
  name = canonical[name.toLowerCase()] ?? name;
  return /^(?:rss|atom|feed|xml)$/i.test(name) ? "" : name;
}

export function formatAiTelegramMessage(args: {
  input: AiTaskInput;
  result: AiServiceResult;
}): string {
  const { input, result } = args;
  const fa = input.language === "fa";
  const title = input.task === "why_important"
    ? (fa ? "🤖 چرا مهم است؟" : "🤖 Why it matters")
    : input.task === "grounded_qa"
      ? (fa ? "🤖 پاسخ GMIB" : "🤖 GMIB answer")
      : (fa ? "🤖 خلاصه خبر" : "🤖 News summary");
  const byId = new Map(input.documents.map((doc) => [doc.id, doc]));
  const seenSourceIds = new Set<string>();
  const seenSourceNames = new Set<string>();
  const sources: string[] = [];
  for (const id of result.output.sourceIds) {
    if (seenSourceIds.has(id)) continue;
    seenSourceIds.add(id);
    const doc: AiSourceDocument | undefined = byId.get(id);
    if (!doc) continue;
    const name = displaySourceName(doc.sourceName) || (fa ? "منبع" : "Source");
    const nameKey = name.toLocaleLowerCase("en-US");
    if (seenSourceNames.has(nameKey)) continue;
    seenSourceNames.add(nameKey);
    const url = safeUrl(doc.url);
    sources.push(url
      ? `<a href="${escapeTelegramHtml(url)}">${isolateLtr(escapeTelegramHtml(name))}</a>`
      : isolateLtr(escapeTelegramHtml(name)));
    if (sources.length >= 4) break;
  }

  const rawHeading = input.task === "grounded_qa"
    ? (input.question?.trim() || result.output.headline?.trim())
    : (result.output.headline?.trim() ||
      (input.task === "why_important" ? input.documents[0]?.title?.trim() : ""));
  const heading = fa && rawHeading && !/[\u0600-\u06FF]/.test(rawHeading) && input.task !== "grounded_qa"
    ? `[${headlineTopicFa(rawHeading)}] ${rawHeading}`
    : rawHeading;
  const box = [
    heading ? `<b>${isolateAuto(escapeTelegramHtml(heading.slice(0, 500)))}</b>` : "",
    escapeTelegramHtml(result.output.text.trim()),
    sources.length
      ? `${fa ? (sources.length > 1 ? "منابع" : "منبع") : (sources.length > 1 ? "Sources" : "Source")}: ${sources.join(" · ")}`
      : "",
  ].filter(Boolean).join("\n\n");

  const originNote = result.origin === "fallback"
    ? (fa ? "پاسخ جایگزین بدون هوش مصنوعی · از سهمیه‌ات کم نشد" : "No AI · your quota was not used")
    : (fa ? "هوش مصنوعی · ممکن است خطا داشته باشد" : "AI · may contain errors");
  const footer = [
    originNote,
    result.quota ? `🤖 ${isolateLtr(`${result.quota.used}/${result.quota.total}`)}` : "",
  ].filter(Boolean).join(" · ");

  const build = (body: string) => normalizeTelegramMessage([
    `<b>${title}</b>`,
    `<blockquote>${body}</blockquote>`,
    footer,
    fa ? "#اخبار_بازار #GMIB" : "#MarketNews #GMIB",
  ].filter(Boolean).join("\n\n"), input.language);
  let message = build(box);
  if (message.length > 3900) {
    const overflow = message.length - 3900;
    const originalText = result.output.text.trim();
    const safeText = originalText.slice(0, Math.max(0, originalText.length - overflow - 1)).trimEnd() + "…";
    const shorterBox = [
      heading ? `<b>${isolateAuto(escapeTelegramHtml(heading.slice(0, 500)))}</b>` : "",
      escapeTelegramHtml(safeText),
      sources.length
        ? `${fa ? (sources.length > 1 ? "منابع" : "منبع") : (sources.length > 1 ? "Sources" : "Source")}: ${sources.join(" · ")}`
        : "",
    ].filter(Boolean).join("\n\n");
    message = build(shorterBox);
  }
  return message;
}

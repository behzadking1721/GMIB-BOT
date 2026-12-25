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

  const heading = input.task === "grounded_qa"
    ? (input.question?.trim() || result.output.headline?.trim())
    : (result.output.headline?.trim() ||
      (input.task === "why_important" ? input.documents[0]?.title?.trim() : ""));
  const box = [
    heading ? `<b>${isolateAuto(escapeTelegramHtml(heading.slice(0, 500)))}</b>` : "",
    escapeTelegramHtml(result.output.text.trim()),
    sources.length
      ? `${fa ? (sources.length > 1 ? "منابع" : "منبع") : (sources.length > 1 ? "Sources" : "Source")}: ${sources.join(" · ")}`
      : "",
  ].filter(Boolean).join("\n\n");

  const originNote = result.origin === "fallback"
    ? (fa ? "بدون AI · سهمیه‌ات مصرف نشد" : "No AI · your quota was not used")
    : (fa ? "AI · ممکن است خطا داشته باشد" : "AI · may contain errors");
  const footer = [
    originNote,
    result.quota ? `🤖 ${isolateLtr(`${result.quota.used}/${result.quota.total}`)}` : "",
  ].filter(Boolean).join(" · ");

  return normalizeTelegramMessage([
    `<b>${title}</b>`,
    `<blockquote>${box}</blockquote>`,
    footer,
    fa ? "#اخبار_بازار #GMIB" : "#MarketNews #GMIB",
  ].filter(Boolean).join("\n\n"), input.language).slice(0, 3900);
}

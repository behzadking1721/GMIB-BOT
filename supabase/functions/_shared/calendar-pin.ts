import {
  calendarEventKey, calendarRelevantToChat, type EconomicEvent,
} from "./economic-calendar.ts";
import { isolateAuto, isolateLtr, normalizeTelegramMessage } from "./telegram-text.ts";

export interface CalendarPinSelection {
  event: EconomicEvent;
  others: EconomicEvent[];
}

const faDigits = (value: string | number) =>
  String(value).replace(/\d/g, (d) => "۰۱۲۳۴۵۶۷۸۹"[Number(d)]);

function escapeHtml(value: string): string {
  return String(value).replace(/[&<>"]/g, (ch) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;",
  })[ch]!);
}

/** Nearest red event from 60 minutes before to 30 minutes after release. */
export function selectCalendarPinEvent(
  events: EconomicEvent[],
  enabledMarkets: string[],
  commodityAssets: string[],
  now = new Date(),
): CalendarPinSelection | null {
  const relevant = events
    .filter((event) => event.impact === "high" &&
      calendarRelevantToChat(event, enabledMarkets, commodityAssets))
    .sort((a, b) => a.startsAt.localeCompare(b.startsAt));
  const active = relevant.find((event) => {
    const minutes = (new Date(event.startsAt).getTime() - now.getTime()) / 60_000;
    return minutes <= 60 && minutes >= -30;
  });
  if (!active) return null;
  const others = relevant.filter((event) => {
    if (calendarEventKey(event) === calendarEventKey(active)) return false;
    const minutes = (new Date(event.startsAt).getTime() - now.getTime()) / 60_000;
    return minutes > 0 && minutes <= 24 * 60;
  }).slice(0, 3);
  return { event: active, others };
}

export function calendarPinUpdateDue(
  event: EconomicEvent,
  lastEditedAt: string | null | undefined,
  now = new Date(),
): boolean {
  if (!lastEditedAt) return true;
  const minutesToRelease = (new Date(event.startsAt).getTime() - now.getTime()) / 60_000;
  const intervalMinutes = minutesToRelease <= 10 ? 1 : 5;
  return now.getTime() - new Date(lastEditedAt).getTime() >= intervalMinutes * 60_000 - 5_000;
}

export function countdownText(event: EconomicEvent, lang: "fa" | "en", now = new Date()): string {
  const seconds = Math.round((new Date(event.startsAt).getTime() - now.getTime()) / 1000);
  if (seconds > 0) {
    const minutes = Math.ceil(seconds / 60);
    if (lang === "fa") {
      return minutes >= 60
        ? `${faDigits(Math.floor(minutes / 60))} ساعت و ${faDigits(minutes % 60)} دقیقه مانده`
        : `${faDigits(minutes)} دقیقه مانده`;
    }
    return minutes >= 60
      ? `${Math.floor(minutes / 60)}h ${minutes % 60}m remaining`
      : `${minutes}m remaining`;
  }
  const elapsed = Math.floor(-seconds / 60);
  return lang === "fa"
    ? elapsed <= 0 ? "همین حالا منتشر شد" : `${faDigits(elapsed)} دقیقه از انتشار گذشته`
    : elapsed <= 0 ? "Released now" : `${elapsed}m since release`;
}

function numeric(value?: string): number | null {
  if (!value) return null;
  const parsed = Number(value.replace(/[,%+]/g, "").replace(/[^0-9.\-]/g, ""));
  return Number.isFinite(parsed) ? parsed : null;
}

export function formatCalendarPin(args: {
  lang: "fa" | "en";
  event: EconomicEvent;
  others?: EconomicEvent[];
  timeText: string;
  otherTimeText?: (event: EconomicEvent) => string;
  now?: Date;
}): string {
  const fa = args.lang === "fa";
  const event = args.event;
  const title = fa && event.titleFa ? event.titleFa : event.title;
  const released = new Date(event.startsAt).getTime() <= (args.now ?? new Date()).getTime();
  const rows = [
    `${isolateAuto(escapeHtml(title))} · ${isolateLtr(escapeHtml(event.currency))}`,
    "",
    `⏳ <b>${escapeHtml(countdownText(event, args.lang, args.now))}</b>`,
    "",
    `${fa ? "زمان انتشار" : "Release time"}: ${isolateAuto(escapeHtml(args.timeText))}`,
    "",
    fa ? "🔴 اهمیت بالا" : "🔴 High impact",
  ];
  if (event.actual) {
    rows.push("", `${fa ? "رقم منتشرشده" : "Actual"}: <b>${isolateLtr(escapeHtml(event.actual))}</b>`);
  } else if (released) {
    rows.push("", fa
      ? "رقم رسمی هنوز در منبع GMIB ثبت نشده است."
      : "The official figure is not available in GMIB's source yet.");
  }
  if (event.provider !== "official" && event.forecast) {
    rows.push(`${fa ? "پیش‌بینی تحلیلگران" : "Forecast"}: ${isolateLtr(escapeHtml(event.forecast))}`);
    const actual = numeric(event.actual);
    const forecast = numeric(event.forecast);
    if (actual !== null && forecast !== null) {
      const diff = actual - forecast;
      rows.push(fa
        ? `اختلاف با پیش‌بینی: ${isolateLtr(`${diff > 0 ? "+" : ""}${diff.toFixed(2)}`)}`
        : `Versus forecast: ${isolateLtr(`${diff > 0 ? "+" : ""}${diff.toFixed(2)}`)}`);
    }
  }
  if (event.previous) {
    rows.push(`${fa ? "رقم قبلی" : "Previous"}: ${isolateLtr(escapeHtml(event.previous))}`);
  }
  if (event.provider === "official") {
    rows.push("", fa
      ? "تقویم رسمی؛ درجه اهمیت از دید GMIB است و پیش‌بینی تحلیلگران نمایش داده نمی‌شود."
      : "Official calendar; GMIB impact, no consensus forecast.");
  }
  if (args.others?.length) {
    rows.push("", fa ? "<b>رویدادهای قرمز بعدی</b>" : "<b>Next red events</b>");
    for (const other of args.others) {
      const otherTitle = fa && other.titleFa ? other.titleFa : other.title;
      rows.push(
        `🔴 ${isolateLtr(escapeHtml(other.currency))} · ${isolateAuto(escapeHtml(otherTitle))}` +
        (args.otherTimeText ? ` · ${isolateAuto(escapeHtml(args.otherTimeText(other)))}` : ""),
      );
    }
  }
  const source = event.url
    ? `<a href="${escapeHtml(event.url)}">${isolateLtr(escapeHtml(event.sourceName))}</a>`
    : isolateLtr(escapeHtml(event.sourceName));
  rows.push("", `${fa ? "منبع" : "Source"}: ${source}`);
  return normalizeTelegramMessage([
    `🟦 🔴 <b>${fa ? "رویداد مهم فارکس" : "Major forex event"}</b>`,
    "",
    "",
    `<blockquote>${rows.join("\n")}</blockquote>`,
    "",
    "",
    `🟦 GMIB | ${fa ? "اخبار بازار" : "Market News"} · ${fa ? "فقط برای اطلاعه، نه توصیه خرید یا فروش" : "Information only, not buy/sell advice"}`,
    "",
    fa ? "#فارکس #تقویم_اقتصادی #GMIB" : "#Forex #EconomicCalendar #GMIB",
  ].join("\n"), args.lang);
}

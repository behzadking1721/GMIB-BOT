import { isolateAuto } from "./telegram-text.ts";
// Pure Telegram group-settings presentation (UX Phase A).
// telegram-webhook owns authorization and database writes; this module owns
// the deduplicated menu tree and concise status text so both are testable.

import { normalizeAlertSettings } from "./alerts.ts";
import {
  isMarket, isValidTimeOfDay, MARKETS, MARKET_LABELS, nextRunUtc,
  normalizeEnabledMarkets, type Market,
} from "./chat-settings.ts";
import {
  buildOnboardingCallback, choicesFromChat, COMMON_TIMEZONES,
  escapeTelegramHtml, ONBOARDING_CHOICES, ONBOARDING_CHOICE_LABELS,
  timezoneLabel, type OnboardingChoice,
} from "./onboarding.ts";

export type TelegramSettingsPage =
  | "main" | "language" | "markets" | "alerts" | "schedule" | "scheduleinfo"
  | "scheduleadd" | "scheduletime";

export const PRESET_REPORT_TIMES = ["07:30", "08:00", "12:00", "20:00"] as const;
export const MAX_REPORT_TIMES_PER_MARKET = 8;

export interface TelegramSettingsSchedule {
  report_type: string;
  enabled: boolean;
  time_of_day: string;
}

export interface TelegramSettingsRow {
  chat_id: number | string;
  type?: string | null;
  title?: string | null;
  language?: string | null;
  timezone?: string | null;
  enabled_markets?: unknown;
  asset_preferences?: unknown;
  breaking_news_enabled?: boolean | null;
  alert_settings?: unknown;
  is_active?: boolean | null;
  onboarding_status?: string | null;
  _schedules?: TelegramSettingsSchedule[];
}

export interface TelegramSettingsButton {
  text: string;
  callback_data?: string;
  url?: string;
}

const SECONDARY_MARKETS: Market[] = ["stocks", "iranian", "economy"];

export function normalizeTelegramSettingsPage(page: string): TelegramSettingsPage {
  if (page === "news" || page === "alerts") return "alerts";
  if (page === "language" || page === "markets" || page === "schedule" ||
      page === "scheduleinfo" || page === "scheduleadd") return page;
  if (page.startsWith("scheduletime:")) return "scheduletime";
  return "main"; // menu, status, and unknown old callbacks land on main.
}

function choiceNames(row: TelegramSettingsRow, lang: "fa" | "en"): string[] {
  return choicesFromChat(row.enabled_markets, row.asset_preferences)
    .map((choice) => ONBOARDING_CHOICE_LABELS[choice][lang]);
}

function secondaryNames(row: TelegramSettingsRow, lang: "fa" | "en"): string[] {
  const enabled = normalizeEnabledMarkets(row.enabled_markets);
  return SECONDARY_MARKETS
    .filter((market) => enabled.includes(market))
    .map((market) => MARKET_LABELS[market][lang]);
}

export function telegramSettingsMarketNames(
  row: TelegramSettingsRow,
  lang: "fa" | "en",
): string[] {
  return [...choiceNames(row, lang), ...secondaryNames(row, lang)];
}

function reportMarketLabel(
  row: TelegramSettingsRow,
  market: Market,
  lang: "fa" | "en",
): string {
  if (market !== "commodities") return MARKET_LABELS[market][lang];
  const choices = choicesFromChat(row.enabled_markets, row.asset_preferences)
    .filter((choice): choice is "gold" | "oil" => choice === "gold" || choice === "oil");
  if (choices.length === 1) return ONBOARDING_CHOICE_LABELS[choices[0]][lang];
  return lang === "fa" ? "طلا و نفت" : "Gold & oil";
}

function displayTime(time: string, lang: "fa" | "en"): string {
  return lang === "fa"
    ? time.replace(/\d/g, (digit) => "۰۱۲۳۴۵۶۷۸۹"[Number(digit)])
    : time;
}

export function scheduleMarketFromPage(pageInput: string): Market | null {
  const market = pageInput.split(":")[1];
  return isMarket(market) ? market : null;
}

export function parseScheduleTimeInput(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const normalized = value.trim()
    .replace(/[۰-۹]/g, (digit) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(digit)))
    .replace(/[٠-٩]/g, (digit) => String("٠١٢٣٤٥٦٧٨٩".indexOf(digit)));
  const match = /^(\d{1,2})(?::?(\d{2}))$/.exec(normalized);
  if (!match) return null;
  const time = `${match[1].padStart(2, "0")}:${match[2]}`;
  return isValidTimeOfDay(time) ? time : null;
}

export interface CustomScheduleCommand {
  target?: string;
  market: Market;
  timeOfDay: string;
}

/** /scheduletime crypto 09:45 in a group, or with @channel/-100… in private. */
export function parseCustomScheduleCommand(text: string): CustomScheduleCommand | null {
  const match = /^\/scheduletime(?:@\w+)?\s+(?:(@[A-Za-z0-9_]{5,32}|-\d+)\s+)?(crypto|forex|stocks|iranian|economy|commodities)\s+(\S+)$/i
    .exec(text.trim());
  if (!match) return null;
  const timeOfDay = parseScheduleTimeInput(match[3]);
  if (!timeOfDay) return null;
  return {
    ...(match[1] ? { target: match[1] } : {}),
    market: match[2].toLowerCase() as Market,
    timeOfDay,
  };
}

export function nextScheduleReport(
  row: TelegramSettingsRow,
  now = new Date(),
): { market: Market; timeOfDay: string; at: Date } | null {
  if (row.is_active === false) return null;
  const enabled = normalizeEnabledMarkets(row.enabled_markets);
  const candidates = (row._schedules ?? [])
    .filter((schedule) => schedule.enabled && isMarket(schedule.report_type) &&
      enabled.includes(schedule.report_type))
    .map((schedule) => ({
      market: schedule.report_type as Market,
      timeOfDay: schedule.time_of_day,
      at: nextRunUtc(now, schedule.time_of_day, row.timezone || "Asia/Tehran"),
    }))
    .filter((item): item is { market: Market; timeOfDay: string; at: Date } => !!item.at)
    .sort((a, b) => a.at.getTime() - b.at.getTime());
  return candidates[0] ?? null;
}

function nextReportText(
  row: TelegramSettingsRow,
  lang: "fa" | "en",
  now = new Date(),
): string {
  const next = nextScheduleReport(row, now);
  if (!next) return lang === "fa" ? "گزارش بعدی: ندارد" : "Next report: none";
  const when = new Intl.DateTimeFormat(lang === "fa" ? "fa-IR" : "en-GB", {
    timeZone: row.timezone || "Asia/Tehran",
    weekday: "long",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(next.at);
  const market = reportMarketLabel(row, next.market, lang);
  return lang === "fa"
    ? `گزارش بعدی: ${market}، ${when} به وقت ${timezoneLabel(row.timezone, lang)}`
    : `Next report: ${market}, ${when} ${timezoneLabel(row.timezone, lang)} time`;
}

function backButton(lang: "fa" | "en", page: TelegramSettingsPage = "main"): TelegramSettingsButton {
  return {
    text: lang === "fa" ? "➡️ بازگشت" : "⬅️ Back",
    callback_data: page === "main" ? "gmib:menu" : `gmib:${page}`,
  };
}

export function telegramSettingsKeyboard(
  lang: "fa" | "en",
  pageInput: string,
  row: TelegramSettingsRow,
  dashboardUrl: string,
): TelegramSettingsButton[][] {
  const fa = lang === "fa";
  const page = normalizeTelegramSettingsPage(pageInput);

  if (page === "language") {
    const zoneRows: TelegramSettingsButton[][] = [];
    for (let i = 0; i < COMMON_TIMEZONES.length; i += 2) {
      zoneRows.push(COMMON_TIMEZONES.slice(i, i + 2).map((zone) => ({
        text: `${row.timezone === zone ? "✅ " : "🕒 "}${timezoneLabel(zone, lang)}`,
        callback_data: `gmib:settz:${zone}`,
      })));
    }
    return [
      [
        { text: `${lang === "fa" ? "✅ " : ""}فارسی`, callback_data: "gmib:setlang:fa" },
        { text: `${lang === "en" ? "✅ " : ""}English`, callback_data: "gmib:setlang:en" },
      ],
      ...zoneRows,
      [backButton(lang)],
    ];
  }

  if (page === "markets") {
    const selected = choicesFromChat(row.enabled_markets, row.asset_preferences);
    const enabled = normalizeEnabledMarkets(row.enabled_markets);
    const choiceButton = (choice: OnboardingChoice): TelegramSettingsButton => ({
      text: `${selected.includes(choice) ? "✅" : "▫️"} ${ONBOARDING_CHOICE_LABELS[choice].square} ${ONBOARDING_CHOICE_LABELS[choice][lang]}`,
      callback_data: `gmib:togglechoice:${choice}`,
    });
    return [
      ONBOARDING_CHOICES.slice(0, 2).map(choiceButton),
      ONBOARDING_CHOICES.slice(2).map(choiceButton),
      SECONDARY_MARKETS.slice(0, 2).map((market) => ({
        text: `${enabled.includes(market) ? "✅" : "▫️"} ${MARKET_LABELS[market][lang]}`,
        callback_data: `gmib:togglemarket:${market}`,
      })),
      [{
        text: `${enabled.includes("economy") ? "✅" : "▫️"} ${MARKET_LABELS.economy[lang]}`,
        callback_data: "gmib:togglemarket:economy",
      }],
      [backButton(lang)],
    ];
  }

  if (page === "alerts") {
    const alerts = normalizeAlertSettings(
      row.alert_settings,
      row.breaking_news_enabled !== false,
    );
    const toggle = (on: boolean, label: string, callback: string): TelegramSettingsButton[] => [{
      text: `${on ? "✅" : "▫️"} ${label}`,
      callback_data: callback,
    }];
    return [
      toggle(
        row.breaking_news_enabled !== false,
        fa ? "خبر فوری مهم" : "Important breaking news",
        "gmib:togglebreaking",
      ),
      toggle(
        alerts.calendarEnabled,
        fa ? "هشدار تقویم اقتصادی" : "Economic calendar alerts",
        "gmib:togglecalendar",
      ),
      toggle(
        alerts.sharpMovesEnabled,
        fa ? "جهش یا افت شدید قیمت" : "Sharp market moves",
        "gmib:togglesharp",
      ),
      toggle(
        alerts.pinRedCalendarEvents,
        fa ? "پین رویداد قرمز تقویم" : "Pin red calendar event",
        "gmib:togglecalpin",
      ),
      toggle(
        alerts.pinImportant,
        fa ? "پین هشدار مهم" : "Pin critical alerts",
        "gmib:togglepin",
      ),
      [backButton(lang)],
    ];
  }

  if (page === "schedule") {
    const enabled = normalizeEnabledMarkets(row.enabled_markets);
    const schedules = [...(row._schedules ?? [])].sort((a, b) =>
      a.time_of_day.localeCompare(b.time_of_day) ||
      a.report_type.localeCompare(b.report_type));
    const rows: TelegramSettingsButton[][] = schedules
      .filter((schedule) => isMarket(schedule.report_type))
      .map((schedule) => {
        const market = schedule.report_type as Market;
        const on = schedule.enabled && enabled.includes(market);
        return [{
          text: `${on ? "🟢" : "⚪"} ${reportMarketLabel(row, market, lang)} · ${displayTime(schedule.time_of_day, lang)}`,
          callback_data: `gmib:togglescheduletime:${market}:${schedule.time_of_day.replace(":", "")}`,
        }];
      });
    rows.push([{
      text: fa ? "➕ افزودن ساعت گزارش" : "➕ Add a report time",
      callback_data: "gmib:scheduleadd",
    }]);
    rows.push([{
      text: fa
        ? `ℹ️ ساعت‌ها به وقت ${timezoneLabel(row.timezone, lang)}`
        : `ℹ️ Times in ${timezoneLabel(row.timezone, lang)} time`,
      callback_data: "gmib:scheduleinfo",
    }]);
    rows.push([backButton(lang)]);
    return rows;
  }

  if (page === "scheduleadd") {
    const enabled = normalizeEnabledMarkets(row.enabled_markets);
    const rows: TelegramSettingsButton[][] = [];
    for (let i = 0; i < MARKETS.length; i += 2) {
      rows.push(MARKETS.slice(i, i + 2).map((market) => ({
        text: `${enabled.includes(market) ? "📊" : "▫️"} ${reportMarketLabel(row, market, lang)}`,
        callback_data: `gmib:scheduleaddmarket:${market}`,
      })));
    }
    rows.push([backButton(lang, "schedule")]);
    return rows;
  }

  if (page === "scheduletime") {
    const market = scheduleMarketFromPage(pageInput) ?? "crypto";
    const existing = new Map((row._schedules ?? [])
      .filter((schedule) => schedule.report_type === market)
      .map((schedule) => [schedule.time_of_day, schedule.enabled]));
    const rows: TelegramSettingsButton[][] = [];
    for (let i = 0; i < PRESET_REPORT_TIMES.length; i += 2) {
      rows.push(PRESET_REPORT_TIMES.slice(i, i + 2).map((time) => ({
        text: `${existing.get(time) ? "✅" : existing.has(time) ? "⚪" : "➕"} ${displayTime(time, lang)}`,
        callback_data: `gmib:addscheduletime:${market}:${time.replace(":", "")}`,
      })));
    }
    rows.push([
      backButton(lang, "scheduleadd"),
      { text: fa ? "🕒 ساعت‌های من" : "🕒 My times", callback_data: "gmib:schedule" },
    ]);
    return rows;
  }

  if (page === "scheduleinfo") {
    return [[
      backButton(lang, "schedule"),
      { text: fa ? "🏠 تنظیمات" : "🏠 Settings", callback_data: "gmib:menu" },
    ]];
  }

  return [
    [
      { text: fa ? "📊 بازارها" : "📊 Markets", callback_data: "gmib:markets" },
      { text: fa ? "🕒 ساعت گزارش" : "🕒 Report times", callback_data: "gmib:schedule" },
    ],
    [
      { text: fa ? "🔔 هشدارها" : "🔔 Alerts", callback_data: "gmib:alerts" },
      { text: fa ? "🌐 زبان و منطقهٔ زمانی" : "🌐 Language & time zone", callback_data: "gmib:language" },
    ],
    [
      {
        text: fa ? "🧪 ارسال گزارش آزمایشی" : "🧪 Send a test report",
        callback_data: buildOnboardingCallback("test", row.chat_id),
      },
      { text: fa ? "⚙️ داشبورد" : "⚙️ Dashboard", url: dashboardUrl },
    ],
    [{ text: fa ? "✖️ بستن" : "✖️ Close", callback_data: "gmib:close" }],
  ];
}

export function telegramSettingsText(
  lang: "fa" | "en",
  pageInput: string,
  row: TelegramSettingsRow,
): string {
  const fa = lang === "fa";
  const page = normalizeTelegramSettingsPage(pageInput);
  const zone = escapeTelegramHtml(timezoneLabel(row.timezone, lang));
  const title = isolateAuto(escapeTelegramHtml(row.title ?? "GMIB"));

  if (page === "language") {
    return fa
      ? `<b>🌐 زبان و منطقهٔ زمانی</b>\n\nزبان گزارش و منطقهٔ زمانی را انتخاب کن.\nمنطقهٔ زمانی فعلی: <b>${zone}</b>`
      : `<b>🌐 Language & time zone</b>\n\nChoose the report language and time zone.\nCurrent time zone: <b>${zone}</b>`;
  }
  if (page === "markets") {
    return fa
      ? "<b>📊 بازارها</b>\n\nبازارهای این چت را انتخاب کن. طلا و نفت جدا هستند."
      : "<b>📊 Markets</b>\n\nChoose this chat's markets. Gold and oil are separate.";
  }
  if (page === "alerts") {
    return fa
      ? [
          "<b>🔔 هشدارها</b>",
          "تقویم اقتصادی رسمی فعال است؛ هشدارش را می‌توانی اینجا خاموش یا روشن کنی.",
          "هشدار جهش یا افت شدید قیمت فعلاً برای بیت‌کوین و طلا فعال است؛ هشدار لحظه‌ای نفت تا وصل‌شدن منبع مجاز فعال نیست.",
        ].join("\n\n")
      : [
          "<b>🔔 Alerts</b>",
          "The official economic calendar is active; turn its alerts on or off here.",
          "Sharp-move alerts currently cover Bitcoin and gold; intraday oil alerts stay off until a licensed feed is connected.",
        ].join("\n\n");
  }
  if (page === "schedule") {
    const next = nextReportText(row, lang);
    return fa
      ? `<b>🕒 ساعت گزارش</b>\n\nهر ساعت را جدا روشن یا خاموش کن، یا ساعت تازه‌ای برای بازار دلخواهت اضافه کن. ساعت‌ها به وقت ${zone} هستند.\n\n⏭️ <b>${escapeTelegramHtml(next)}</b>`
      : `<b>🕒 Report times</b>\n\nTurn each time on or off separately, or add a new time for the market you choose. Times use ${zone} time.\n\n⏭️ <b>${escapeTelegramHtml(next)}</b>`;
  }
  if (page === "scheduleadd") {
    return fa
      ? "<b>➕ افزودن ساعت گزارش</b>\n\nاول بازار را انتخاب کن؛ بعد ساعت آماده یا ساعت دلخواه را می‌دهی. اگر بازار خاموش باشد، با افزودن ساعت روشن می‌شود."
      : "<b>➕ Add a report time</b>\n\nChoose a market first, then a preset or custom time. Adding a time turns that market on.";
  }
  if (page === "scheduletime") {
    const market = scheduleMarketFromPage(pageInput) ?? "crypto";
    const marketLabel = reportMarketLabel(row, market, lang);
    const command = row.type === "channel"
      ? `/scheduletime ${row.chat_id} ${market} 09:45`
      : `/scheduletime ${market} 09:45`;
    return fa
      ? `<b>🕒 ساعت گزارش ${escapeTelegramHtml(marketLabel)}</b>\n\nیک ساعت آماده انتخاب کن. برای ساعت دلخواه، همین دستور را بفرست:\n<code>${command}</code>\n\nساعت تکراری دوباره ساخته نمی‌شود؛ اگر خاموش باشد، روشن می‌شود.`
      : `<b>🕒 ${escapeTelegramHtml(marketLabel)} report time</b>\n\nChoose a preset time. For a custom time, send:\n<code>${command}</code>\n\nDuplicates are not created; an existing off time is turned on.`;
  }
  if (page === "scheduleinfo") {
    return fa
      ? `<b>ℹ️ ساعت گزارش</b>\n\nساعت‌ها به وقت ${zone} هستند. گزارش فقط وقتی ارسال می‌شود که بازار و ساعت گزارش هر دو روشن باشند. منطقه زمانی را از «زبان و منطقهٔ زمانی» و ساعت تازه را از «افزودن ساعت گزارش» انتخاب کن.`
      : `<b>ℹ️ Report times</b>\n\nTimes use ${zone} time. A report is sent only when both its market and report time are on. Change the time zone under “Language & time zone” and add a new time from “Add a report time”.`;
  }

  const enabled = normalizeEnabledMarkets(row.enabled_markets);
  const names = telegramSettingsMarketNames(row, lang);
  const times = Array.from(new Set((row._schedules ?? [])
    .filter((schedule) => schedule.enabled &&
      enabled.includes(schedule.report_type as Market))
    .map((schedule) => schedule.time_of_day))).sort();
  const alerts = normalizeAlertSettings(
    row.alert_settings,
    row.breaking_news_enabled !== false,
  );
  const alertNames = [
    row.breaking_news_enabled !== false
      ? (fa ? "خبر فوری" : "breaking news")
      : "",
    alerts.calendarEnabled ? (fa ? "تقویم" : "calendar") : "",
    alerts.sharpMovesEnabled ? (fa ? "جهش یا افت شدید قیمت" : "sharp moves") : "",
    alerts.pinRedCalendarEvents ? (fa ? "پین رویداد قرمز" : "red-event pin") : "",
    alerts.pinImportant ? (fa ? "پین" : "pin") : "",
  ].filter(Boolean);

  if (fa) {
    return [
      `<b>⚙️ تنظیمات «${title}»</b>`,
      row.is_active === false ? "⏸️ گزارش‌ها فعلاً خاموش‌اند." : "",
      `بازارها: <b>${names.length ? names.join("، ") : "هیچ‌کدام"}</b>`,
      `گزارش: <b>${times.length ? `${times.map((time) => displayTime(time, lang)).join(" و ")} به وقت ${zone}` : "ساعت فعالی ندارد"}</b>`,
      `⏭️ ${escapeTelegramHtml(nextReportText(row, lang))}`,
      `هشدارها: <b>${alertNames.length ? alertNames.join("، ") : "خاموش"}</b>`,
      `زبان: <b>${lang === "fa" ? "فارسی" : "English"}</b> · منطقهٔ زمانی: <b>${zone}</b>`,
    ].filter(Boolean).join("\n");
  }
  return [
    `<b>⚙️ Settings for “${title}”</b>`,
    row.is_active === false ? "⏸️ Reports are currently off." : "",
    `Markets: <b>${names.length ? names.join(", ") : "none"}</b>`,
    `Reports: <b>${times.length ? `${times.join(" and ")} ${zone} time` : "no active time"}</b>`,
    `⏭️ ${escapeTelegramHtml(nextReportText(row, lang))}`,
    `Alerts: <b>${alertNames.length ? alertNames.join(", ") : "off"}</b>`,
    `Language: <b>English</b> · Time zone: <b>${zone}</b>`,
  ].filter(Boolean).join("\n");
}

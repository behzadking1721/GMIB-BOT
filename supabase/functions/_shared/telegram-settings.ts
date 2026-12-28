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
  buildOnboardingCallback, choicesFromChat,
  escapeTelegramHtml, ONBOARDING_CHOICES, ONBOARDING_CHOICE_LABELS,
  timezoneLabel, type OnboardingChoice,
} from "./onboarding.ts";

export type TelegramSettingsPage =
  | "main" | "language" | "markets" | "alerts" | "schedule" | "scheduleinfo"
  | "scheduleadd" | "scheduletime" | "scheduledelete" | "test";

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
      page === "scheduleinfo" || page === "scheduleadd" || page === "test") return page;
  if (page.startsWith("scheduletime:")) return "scheduletime";
  if (page.startsWith("scheduledelete:")) return "scheduledelete";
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
  if (!next) return lang === "fa" ? "گزارش بعدی نداری" : "No next report";
  const when = new Intl.DateTimeFormat(lang === "fa" ? "fa-IR" : "en-GB", {
    timeZone: row.timezone || "Asia/Tehran",
    weekday: "long",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(next.at);
  const market = reportMarketLabel(row, next.market, lang);
  return lang === "fa"
    ? `گزارش بعدی: ${market}، ${when} (${timezoneLabel(row.timezone, lang)})`
    : `Next: ${market}, ${when} (${timezoneLabel(row.timezone, lang)})`;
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

  if (page === "test") {
    const enabled = normalizeEnabledMarkets(row.enabled_markets);
    if (row.is_active === false || enabled.length === 0) {
      return [
        [{ text: fa ? "📊 بازارها" : "📊 Markets", callback_data: "gmib:markets" }],
        [backButton(lang)],
      ];
    }
    const rows: TelegramSettingsButton[][] = [];
    for (let i = 0; i < enabled.length; i += 2) {
      rows.push(enabled.slice(i, i + 2).map((market) => ({
        text: `🧪 ${reportMarketLabel(row, market, lang)}`,
        callback_data: `gmib:testmarket:${market}`,
      })));
    }
    rows.push([backButton(lang)]);
    return rows;
  }

  if (page === "language") {
    return [
      [
        { text: `${lang === "fa" ? "✅ " : ""}فارسی`, callback_data: "gmib:setlang:fa" },
        { text: `${lang === "en" ? "✅ " : ""}English`, callback_data: "gmib:setlang:en" },
      ],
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
        fa ? "خبر فوری" : "Breaking news",
        "gmib:togglebreaking",
      ),
      toggle(
        alerts.calendarEnabled,
        fa ? "تقویم اقتصادی" : "Economic calendar",
        "gmib:togglecalendar",
      ),
      toggle(
        alerts.sharpMovesEnabled,
        fa ? "جهش یا افت شدید قیمت" : "Sharp market moves",
        "gmib:togglesharp",
      ),
      toggle(
        alerts.pinRedCalendarEvents,
        fa ? "پین خبر قرمز" : "Pin red event",
        "gmib:togglecalpin",
      ),
      toggle(
        alerts.pinImportant,
        fa ? "پین هشدار مهم" : "Pin big alerts",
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
        return [
          {
            text: `${on ? "🟢" : "⚪"} ${reportMarketLabel(row, market, lang)} · ${displayTime(schedule.time_of_day, lang)}`,
            callback_data: `gmib:togglescheduletime:${market}:${schedule.time_of_day.replace(":", "")}`,
          },
          {
            text: fa ? "🗑 حذف" : "🗑 Delete",
            callback_data: `gmib:scheduledelete:${market}:${schedule.time_of_day.replace(":", "")}`,
          },
        ];
      });
    rows.push([{
      text: fa ? "➕ ساعت تازه" : "➕ New time",
      callback_data: "gmib:scheduleadd",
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
      { text: fa ? "🕒 ساعت‌ها" : "🕒 Times", callback_data: "gmib:schedule" },
    ]);
    return rows;
  }

  if (page === "scheduledelete") {
    const [, marketInput, compactTime] = pageInput.split(":");
    const market = isMarket(marketInput) ? marketInput : "crypto";
    const time = /^(?:[01]\d|2[0-3])[0-5]\d$/.test(compactTime ?? "")
      ? `${compactTime.slice(0, 2)}:${compactTime.slice(2)}` : "";
    return [
      [{
        text: fa ? "🗑 آره، حذفش کن" : "🗑 Yes, delete it",
        callback_data: `gmib:deletescheduletime:${market}:${time.replace(":", "")}`,
      }],
      [backButton(lang, "schedule")],
    ];
  }

  if (page === "scheduleinfo") {
    return [[backButton(lang, "schedule")]];
  }

  return [
    [
      { text: fa ? "📊 بازارها" : "📊 Markets", callback_data: "gmib:markets" },
      { text: fa ? "🕒 ساعت گزارش" : "🕒 Report times", callback_data: "gmib:schedule" },
    ],
    [
      { text: fa ? "🔔 هشدارها" : "🔔 Alerts", callback_data: "gmib:alerts" },
      { text: fa ? "🌐 زبان" : "🌐 Language", callback_data: "gmib:language" },
    ],
    [
      {
        text: fa ? "🧪 تست گزارش" : "🧪 Test report",
        callback_data: "gmib:test",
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

  if (page === "test") {
    const enabled = normalizeEnabledMarkets(row.enabled_markets);
    if (row.is_active === false) {
      return fa
        ? "<b>🧪 تست گزارش</b>\n\nگزارش‌ها خاموش‌اند؛ اول از بازارها یکی را روشن کن."
        : "<b>🧪 Test report</b>\n\nReports are off; turn a market on first.";
    }
    if (enabled.length === 0) {
      return fa
        ? "<b>🧪 تست گزارش</b>\n\nاول یک بازار را انتخاب کن."
        : "<b>🧪 Test report</b>\n\nChoose a market first.";
    }
    return fa
      ? "<b>🧪 تست گزارش</b>\n\nبازار را انتخاب کن؛ گزارشش همین حالا می‌آید."
      : "<b>🧪 Test report</b>\n\nChoose a market; its report will arrive now.";
  }
  if (page === "language") {
    return fa
      ? "<b>🌐 زبان</b>\n\nزبان را انتخاب کن."
      : "<b>🌐 Language</b>\n\nChoose a language.";
  }
  if (page === "markets") {
    return fa
      ? "<b>📊 بازارها</b>\n\nکدام‌ها را می‌خواهی؟"
      : "<b>📊 Markets</b>\n\nWhich ones do you want?";
  }
  if (page === "alerts") {
    return fa
      ? "<b>🔔 هشدارها</b>\n\nهرکدام را خواستی روشن یا خاموش کن."
      : "<b>🔔 Alerts</b>\n\nTurn each one on or off.";
  }
  if (page === "schedule") {
    const next = nextReportText(row, lang);
    return fa
      ? `<b>🕒 ساعت گزارش</b>\n\nروی هر ساعت بزن تا روشن یا خاموش شود؛ برای پاک‌کردنش 🗑 حذف را بزن.\n⏭️ <b>${escapeTelegramHtml(next)}</b>`
      : `<b>🕒 Report times</b>\n\nTap a time to turn it on or off; tap 🗑 Delete to remove it.\n⏭️ <b>${escapeTelegramHtml(next)}</b>`;
  }
  if (page === "scheduleadd") {
    return fa
      ? "<b>➕ ساعت تازه</b>\n\nبازار را انتخاب کن."
      : "<b>➕ New time</b>\n\nChoose a market.";
  }
  if (page === "scheduletime") {
    const market = scheduleMarketFromPage(pageInput) ?? "crypto";
    const marketLabel = reportMarketLabel(row, market, lang);
    return fa
      ? `<b>🕒 ساعت ${escapeTelegramHtml(marketLabel)}</b>\n\nیک ساعت آماده انتخاب کن، یا ساعتت را همین‌جا بفرست؛ مثلاً <code>09:45</code>`
      : `<b>🕒 ${escapeTelegramHtml(marketLabel)} time</b>\n\nPick a preset, or just send your time here, like <code>09:45</code>`;
  }
  if (page === "scheduledelete") {
    const [, marketInput, compactTime] = pageInput.split(":");
    const market = isMarket(marketInput) ? marketInput : "crypto";
    const time = /^(?:[01]\d|2[0-3])[0-5]\d$/.test(compactTime ?? "")
      ? `${compactTime.slice(0, 2)}:${compactTime.slice(2)}` : "";
    const label = reportMarketLabel(row, market, lang);
    return fa
      ? `<b>🗑 حذف ساعت؟</b>\n\nساعت <b>${displayTime(time, lang)}</b> برای <b>${escapeTelegramHtml(label)}</b> پاک شود؟`
      : `<b>🗑 Delete this time?</b>\n\nRemove <b>${time}</b> for <b>${escapeTelegramHtml(label)}</b>?`;
  }
  if (page === "scheduleinfo") {
    return fa
      ? `<b>ℹ️ ساعت‌ها</b>\n\nهمه به وقت ${zone} هستند.`
      : `<b>ℹ️ Times</b>\n\nAll use ${zone} time.`;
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
      row.is_active === false ? "⏸️ گزارش‌ها خاموش‌اند." : "",
      `بازارها: <b>${names.length ? names.join("، ") : "هیچ‌کدام"}</b>`,
      `ساعت گزارش: <b>${times.length ? `${times.map((time) => displayTime(time, lang)).join(" و ")} (${zone})` : "ندارد"}</b>`,
      `⏭️ ${escapeTelegramHtml(nextReportText(row, lang))}`,
      `هشدارها: <b>${alertNames.length ? alertNames.join("، ") : "خاموش"}</b>`,
      `زبان: <b>${lang === "fa" ? "فارسی" : "English"}</b>`,
    ].filter(Boolean).join("\n");
  }
  return [
    `<b>⚙️ Settings for “${title}”</b>`,
    row.is_active === false ? "⏸️ Reports are off." : "",
    `Markets: <b>${names.length ? names.join(", ") : "none"}</b>`,
    `Times: <b>${times.length ? `${times.join(" and ")} (${zone})` : "none"}</b>`,
    `⏭️ ${escapeTelegramHtml(nextReportText(row, lang))}`,
    `Alerts: <b>${alertNames.length ? alertNames.join(", ") : "off"}</b>`,
    `Language: <b>English</b>`,
  ].filter(Boolean).join("\n");
}

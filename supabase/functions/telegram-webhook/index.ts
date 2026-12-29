import { createClient } from "npm:@supabase/supabase-js@2.58.0";
import { hashClaimCode, parseClaimCommand } from "../_shared/claim-code.ts";
import { isValidTimeZone, MARKETS, MARKET_LABELS, normalizeEnabledMarkets } from "../_shared/chat-settings.ts";
import {
  buildBotLinks, buildDefaultScheduleRows, buildOnboardingCallback, canClaimChannel,
  choicesFromChat, COMMON_TIMEZONES, escapeTelegramHtml, inferOnboardingChoices,
  isTelegramAdminStatus, normalizeBotUsername,
  onboardingKeyboard as sharedOnboardingKeyboard,
  onboardingStatusText as sharedOnboardingStatusText,
  parseChannelClaimCommand, parseOnboardingCallback, safeDashboardUrl,
  settingsFromChoices, timezoneLabel, toggleOnboardingChoice,
  authorizeOnboardingCallback, type OnboardingChoice,
} from "../_shared/onboarding.ts";
import {
  MAX_REPORT_TIMES_PER_MARKET, normalizeTelegramSettingsPage,
  parseCustomScheduleCommand, parseScheduleTimeInput, telegramSettingsKeyboard, telegramSettingsText,
} from "../_shared/telegram-settings.ts";
import { alertSettingsToJson, normalizeAlertSettings } from "../_shared/alerts.ts";
import {
  buildPrivateCallback, formatPrivateCalendar, formatPrivateNews, formatPrivatePrices,
  normalizePrivatePreferences, parsePrivateAsset, parsePrivateCallback, parsePrivateCommand,
  parsePrivateMarket, privateAddKeyboard, privateAddText, privateAssetKeyboard,
  privateActionErrorKeyboard, privateAiResultKeyboard, privateAskPromptKeyboard,
  privateAskPromptText, privateBackKeyboard, privateCacheKey,
  privateGroupRedirectText, privateHelpKeyboard, privateHelpText,
  privateLanguageKeyboard, privateMarketKeyboard, privateMenuKeyboard,
  privateMenuText as privateUserMenuText, privateSettingsKeyboard, privateReportKeyboard,
  privateEventsKeyboard, privateTimeText, privateTimeKeyboard, privateTimeAddText,
  privateTimeAddKeyboard, privateTimeDeleteText, privateTimeDeleteKeyboard,
  privateAlertsText, privateAlertsKeyboard,
  privateResultKeyboard, privateSettingsText, PRIVATE_MARKET_LABELS,
  type PrivateCallback, type PrivateGroupRedirectKind, type PrivateMarket,
  type PrivatePreferences, type PrivateView, type PrivateEventScope,
  type PrivateAlertState, type PrivateScheduleItem,
} from "../_shared/private-chat.ts";
import {
  buildDonationInvoice, donationCustomAmountKeyboard, donationCustomAmountText,
  donationPaySupportKeyboard, donationPaySupportText, donationPreCheckoutError,
  donationSupportAvailable, donationSupportKeyboard, donationSupportText,
  donationTermsKeyboard, donationTermsText, donationThanksText,
  DONATION_CUSTOM_AMOUNT_TTL_MS,
  DONATION_SETTING_KEYS, isValidDonationAmount, normalizeDonationConfig,
  parseCustomDonationAmount, parseDonationCallback,
  type DonationConfig, type DonationPaymentSummary,
} from "../_shared/donations.ts";
import { isolateAuto, isolateLtr, normalizeTelegramMessage } from "../_shared/telegram-text.ts";
import {
  friendlyFeedError, isKnownDeadFeedUrl, safeFetchFeed, SourceValidationError,
  validateFeedUrl,
} from "../_shared/source-validation.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SECRET_KEYS_RAW = Deno.env.get("SUPABASE_SECRET_KEYS") ?? "";
let SECRET_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
try { if (SECRET_KEYS_RAW) SECRET_KEY = JSON.parse(SECRET_KEYS_RAW)["default"] ?? SECRET_KEY; } catch {}
if (!SECRET_KEY) throw new Error("Supabase server secret key is not configured");
const TELEGRAM_TOKEN = Deno.env.get("TELEGRAM_BOT_TOKEN") ?? "";
const WEBHOOK_SECRET = Deno.env.get("TELEGRAM_WEBHOOK_SECRET") ?? "";
const INTERNAL_SECRET = Deno.env.get("GMIB_INTERNAL_SECRET") ?? "";
const DASHBOARD_URL = safeDashboardUrl(Deno.env.get("GMIB_DASHBOARD_URL"));
let botUsername = normalizeBotUsername(Deno.env.get("TELEGRAM_BOT_USERNAME"));
const db = createClient(SUPABASE_URL, SECRET_KEY);

function safeEqual(a: string, b: string): boolean {
  if (!a || !b) return false;
  const x = new TextEncoder().encode(a), y = new TextEncoder().encode(b);
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}
async function tg(method: string, payload: unknown): Promise<any> {
  if (!TELEGRAM_TOKEN) return { ok: false, description: "no token" };
  if (payload && typeof payload === "object") {
    const body = payload as Record<string, unknown>;
    const normalized: Record<string, unknown> = { ...body };
    if (typeof body.text === "string") normalized.text = normalizeTelegramMessage(body.text);
    if (typeof body.caption === "string") normalized.caption = normalizeTelegramMessage(body.caption);
    payload = normalized;
  }
  const res = await fetch(`https://api.telegram.org/bot${TELEGRAM_TOKEN}/${method}`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload),
  });
  return res.json();
}
async function getBotUsername(): Promise<string | null> {
  if (botUsername) return botUsername;
  const me = await tg("getMe", {});
  botUsername = normalizeBotUsername(me?.result?.username);
  return botUsername;
}
async function botLinks(lang: "fa" | "en") {
  const username = await getBotUsername();
  return username ? buildBotLinks(username, lang) : null;
}
function userLanguage(from: any): "fa" | "en" {
  return String(from?.language_code ?? "").toLowerCase().startsWith("en") ? "en" : "fa";
}
function dashboardButton(lang: "fa" | "en", label?: string) {
  return {
    text: label ?? (lang === "fa" ? "⚙️ داشبورد" : "⚙️ Dashboard"),
    url: DASHBOARD_URL,
  };
}
function privateErrorKeyboard(lang: "fa" | "en"): any[][] {
  return [privateBackKeyboard(lang)[0]];
}
const markets = MARKETS;
const marketNames: Record<string, { fa: string; en: string }> = MARKET_LABELS;
const messages = {
  fa: {
    start: "سلام! GMIB هستم؛ اخبار و قیمت بازار را کوتاه و با منبع می‌فرستم.\n\nبرای تنظیم این گروه: /settings",
    help: "<b>❓ راهنمای مدیر گروه</b>\n\n/settings — بازارها، ساعت گزارش و هشدارها\n/report — ارسال فوری گزارش\n/ask سؤال — پاسخ با منبع در همین گروه\n/claim CODE — اتصال گروه به داشبورد\n\nقیمت، خبر و تقویم شخصی در چت خصوصی GMIB است.",
    settings: (c: string) => `تنظیمات «${c}»`,
    language: "✅ زبان عوض شد.",
    languageCurrent: "الان فارسی است.",
    marketsHelp: "بازارها:\n",
    marketsCurrent: "بازارهای روشن:",
    marketsNone: "هنوز هیچ بازاری روشن نیست.",
    marketsUsage: "راحت‌ترش از /settings است.",
    marketsUpdated: "✅ بازارها ذخیره شدند.",
    marketsSaveError: "نشد ذخیره کنم؛ دوباره بزن.",
    marketsInvalid: "این بازار را نمی‌شناسم؛ چیزی عوض نشد.",
    notAdmin: "این کار فقط دست مدیر گروه است.",
    claimUsage: "کد اتصال را از داشبورد بگیر و اینجا بفرست:\n/claim CODE",
    claimSuccess: "✅ گروه به داشبوردت وصل شد.",
    claimInvalid: "این کد کار نمی‌کند یا تمام شده. از داشبورد کد تازه بگیر.",
    claimRateLimited: "تلاش ناموفق زیاد شد. ۱۰ دقیقه صبر کن و کد تازه بگیر.",
    claimPrivate: "برای اتصال گروه، کد را داخل همان گروه بفرست: /claim CODE",
    reportNone: "اول یک بازار انتخاب کن: /settings",
    reportRateLimited: "الان نمی‌شود؛ کمی بعد دوباره بزن.",
    reportFailed: "گزارش نرفت؛ دوباره بزن.",
    timezoneCurrent: (tz: string) => `ساعت گزارش‌ها به وقت ${tz} است.\nبرای تغییر، این‌طور بفرست:\n/timezone Asia/Tehran`,
    timezoneUpdated: (tz: string) => `✅ ساعت شد ${tz}.`,
    timezoneInvalid: "این منطقه زمانی را پیدا نکردم.",
  },
  en: {
    start: "Hello! I am GMIB — short, sourced market news and prices.\n\nConfigure this group with /settings.",
    help: "<b>❓ Group admin help</b>\n\n/settings — markets, report times, and alerts\n/report — send a report now\n/ask question — sourced answer in this group\n/claim CODE — connect this group to the dashboard\n\nPersonal prices, headlines, and calendar are in GMIB private chat.",
    settings: (c: string) => `Settings for "${c}"`,
    language: "Language updated.",
    languageCurrent: "Current: English. To switch: /language fa",
    marketsHelp: "Available markets:\n",
    marketsCurrent: "Enabled markets in this group:",
    marketsNone: "No markets are enabled yet.",
    marketsUsage: "To enable markets, add their IDs after the command:\n/markets crypto forex\nTo disable all: /markets off",
    marketsUpdated: "This group's market settings have been saved.",
    marketsSaveError: "Market settings could not be saved; please try again.",
    marketsInvalid: "Invalid market ID. Options: crypto, forex, stocks, iranian, economy, commodities\nNo changes were saved.",
    notAdmin: "Only group administrators can change these settings.",
    claimUsage: "To connect this group to your GMIB dashboard account, get a one-time code from the dashboard and send it here:\n/claim CODE",
    claimSuccess: "✅ This group is now connected to your GMIB dashboard account. You can manage it from the dashboard.",
    claimInvalid: "This code is invalid or expired. Get a new code from the dashboard and try again.",
    claimRateLimited: "Too many failed attempts. Wait 10 minutes, then try again with a new dashboard code.",
    claimPrivate: "To connect a group, send the code inside that group: /claim CODE",
    reportNone: "No markets are enabled for this group yet. Choose one with /settings first.",
    reportRateLimited: "A manual report cannot be sent right now. Try again shortly.",
    reportFailed: "The report could not be sent. Try again later.",
    timezoneCurrent: (tz: string) => `Report times use ${tz}.\nTo change it, send a timezone name, for example:\n/timezone Asia/Tehran`,
    timezoneUpdated: (tz: string) => `Report times now use ${tz}.`,
    timezoneInvalid: "That timezone is not valid. Example: /timezone Asia/Tehran",
  },
};
async function isAdmin(chatId: string, userId: number): Promise<boolean> {
  const r = await tg("getChatMember", { chat_id: chatId, user_id: userId });
  return r?.ok && ["creator", "administrator"].includes(r.result?.status);
}
async function registerChat(chat: any, botStatus?: string): Promise<any> {
  const title = chat.title ?? chat.username ?? String(chat.id);
  const { data: existing } = await db.from("chats").select("*").eq("chat_id", chat.id).maybeSingle();
  if (existing) {
    const patch: Record<string, unknown> = { title, type: chat.type };
    if (botStatus) {
      patch.bot_status = botStatus;
      patch.is_active = ["member", "administrator"].includes(botStatus) &&
        existing.onboarding_status !== "disabled";
    }
    const { data: updated } = await db.from("chats").update(patch).eq("id", existing.id).select("*").maybeSingle();
    return updated ?? { ...existing, ...patch };
  }
  const inference = inferOnboardingChoices(title);
  const { data: inserted, error } = await db.from("chats").insert({
    chat_id: chat.id,
    title,
    type: chat.type,
    language: "fa",
    timezone: "Asia/Tehran",
    enabled_markets: [],
    asset_preferences: { commodities: [] },
    breaking_news_enabled: true,
    is_active: botStatus ? ["member", "administrator"].includes(botStatus) : true,
    onboarding_status: "pending",
    onboarding_started_at: new Date().toISOString(),
    inferred_choices: inference.choices,
    bot_status: botStatus ?? null,
  }).select("*").maybeSingle();
  if (error) {
    // A concurrent update may have registered the same Telegram chat first.
    const { data: raced } = await db.from("chats").select("*").eq("chat_id", chat.id).maybeSingle();
    if (raced) return raced;
    throw error;
  }
  await db.from("system_logs").insert({ scope: "telegram", level: "info", message: `Chat registered: ${title}` });
  return inserted;
}

async function claimOnboardingEvent(
  chatDbId: string | null,
  eventType: string,
  dedupeKey: string,
  telegramUserId?: number,
): Promise<boolean> {
  const { error } = await db.from("chat_onboarding_events").insert({
    chat_id: chatDbId,
    event_type: eventType,
    dedupe_key: dedupeKey,
    telegram_user_id: telegramUserId ?? null,
  });
  return !error;
}

async function releaseOnboardingEvent(dedupeKey: string): Promise<void> {
  await db.from("chat_onboarding_events").delete().eq("dedupe_key", dedupeKey);
}

async function ensureDefaultSchedules(row: any): Promise<void> {
  const enabled = normalizeEnabledMarkets(row.enabled_markets);
  const rows = buildDefaultScheduleRows(row.id, enabled);
  if (!rows.length) return;
  const { error } = await db.from("schedules").upsert(rows, {
    onConflict: "chat_id,report_type,time_of_day",
    // Re-enable the two default rows after an explicit Start/Confirm;
    // custom-time rows are not in this upsert and remain untouched.
    ignoreDuplicates: false,
  });
  if (error) throw error;
}

async function disableSchedulesForMarkets(chatDbId: string, reportTypes: string[]): Promise<void> {
  if (!reportTypes.length) return;
  await db.from("schedules").update({ enabled: false, next_run_at: null })
    .eq("chat_id", chatDbId).in("report_type", reportTypes);
}

async function renderOnboarding(
  destinationChatId: number,
  row: any,
  messageId?: number,
  notice?: string,
  langOverride?: "fa" | "en",
): Promise<boolean> {
  const lang = langOverride ?? (row.language === "en" ? "en" : "fa");
  const links = await botLinks(lang);
  const context = destinationChatId === row.chat_id &&
      ["group", "supergroup"].includes(row.type)
    ? "group"
    : "private";
  const payload: any = {
    chat_id: destinationChatId,
    text: `${notice ? `${escapeTelegramHtml(notice)}\n\n` : ""}${sharedOnboardingStatusText(row, lang)}`,
    parse_mode: "HTML",
    disable_web_page_preview: true,
    reply_markup: {
      inline_keyboard: sharedOnboardingKeyboard(row, lang, {
        dashboardUrl: DASHBOARD_URL,
        links,
        context,
      }),
    },
  };
  if (messageId) payload.message_id = messageId;
  const result = await tg(messageId ? "editMessageText" : "sendMessage", payload);
  if (result?.ok && !messageId && context === "group") {
    await db.from("chats").update({ setup_message_id: result.result?.message_id ?? null }).eq("id", row.id);
  }
  return !!result?.ok;
}

async function sendGroupWelcome(row: any): Promise<void> {
  if (!row || row.type === "channel" || row.onboarding_status !== "pending") return;
  const dedupeKey = `welcome:${row.id}`;
  if (!(await claimOnboardingEvent(row.id, "welcome", dedupeKey))) return;
  const sent = await renderOnboarding(row.chat_id, row);
  if (!sent) await releaseOnboardingEvent(dedupeKey);
}

async function sendChannelSetupDm(
  row: any,
  telegramUserId: number,
  langOverride?: "fa" | "en",
): Promise<void> {
  if (!row || row.type !== "channel" || !telegramUserId) return;
  const dedupeKey = `channel-dm:${row.id}:${telegramUserId}`;
  if (!(await claimOnboardingEvent(row.id, "channel-dm", dedupeKey, telegramUserId))) return;
  const lang = langOverride ?? (row.language === "en" ? "en" : "fa");
  const username = await getBotUsername();
  const setupUrl = username ? `https://t.me/${username}?start=setup_${row.chat_id}` : null;
  const text = lang === "en"
    ? `<b>📣 GMIB channel setup</b>\n\nI was added to <b>${isolateAuto(escapeTelegramHtml(row.title))}</b>. I will not post setup messages in the channel. Open setup here or connect it from the dashboard with a channel claim code.`
    : `<b>📣 راه‌اندازی کانال GMIB</b>\n\nبه کانال <b>${isolateAuto(escapeTelegramHtml(row.title))}</b> اضافه شدم. پیام تنظیمات داخل کانال نمی‌فرستم. راه‌اندازی را همین‌جا انجام بده یا از داشبورد با کد اتصال کانال وصلش کن.`;
  const keyboard: any[][] = [];
  if (setupUrl) keyboard.push([{ text: lang === "en" ? "⚙️ Set up this channel" : "⚙️ راه‌اندازی این کانال", url: setupUrl }]);
  keyboard.push([dashboardButton(lang, lang === "en" ? "⚙️ Admin dashboard" : "⚙️ داشبورد مدیر")]);
  const result = await tg("sendMessage", {
    chat_id: telegramUserId,
    text,
    parse_mode: "HTML",
    disable_web_page_preview: true,
    reply_markup: { inline_keyboard: keyboard },
  });
  // A bot cannot DM an admin who has never started it. Release the claim so
  // a later promotion can retry; /start and /setup remain available.
  if (!result?.ok) await releaseOnboardingEvent(dedupeKey);
}

// Connect this chat to a dashboard account with a one-time code generated
// in the dashboard (public.create_chat_claim_code). Only the code hash is
// stored; consumption is a single conditional UPDATE so a code cannot be
// redeemed twice, even by concurrent requests.
async function handleClaim(msg: any, row: any, lang: "fa" | "en", code: string | "usage"): Promise<void> {
  const chat = msg.chat;
  const t = messages[lang];
  if (code === "usage") {
    await tg("sendMessage", {
      chat_id: chat.id,
      text: t.claimUsage,
      reply_markup: { inline_keyboard: [[dashboardButton(lang)]] },
    });
    return;
  }
  const from = msg.from;
  if (!from || !(await isAdmin(String(chat.id), from.id))) {
    const username = await getBotUsername();
    await tg("sendMessage", {
      chat_id: chat.id,
      text: t.notAdmin,
      ...(username ? {
        reply_markup: { inline_keyboard: [[{
          text: lang === "en" ? "💬 Open GMIB privately" : "💬 چت خصوصی GMIB",
          url: `https://t.me/${username}?start=menu`,
        }]] },
      } : {}),
    });
    return;
  }
  if (!row) {
    await tg("sendMessage", {
      chat_id: chat.id,
      text: t.claimInvalid,
      reply_markup: { inline_keyboard: [[dashboardButton(lang)]] },
    });
    return;
  }
  // Brute-force brake: at most 10 failed claims per chat per 10 minutes.
  // Codes carry ~50 bits and live 15 minutes, so this is defence in depth.
  const since = new Date(Date.now() - 10 * 60 * 1000).toISOString();
  const { count: recentFailures } = await db.from("system_logs")
    .select("id", { count: "exact", head: true })
    .eq("scope", "telegram-claim").eq("level", "warn")
    .eq("meta->>chat_id", String(chat.id)).gte("created_at", since);
  if ((recentFailures ?? 0) >= 10) {
    await tg("sendMessage", {
      chat_id: chat.id,
      text: t.claimRateLimited,
      reply_markup: { inline_keyboard: [[dashboardButton(lang)]] },
    });
    return;
  }
  const codeHash = await hashClaimCode(code);
  const { data: claimed, error: claimError } = await db.from("chat_claim_codes")
    .update({
      used_at: new Date().toISOString(),
      claimed_chat_id: row.id,
      claimed_telegram_user_id: from.id,
    })
    .eq("code_hash", codeHash)
    .eq("purpose", "group")
    .is("used_at", null)
    .is("invalidated_at", null)
    .gt("expires_at", new Date().toISOString())
    .select("user_id")
    .maybeSingle();
  if (claimError || !claimed) {
    await db.from("system_logs").insert({
      scope: "telegram-claim", level: "warn",
      message: `Failed chat claim for chat ${chat.id}`,
      meta: { chat_id: String(chat.id), telegram_user_id: from.id },
    });
    await tg("sendMessage", {
      chat_id: chat.id,
      text: t.claimInvalid,
      reply_markup: { inline_keyboard: [[dashboardButton(lang)]] },
    });
    return;
  }
  const { error: linkError } = await db.from("chat_admins")
    .upsert(
      { chat_id: row.id, user_id: claimed.user_id },
      { onConflict: "chat_id,user_id", ignoreDuplicates: true },
    );
  if (linkError) {
    await db.from("system_logs").insert({
      scope: "telegram-claim", level: "error",
      message: `Chat claim link failed for chat ${chat.id}: ${linkError.message}`,
      meta: { chat_id: String(chat.id), telegram_user_id: from.id },
    });
    await tg("sendMessage", {
      chat_id: chat.id,
      text: t.claimInvalid,
      reply_markup: { inline_keyboard: [[dashboardButton(lang)]] },
    });
    return;
  }
  await db.from("system_logs").insert({
    scope: "telegram-claim", level: "info",
    message: `Chat ${chat.title ?? chat.id} connected to a dashboard account`,
    meta: { chat_id: String(chat.id), telegram_user_id: from.id },
  });
  await tg("sendMessage", {
    chat_id: chat.id,
    text: t.claimSuccess,
    reply_markup: { inline_keyboard: [[
      { text: lang === "en" ? "⚙️ Settings" : "⚙️ تنظیمات", callback_data: "gmib:menu" },
      dashboardButton(lang),
    ]] },
  });
}


async function resolveTelegramChat(target: string): Promise<any | null> {
  const result = await tg("getChat", { chat_id: target });
  return result?.ok ? result.result : null;
}

async function handleChannelClaim(msg: any, code: string, target: string): Promise<void> {
  const from = msg.from;
  if (!from) return;
  const prefs = await loadPrivatePreferences(msg);
  const lang = prefs.language;
  const fail = async (fa: string, en: string) => {
    await db.from("system_logs").insert({
      scope: "telegram-channel-claim", level: "warn",
      message: `Failed channel claim for target ${target}`,
      meta: { target, telegram_user_id: from.id },
    });
    await sendPrivateMessage(
      msg.chat.id,
      lang === "en" ? en : fa,
      privateErrorKeyboard(lang),
    );
  };
  const since = new Date(Date.now() - 10 * 60 * 1000).toISOString();
  const { count: recentFailures } = await db.from("system_logs")
    .select("id", { count: "exact", head: true })
    .eq("scope", "telegram-channel-claim").eq("level", "warn")
    .eq("meta->>telegram_user_id", String(from.id)).gte("created_at", since);
  if ((recentFailures ?? 0) >= 10) {
    await sendPrivateMessage(
      msg.chat.id,
      messages[lang].claimRateLimited,
      privateErrorKeyboard(lang),
    );
    return;
  }
  const channel = await resolveTelegramChat(target);
  if (!channel || channel.type !== "channel") {
    await fail(
      "کانال را پیدا نکردم. آیدی یا شناسه عددی را چک کن؛ ربات هم باید مدیر کانال باشد.",
      "Channel not found. Check its public username or numeric ID; GMIB must also be a channel admin.",
    );
    return;
  }
  const member = await tg("getChatMember", { chat_id: channel.id, user_id: from.id });
  const me = await tg("getMe", {});
  const botMember = me?.result?.id
    ? await tg("getChatMember", { chat_id: channel.id, user_id: me.result.id })
    : null;
  if (!isTelegramAdminStatus(member?.result?.status)) {
    await fail(
      "فقط مدیر همان کانال می‌تواند وصلش کند.",
      "Only that channel's creator or an admin can connect it to the dashboard.",
    );
    return;
  }
  if (!["administrator", "member"].includes(botMember?.result?.status)) {
    await fail(
      "اول GMIB را به‌عنوان مدیر به کانال اضافه کن، بعد دوباره تلاش کن.",
      "Add GMIB as a channel admin first, then try again.",
    );
    return;
  }
  const row = await registerChat(channel, botMember.result.status);
  const codeHash = await hashClaimCode(code);
  const { data: claimed, error: claimError } = await db.from("chat_claim_codes")
    .update({
      used_at: new Date().toISOString(),
      claimed_chat_id: row.id,
      claimed_telegram_user_id: from.id,
    })
    .eq("code_hash", codeHash)
    .eq("purpose", "channel")
    .is("used_at", null)
    .is("invalidated_at", null)
    .gt("expires_at", new Date().toISOString())
    .select("user_id,purpose")
    .maybeSingle();
  if (claimError || !claimed || !canClaimChannel({
    purpose: claimed.purpose,
    chatType: channel.type,
    memberStatus: member.result.status,
    codeValid: true,
  })) {
    await fail(
      "این کد کار نمی‌کند یا تمام شده. از داشبورد کد تازه بگیر.",
      "This channel connection code is invalid or expired. Get a new code from the dashboard.",
    );
    return;
  }
  const { error: linkError } = await db.from("chat_admins").upsert(
    { chat_id: row.id, user_id: claimed.user_id },
    { onConflict: "chat_id,user_id", ignoreDuplicates: true },
  );
  if (linkError) {
    await fail(
      "کانال وصل نشد. کمی بعد با کد تازه بزن.",
      "The channel connection did not complete. Try again shortly with a new code.",
    );
    return;
  }
  await db.from("system_logs").insert({
    scope: "telegram-channel-claim", level: "info",
    message: `Channel ${channel.title ?? channel.id} connected to a dashboard account`,
    meta: { chat_id: String(channel.id), telegram_user_id: from.id },
  });
  const notice = lang === "en"
    ? `✅ “${channel.title ?? target}” is connected to your dashboard account. Now choose its markets:`
    : `✅ کانال «${channel.title ?? target}» به داشبوردت وصل شد. بازارها را انتخاب کن:`;
  await renderOnboarding(msg.chat.id, row, undefined, notice, lang);
}

const privateResponseCache = new Map<string, { expiresAt: number; value: any }>();

interface PendingScheduleTime {
  targetChatId: string;
  market: string;
  requestedAt: string;
}

interface PendingSource {
  targetChatId: string;
  market: string;
  requestedAt: string;
  url: string | null;
  name: string | null;
  format: string | null;
  language: string | null;
  latestTitle: string | null;
  latestUrl: string | null;
  itemCount: number | null;
}

interface PrivateState {
  prefs: PrivatePreferences;
  pendingDonationRequestedAt: string | null;
  pendingAiQuestionRequestedAt: string | null;
  pendingScheduleTime: PendingScheduleTime | null;
  pendingSource: PendingSource | null;
}

async function loadPrivateState(msg: any): Promise<PrivateState> {
  const userId = msg?.from?.id;
  if (!userId) {
    return {
      prefs: normalizePrivatePreferences(null, msg?.from?.language_code),
      pendingDonationRequestedAt: null,
      pendingAiQuestionRequestedAt: null,
      pendingScheduleTime: null,
      pendingSource: null,
    };
  }
  const { data, error } = await db.from("telegram_user_preferences")
    .select("language,timezone,favorite_market,pending_donation_requested_at,pending_ai_question_requested_at,pending_schedule_chat_id,pending_schedule_market,pending_schedule_requested_at,pending_source_chat_id,pending_source_market,pending_source_url,pending_source_name,pending_source_format,pending_source_language,pending_source_latest_title,pending_source_latest_url,pending_source_item_count,pending_source_requested_at")
    .eq("telegram_user_id", userId)
    .maybeSingle();
  if (error) {
    // Activation order applies the migration before this webhook. If the
    // table is temporarily unavailable, defaults keep the menu usable;
    // data requests still fail closed at the rate-limit RPC.
    return {
      prefs: normalizePrivatePreferences(null, msg?.from?.language_code),
      pendingDonationRequestedAt: null,
      pendingAiQuestionRequestedAt: null,
      pendingScheduleTime: null,
      pendingSource: null,
    };
  }
  return {
    prefs: normalizePrivatePreferences(data, msg?.from?.language_code),
    pendingDonationRequestedAt: data?.pending_donation_requested_at ?? null,
    pendingAiQuestionRequestedAt: data?.pending_ai_question_requested_at ?? null,
    pendingScheduleTime: data?.pending_schedule_chat_id &&
        data?.pending_schedule_market && data?.pending_schedule_requested_at
      ? {
          targetChatId: String(data.pending_schedule_chat_id),
          market: data.pending_schedule_market,
          requestedAt: data.pending_schedule_requested_at,
        }
      : null,
    pendingSource: data?.pending_source_chat_id &&
        data?.pending_source_market && data?.pending_source_requested_at
      ? {
          targetChatId: String(data.pending_source_chat_id),
          market: data.pending_source_market,
          requestedAt: data.pending_source_requested_at,
          url: data.pending_source_url ?? null,
          name: data.pending_source_name ?? null,
          format: data.pending_source_format ?? null,
          language: data.pending_source_language ?? null,
          latestTitle: data.pending_source_latest_title ?? null,
          latestUrl: data.pending_source_latest_url ?? null,
          itemCount: data.pending_source_item_count ?? null,
        }
      : null,
  };
}

async function loadPrivatePreferences(msg: any): Promise<PrivatePreferences> {
  return (await loadPrivateState(msg)).prefs;
}

const CLEAR_PENDING_SOURCE = {
  pending_source_chat_id: null,
  pending_source_market: null,
  pending_source_url: null,
  pending_source_name: null,
  pending_source_format: null,
  pending_source_language: null,
  pending_source_latest_title: null,
  pending_source_latest_url: null,
  pending_source_item_count: null,
  pending_source_requested_at: null,
};

async function setPendingDonationAmount(
  userId: number,
  prefs: PrivatePreferences,
  pending: boolean,
): Promise<boolean> {
  const { error } = await db.from("telegram_user_preferences").upsert({
    telegram_user_id: userId,
    language: prefs.language,
    timezone: prefs.timezone,
    favorite_market: prefs.favoriteMarket,
    pending_donation_requested_at: pending ? new Date().toISOString() : null,
    ...(pending ? { pending_ai_question_requested_at: null, pending_schedule_chat_id: null, pending_schedule_market: null, pending_schedule_requested_at: null, ...CLEAR_PENDING_SOURCE } : {}),
  }, { onConflict: "telegram_user_id" });
  return !error;
}

const PENDING_AI_QUESTION_TTL_MS = 15 * 60_000;

async function setPendingAiQuestion(
  userId: number,
  prefs: PrivatePreferences,
  pending: boolean,
): Promise<boolean> {
  const { error } = await db.from("telegram_user_preferences").upsert({
    telegram_user_id: userId,
    language: prefs.language,
    timezone: prefs.timezone,
    favorite_market: prefs.favoriteMarket,
    pending_ai_question_requested_at: pending ? new Date().toISOString() : null,
    ...(pending ? { pending_donation_requested_at: null, pending_schedule_chat_id: null, pending_schedule_market: null, pending_schedule_requested_at: null, ...CLEAR_PENDING_SOURCE } : {}),
  }, { onConflict: "telegram_user_id" });
  return !error;
}

function pendingAiQuestionActive(value: string | null): boolean {
  if (!value) return false;
  const requestedAt = new Date(value).getTime();
  return Number.isFinite(requestedAt) &&
    Date.now() - requestedAt <= PENDING_AI_QUESTION_TTL_MS;
}

const PENDING_SCHEDULE_TIME_TTL_MS = 15 * 60_000;

function pendingScheduleTimeActive(value: PendingScheduleTime | null): boolean {
  if (!value || (value.market !== "private" && !markets.includes(value.market as any))) return false;
  const requestedAt = new Date(value.requestedAt).getTime();
  return Number.isFinite(requestedAt) &&
    Date.now() - requestedAt <= PENDING_SCHEDULE_TIME_TTL_MS;
}

async function setPendingScheduleTime(
  userId: number,
  prefs: PrivatePreferences,
  pending: { targetChatId: string; market: string } | null,
): Promise<boolean> {
  const { error } = await db.from("telegram_user_preferences").upsert({
    telegram_user_id: userId,
    language: prefs.language,
    timezone: prefs.timezone,
    favorite_market: prefs.favoriteMarket,
    pending_schedule_chat_id: pending?.targetChatId ?? null,
    pending_schedule_market: pending?.market ?? null,
    pending_schedule_requested_at: pending ? new Date().toISOString() : null,
    ...(pending
      ? { pending_donation_requested_at: null, pending_ai_question_requested_at: null, ...CLEAR_PENDING_SOURCE }
      : {}),
  }, { onConflict: "telegram_user_id" });
  return !error;
}

async function rememberPendingScheduleTime(
  from: any,
  targetChatId: string | number,
  market: string,
): Promise<void> {
  if (!from?.id || !markets.includes(market as any)) return;
  const prefs = await loadPrivatePreferences({ from });
  await setPendingScheduleTime(from.id, prefs, {
    targetChatId: String(targetChatId),
    market,
  });
}

async function clearPendingScheduleTime(from: any): Promise<void> {
  if (!from?.id) return;
  const prefs = await loadPrivatePreferences({ from });
  await setPendingScheduleTime(from.id, prefs, null);
}

const PENDING_SOURCE_TTL_MS = 15 * 60_000;

function pendingSourceActive(value: PendingSource | null): boolean {
  if (!value || !markets.includes(value.market as any)) return false;
  const requestedAt = new Date(value.requestedAt).getTime();
  return Number.isFinite(requestedAt) &&
    Date.now() - requestedAt <= PENDING_SOURCE_TTL_MS;
}

async function setPendingSource(
  userId: number,
  prefs: PrivatePreferences,
  pending: Omit<PendingSource, "requestedAt"> | null,
): Promise<boolean> {
  const { error } = await db.from("telegram_user_preferences").upsert({
    telegram_user_id: userId,
    language: prefs.language,
    timezone: prefs.timezone,
    favorite_market: prefs.favoriteMarket,
    pending_source_chat_id: pending?.targetChatId ?? null,
    pending_source_market: pending?.market ?? null,
    pending_source_url: pending?.url ?? null,
    pending_source_name: pending?.name ?? null,
    pending_source_format: pending?.format ?? null,
    pending_source_language: pending?.language ?? null,
    pending_source_latest_title: pending?.latestTitle ?? null,
    pending_source_latest_url: pending?.latestUrl ?? null,
    pending_source_item_count: pending?.itemCount ?? null,
    pending_source_requested_at: pending ? new Date().toISOString() : null,
    ...(pending
      ? {
          pending_donation_requested_at: null,
          pending_ai_question_requested_at: null,
          pending_schedule_chat_id: null,
          pending_schedule_market: null,
          pending_schedule_requested_at: null,
        }
      : {}),
  }, { onConflict: "telegram_user_id" });
  return !error;
}

async function rememberPendingSource(
  from: any,
  targetChatId: string | number,
  market: string,
): Promise<void> {
  if (!from?.id || !markets.includes(market as any)) return;
  const prefs = await loadPrivatePreferences({ from });
  await setPendingSource(from.id, prefs, {
    targetChatId: String(targetChatId),
    market,
    url: null,
    name: null,
    format: null,
    language: null,
    latestTitle: null,
    latestUrl: null,
    itemCount: null,
  });
}

async function clearPendingSource(from: any): Promise<void> {
  if (!from?.id) return;
  const prefs = await loadPrivatePreferences({ from });
  await setPendingSource(from.id, prefs, null);
}

let donationConfigCache: { expiresAt: number; value: DonationConfig } | null = null;

async function loadDonationConfig(forceRefresh = false): Promise<DonationConfig> {
  if (!forceRefresh && donationConfigCache && donationConfigCache.expiresAt > Date.now()) {
    return donationConfigCache.value;
  }
  const env = {
    GMIB_DONATION_STARS_ENABLED: Deno.env.get("GMIB_DONATION_STARS_ENABLED"),
    GMIB_DONATION_SUGGESTED_STARS: Deno.env.get("GMIB_DONATION_SUGGESTED_STARS"),
    GMIB_DONATION_EXTERNAL_URL: Deno.env.get("GMIB_DONATION_EXTERNAL_URL"),
  };
  const { data, error } = await db.from("app_settings")
    .select("key,value")
    .in("key", [...DONATION_SETTING_KEYS]);
  // On a settings read failure, env/default config applies and Stars stay
  // off unless the deployment explicitly enabled the env fallback.
  const value = normalizeDonationConfig(error ? [] : data ?? [], env);
  donationConfigCache = { expiresAt: Date.now() + 30_000, value };
  return value;
}

async function savePrivatePreferences(
  userId: number,
  prefs: PrivatePreferences,
): Promise<boolean> {
  const { error } = await db.from("telegram_user_preferences").upsert({
    telegram_user_id: userId,
    language: prefs.language,
    timezone: prefs.timezone,
    favorite_market: prefs.favoriteMarket,
  }, { onConflict: "telegram_user_id" });
  return !error;
}

async function sendPrivateMessage(
  chatId: number,
  text: string,
  keyboard: any[][],
  messageId?: number,
): Promise<boolean> {
  const payload: any = {
    chat_id: chatId,
    text,
    parse_mode: "HTML",
    disable_web_page_preview: true,
    reply_markup: { inline_keyboard: keyboard },
  };
  if (messageId) {
    const edited = await tg("editMessageText", { ...payload, message_id: messageId });
    if (edited?.ok) return true;
  }
  const sent = await tg("sendMessage", payload);
  return !!sent?.ok;
}

interface PrivateDeliveryState {
  chat: any | null;
  schedules: PrivateScheduleItem[];
  alerts: PrivateAlertState;
}

function privateAlertState(chat: any): PrivateAlertState {
  if (!chat) return { breaking: false, calendar: false, sharp: false };
  const settings = normalizeAlertSettings(
    chat.alert_settings,
    chat.breaking_news_enabled !== false,
  );
  return {
    breaking: settings.breakingEnabled,
    calendar: settings.calendarEnabled,
    sharp: settings.sharpMoveEnabled,
  };
}

async function loadPrivateDelivery(
  telegramUserId: number,
  create = false,
): Promise<PrivateDeliveryState> {
  const { data: existing } = await db.from("chats").select("*")
    .eq("chat_id", telegramUserId).eq("type", "private").maybeSingle();
  let chat = existing ?? null;
  if (!chat && create) {
    const { data, error } = await db.from("chats").insert({
      chat_id: telegramUserId,
      type: "private",
      title: "چت خصوصی GMIB",
      language: "fa",
      timezone: "Asia/Tehran",
      enabled_markets: [],
      asset_preferences: { commodities: [] },
      alert_settings: alertSettingsToJson({
        breakingEnabled: false,
        calendarEnabled: false,
        sharpMoveEnabled: false,
        pinRedCalendarEvents: false,
        pinImportantAlerts: false,
      }),
      breaking_news_enabled: false,
      is_active: true,
      onboarding_status: "completed",
    }).select("*").single();
    if (error) {
      const { data: raced } = await db.from("chats").select("*")
        .eq("chat_id", telegramUserId).eq("type", "private").maybeSingle();
      chat = raced ?? null;
    } else {
      chat = data;
    }
  }
  if (!chat) {
    return {
      chat: null,
      schedules: [],
      alerts: { breaking: false, calendar: false, sharp: false },
    };
  }
  const { data: schedules } = await db.from("schedules")
    .select("time_of_day,enabled")
    .eq("chat_id", chat.id)
    .order("time_of_day");
  return {
    chat,
    schedules: (schedules ?? []).map((row: any) => ({
      time_of_day: String(row.time_of_day).slice(0, 5),
      enabled: row.enabled === true,
    })),
    alerts: privateAlertState(chat),
  };
}

function privateReportType(prefs: PrivatePreferences): PrivateMarket {
  return prefs.favoriteMarket === "economy" ? "forex" : prefs.favoriteMarket;
}

async function syncPrivateDeliveryPrefs(
  telegramUserId: number,
  prefs: PrivatePreferences,
  options: { moveSchedules?: boolean } = {},
): Promise<PrivateDeliveryState> {
  const state = await loadPrivateDelivery(telegramUserId, true);
  if (!state.chat) return state;
  const market = privateReportType(prefs);
  const enabledMarkets = market === "gold" || market === "oil"
    ? ["commodities"]
    : [market];
  const assetPreferences = market === "gold"
    ? { commodities: ["gold"] }
    : market === "oil"
      ? { commodities: ["oil"] }
      : { commodities: [] };
  await db.from("chats").update({
    language: prefs.language,
    timezone: prefs.timezone,
    enabled_markets: enabledMarkets,
    asset_preferences: assetPreferences,
    is_active: true,
  }).eq("id", state.chat.id);
  if (options.moveSchedules) {
    await db.from("schedules").update({
      report_type: market === "gold" || market === "oil" ? "commodities" : market,
    }).eq("chat_id", state.chat.id);
  }
  return loadPrivateDelivery(telegramUserId);
}

function nextPrivateRun(time: string, timezone: string): string {
  const now = new Date();
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(now);
  const value = (type: string) =>
    Number(parts.find((part) => part.type === type)?.value ?? 0);
  const localNow = Date.UTC(
    value("year"), value("month") - 1, value("day"),
    value("hour"), value("minute"),
  );
  const offset = localNow - Math.floor(now.getTime() / 60_000) * 60_000;
  const [hour, minute] = time.split(":").map(Number);
  let localTarget = Date.UTC(
    value("year"), value("month") - 1, value("day"), hour, minute,
  );
  if (localTarget <= localNow) localTarget += 24 * 60 * 60_000;
  return new Date(localTarget - offset).toISOString();
}

async function addPrivateScheduleTime(
  userId: number,
  prefs: PrivatePreferences,
  time: string,
): Promise<string> {
  const fa = prefs.language === "fa";
  const displayTime = fa
    ? time.replace(/\d/g, (digit) => "۰۱۲۳۴۵۶۷۸۹"[Number(digit)])
    : time;
  const state = await syncPrivateDeliveryPrefs(userId, prefs);
  if (!state.chat) {
    return fa ? "نشد ذخیره کنم؛ دوباره بزن." : "I could not save it; try again.";
  }
  const existing = state.schedules.find((item) => item.time_of_day === time);
  if (existing?.enabled) {
    return fa
      ? `✅ ساعت ${displayTime} از قبل روشن بود.`
      : `✅ ${displayTime} was already on.`;
  }
  if (!existing && state.schedules.length >= MAX_REPORT_TIMES_PER_MARKET) {
    return fa
      ? `همین ${String(MAX_REPORT_TIMES_PER_MARKET).replace(/\d/g, (digit) => "۰۱۲۳۴۵۶۷۸۹"[Number(digit)])} ساعت کافی است.`
      : `You already have ${MAX_REPORT_TIMES_PER_MARKET} times.`;
  }
  const { error } = await db.from("schedules").upsert({
    chat_id: state.chat.id,
    report_type: privateReportType(prefs) === "gold" ||
        privateReportType(prefs) === "oil"
      ? "commodities"
      : privateReportType(prefs),
    time_of_day: time,
    enabled: true,
    next_run_at: nextPrivateRun(time, prefs.timezone),
  }, { onConflict: "chat_id,report_type,time_of_day", ignoreDuplicates: false });
  if (error) return fa ? "نشد ذخیره کنم؛ دوباره بزن." : "I could not save it; try again.";
  return fa
    ? `✅ گزارش ساعت ${displayTime} روشن شد.`
    : `✅ Report at ${displayTime} is on.`;
}

async function togglePrivateScheduleTime(
  userId: number,
  prefs: PrivatePreferences,
  time: string,
): Promise<string> {
  const state = await syncPrivateDeliveryPrefs(userId, prefs);
  const existing = state.schedules.find((item) => item.time_of_day === time);
  if (!state.chat || !existing) {
    return prefs.language === "fa" ? "این ساعت پیدا نشد." : "That time was not found.";
  }
  const enabled = !existing.enabled;
  const { error } = await db.from("schedules").update({
    enabled,
    next_run_at: enabled ? nextPrivateRun(time, prefs.timezone) : null,
  }).eq("chat_id", state.chat.id).eq("time_of_day", time);
  if (error) {
    return prefs.language === "fa" ? "نشد ذخیره کنم؛ دوباره بزن." : "I could not save it; try again.";
  }
  const displayTime = prefs.language === "fa"
    ? time.replace(/\d/g, (digit) => "۰۱۲۳۴۵۶۷۸۹"[Number(digit)])
    : time;
  return prefs.language === "fa"
    ? `✅ ساعت ${displayTime} ${enabled ? "روشن" : "خاموش"} شد.`
    : `✅ ${displayTime} is ${enabled ? "on" : "off"}.`;
}

async function deletePrivateScheduleTime(
  userId: number,
  prefs: PrivatePreferences,
  time: string,
): Promise<string> {
  const state = await loadPrivateDelivery(userId);
  if (!state.chat) {
    return prefs.language === "fa" ? "این ساعت پیدا نشد." : "That time was not found.";
  }
  const { error } = await db.from("schedules").delete()
    .eq("chat_id", state.chat.id).eq("time_of_day", time);
  return error
    ? (prefs.language === "fa" ? "نشد حذف کنم؛ دوباره بزن." : "I could not delete it; try again.")
    : (prefs.language === "fa" ? "✅ ساعت حذف شد." : "✅ Time deleted.");
}

async function togglePrivateAlert(
  userId: number,
  prefs: PrivatePreferences,
  kind: "breaking" | "calendar" | "sharp",
): Promise<string> {
  const state = await syncPrivateDeliveryPrefs(userId, prefs);
  if (!state.chat) {
    return prefs.language === "fa" ? "نشد ذخیره کنم؛ دوباره بزن." : "I could not save it; try again.";
  }
  const current = normalizeAlertSettings(
    state.chat.alert_settings,
    state.chat.breaking_news_enabled !== false,
  );
  const next = {
    ...current,
    pinRedCalendarEvents: false,
    pinImportantAlerts: false,
    breakingEnabled: kind === "breaking" ? !current.breakingEnabled : current.breakingEnabled,
    calendarEnabled: kind === "calendar" ? !current.calendarEnabled : current.calendarEnabled,
    sharpMoveEnabled: kind === "sharp" ? !current.sharpMoveEnabled : current.sharpMoveEnabled,
  };
  const { error } = await db.from("chats").update({
    alert_settings: alertSettingsToJson(next),
    breaking_news_enabled: next.breakingEnabled,
  }).eq("id", state.chat.id);
  if (error) {
    return prefs.language === "fa" ? "نشد ذخیره کنم؛ دوباره بزن." : "I could not save it; try again.";
  }
  const labels = {
    breaking: { fa: "خبر فوری", en: "Breaking news" },
    calendar: { fa: "رویداد مهم", en: "Key events" },
    sharp: { fa: "جهش یا افت شدید", en: "Sharp price moves" },
  } as const;
  const enabled = kind === "breaking" ? next.breakingEnabled
    : kind === "calendar" ? next.calendarEnabled : next.sharpMoveEnabled;
  return prefs.language === "fa"
    ? `✅ ${labels[kind].fa} ${enabled ? "روشن" : "خاموش"} شد.`
    : `✅ ${labels[kind].en} ${enabled ? "on" : "off"}.`;
}

async function renderPrivateMenu(
  chatId: number,
  prefs: PrivatePreferences,
  messageId?: number,
  notice?: string,
): Promise<void> {
  await sendPrivateMessage(
    chatId,
    `${notice ? `${escapeTelegramHtml(notice)}\n\n` : ""}${privateUserMenuText(prefs.language, prefs.favoriteMarket)}`,
    privateMenuKeyboard(prefs.language, null, DASHBOARD_URL, {
      favoriteMarket: prefs.favoriteMarket,
    }),
    messageId,
  );
}

async function renderPrivateAdd(
  chatId: number,
  prefs: PrivatePreferences,
  messageId?: number,
  notice?: string,
): Promise<void> {
  const links = await botLinks(prefs.language);
  await sendPrivateMessage(
    chatId,
    `${notice ? `${escapeTelegramHtml(notice)}\n\n` : ""}${privateAddText(prefs.language)}`,
    privateAddKeyboard(prefs.language, links),
    messageId,
  );
}

async function renderPrivateSettings(
  chatId: number,
  prefs: PrivatePreferences,
  messageId?: number,
  notice?: string,
): Promise<void> {
  const config = await loadDonationConfig();
  const delivery = await loadPrivateDelivery(chatId);
  await sendPrivateMessage(
    chatId,
    `${notice ? `${escapeTelegramHtml(notice)}\n\n` : ""}${privateSettingsText(prefs.language, prefs, {
      times: delivery.schedules.filter((item) => item.enabled).map((item) => item.time_of_day),
      alertsOn: Object.values(delivery.alerts).filter(Boolean).length,
    })}`,
    privateSettingsKeyboard(prefs.language, DASHBOARD_URL, {
      supportAvailable: donationSupportAvailable(config),
    }),
    messageId,
  );
}

async function renderPrivateReportChoice(
  chatId: number,
  prefs: PrivatePreferences,
  messageId?: number,
  notice?: string,
): Promise<void> {
  const fa = prefs.language === "fa";
  await sendPrivateMessage(
    chatId,
    `${notice ? `${escapeTelegramHtml(notice)}\n\n` : ""}${fa
      ? "<b>📊 گزارش بازار</b>\n\nکدام بازار؟ قیمت، خبر و رویداد مهمش با هم می‌آید."
      : "<b>📊 Market report</b>\n\nWhich market? Prices, headlines, and key events arrive together."}`,
    privateReportKeyboard(prefs.language, prefs.favoriteMarket),
    messageId,
  );
}

async function renderPrivateTime(
  chatId: number,
  prefs: PrivatePreferences,
  messageId?: number,
  notice?: string,
): Promise<void> {
  const state = await loadPrivateDelivery(chatId);
  await sendPrivateMessage(
    chatId,
    `${notice ? `${escapeTelegramHtml(notice)}\n\n` : ""}${privateTimeText(
      prefs.language, privateReportType(prefs), state.schedules,
    )}`,
    privateTimeKeyboard(prefs.language, state.schedules),
    messageId,
  );
}

async function renderPrivateTimeAdd(
  chatId: number,
  prefs: PrivatePreferences,
  messageId?: number,
  notice?: string,
): Promise<void> {
  const state = await loadPrivateDelivery(chatId);
  await sendPrivateMessage(
    chatId,
    `${notice ? `${escapeTelegramHtml(notice)}\n\n` : ""}${privateTimeAddText(
      prefs.language, privateReportType(prefs),
    )}`,
    privateTimeAddKeyboard(prefs.language, state.schedules),
    messageId,
  );
}

async function renderPrivateAlerts(
  chatId: number,
  prefs: PrivatePreferences,
  messageId?: number,
  notice?: string,
): Promise<void> {
  const state = await loadPrivateDelivery(chatId);
  await sendPrivateMessage(
    chatId,
    `${notice ? `${escapeTelegramHtml(notice)}\n\n` : ""}${privateAlertsText(
      prefs.language, privateReportType(prefs),
    )}`,
    privateAlertsKeyboard(prefs.language, state.alerts),
    messageId,
  );
}

async function renderPrivateLanguage(
  chatId: number,
  prefs: PrivatePreferences,
  messageId?: number,
  notice?: string,
): Promise<void> {
  const fa = prefs.language === "fa";
  const text = fa
    ? "<b>🌐 زبان</b>\n\nزبان را انتخاب کن."
    : "<b>🌐 Language</b>\n\nChoose a language.";
  await sendPrivateMessage(
    chatId,
    `${notice ? `${escapeTelegramHtml(notice)}\n\n` : ""}${text}`,
    privateLanguageKeyboard(prefs.language, prefs.timezone),
    messageId,
  );
}

async function claimPrivateDataRequest(
  chatId: number,
  userId: number,
  action: PrivateView | "calendar" | "ai",
  prefs: PrivatePreferences,
  messageId?: number,
  parent?: PrivateCallback,
  retry?: PrivateCallback,
): Promise<boolean> {
  const { data, error } = await db.rpc("claim_telegram_private_request", {
    p_telegram_user_id: userId,
    p_action: action,
  });
  if (!error && data?.allowed) return true;
  const retrySeconds = Number(data?.retry_after_seconds ?? 60);
  const text = error
    ? (prefs.language === "en"
        ? "Market data is temporarily unavailable. Please try again shortly."
        : "داده بازار فعلاً نیامده؛ کمی بعد دوباره بزن.")
    : prefs.language === "en"
      ? `Too many requests. Please wait about ${Math.max(1, Math.ceil(retrySeconds / 60))} ${Math.ceil(retrySeconds / 60) <= 1 ? "minute" : "minutes"}.`
      : `درخواست‌ها زیاد شده؛ حدود ${String(Math.max(1, Math.ceil(retrySeconds / 60))).replace(/\d/g, (digit) => "۰۱۲۳۴۵۶۷۸۹"[Number(digit)])} دقیقه صبر کن.`;
  await sendPrivateMessage(
    chatId,
    text,
    privateActionErrorKeyboard(prefs.language, retry, parent),
    messageId,
  );
  return false;
}

async function fetchPrivatePreview(args: {
  view: PrivateView;
  market: PrivateMarket;
  asset?: string;
  prefs: PrivatePreferences;
  forceRefresh?: boolean;
}): Promise<any | null> {
  const key = privateCacheKey({
    lang: args.prefs.language,
    timezone: args.prefs.timezone,
    view: args.view,
    market: args.market,
    asset: args.asset,
  });
  const cached = privateResponseCache.get(key);
  if (!args.forceRefresh && cached && cached.expiresAt > Date.now()) return cached.value;
  if (!INTERNAL_SECRET) return null;
  const response = await fetch(`${SUPABASE_URL}/functions/v1/worker-tick`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-gmib-internal-secret": INTERNAL_SECRET,
    },
    body: JSON.stringify({
      private_preview: {
        view: args.view,
        market: args.market,
        asset: args.asset ?? null,
        language: args.prefs.language,
        timezone: args.prefs.timezone,
      },
    }),
  }).catch(() => null);
  if (!response?.ok) return null;
  const value = await response.json().catch(() => null);
  if (!value?.ok) return null;
  privateResponseCache.set(key, {
    expiresAt: Date.now() + (args.view === "news" ? 120_000 : 60_000),
    value,
  });
  return value;
}

async function renderPrivateData(args: {
  chatId: number;
  userId: number;
  prefs: PrivatePreferences;
  view: PrivateView;
  market: PrivateMarket;
  asset?: string;
  messageId?: number;
  forceRefresh?: boolean;
}): Promise<void> {
  const parent: PrivateCallback = { action: "report" };
  const retry: PrivateCallback = {
    action: "refresh", view: args.view, market: args.market, asset: args.asset,
  };
  if (!(await claimPrivateDataRequest(
    args.chatId, args.userId, args.view, args.prefs, args.messageId, parent, retry,
  ))) return;
  const result = await fetchPrivatePreview(args);
  if (!result) {
    await sendPrivateMessage(
      args.chatId,
      args.prefs.language === "en"
        ? "Market data is temporarily unavailable. No stale or invented value is shown."
        : "داده بازار فعلاً نیامده؛ عدد قدیمی یا ساختگی نشان نمی‌دهیم.",
      privateActionErrorKeyboard(args.prefs.language, retry, parent),
      args.messageId,
    );
    return;
  }
  const text = args.view === "price"
    ? formatPrivatePrices({
        market: args.market,
        points: result.data_points ?? [],
        lang: args.prefs.language,
        timezone: args.prefs.timezone,
        attributions: result.attributions ?? [],
        marketHoliday: result.market_holiday,
      })
    : args.view === "news"
      ? formatPrivateNews({
          market: args.market,
          news: result.news ?? [],
          lang: args.prefs.language,
          timezone: args.prefs.timezone,
        })
      : String(result.text ?? "");
  await sendPrivateMessage(
    args.chatId,
    text,
    privateResultKeyboard({
      lang: args.prefs.language,
      prefs: args.prefs,
      market: args.market,
      view: args.view,
      asset: args.asset,
      news: result.news ?? [],
    }),
    args.messageId,
  );
}


async function renderPrivateAi(args: {
  chatId: number;
  userId: number;
  prefs: PrivatePreferences;
  task: "why_important" | "grounded_qa";
  question?: string;
  newsId?: string;
  messageId?: number;
  parent?: PrivateCallback;
}): Promise<void> {
  if (!(await claimPrivateDataRequest(
    args.chatId, args.userId, "ai", args.prefs, args.messageId, args.parent,
    { action: "ask" },
  ))) return;
  const market = args.prefs.favoriteMarket === "gold" || args.prefs.favoriteMarket === "oil"
    ? "commodities"
    : args.prefs.favoriteMarket;
  const response = INTERNAL_SECRET
    ? await fetch(`${SUPABASE_URL}/functions/v1/worker-tick`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-gmib-internal-secret": INTERNAL_SECRET,
        },
        body: JSON.stringify({
          ai_request: {
            task: args.task,
            language: args.prefs.language,
            telegram_user_id: args.userId,
            market,
            question: args.question ?? null,
            news_id: args.newsId ?? null,
          },
        }),
        signal: AbortSignal.timeout(30_000),
      }).catch(() => null)
    : null;
  const result = response?.ok ? await response.json().catch(() => null) : null;
  const relatedMarket = parsePrivateMarket(result?.market_private) ??
    args.prefs.favoriteMarket;
  await sendPrivateMessage(
    args.chatId,
    result?.text ?? (args.prefs.language === "en"
      ? "🤖 AI is temporarily unavailable; your quota was not used. Try Prices or News, or ask again shortly."
      : "🤖 هوش مصنوعی فعلاً جواب نمی‌دهد؛ سهمیه‌ات کم نشد. کمی بعد دوباره بپرس."),
    privateAiResultKeyboard(args.prefs.language, relatedMarket, args.parent),
    args.messageId,
  );
}

async function renderPrivateCalendar(args: {
  chatId: number;
  userId: number;
  prefs: PrivatePreferences;
  messageId?: number;
  forceRefresh?: boolean;
  scope?: PrivateEventScope;
}): Promise<void> {
  const scope = args.scope ?? "today";
  if (!(await claimPrivateDataRequest(
    args.chatId, args.userId, "calendar", args.prefs, args.messageId,
    undefined, { action: "events", scope },
  ))) return;
  const key = privateCacheKey({
    lang: args.prefs.language,
    timezone: args.prefs.timezone,
    view: "calendar",
  });
  const cached = privateResponseCache.get(key);
  let status = !args.forceRefresh && cached && cached.expiresAt > Date.now()
    ? cached.value
    : null;
  if (!status) {
    const { data, error } = await db.from("calendar_provider_status")
      .select("active,next_events,last_success_at")
      .eq("id", true)
      .maybeSingle();
    status = error ? { active: false, next_events: [] } : data ?? { active: false, next_events: [] };
    privateResponseCache.set(key, { expiresAt: Date.now() + 300_000, value: status });
  }
  await sendPrivateMessage(
    args.chatId,
    formatPrivateCalendar({
      events: Array.isArray(status.next_events) ? status.next_events : [],
      lang: args.prefs.language,
      timezone: args.prefs.timezone,
      active: status.active !== false,
      scope,
    }),
    privateResultKeyboard({
      lang: args.prefs.language,
      prefs: args.prefs,
      market: "economy",
      view: "calendar",
      eventScope: scope,
    }),
    args.messageId,
  );
}

async function renderPrivateMarketChoice(
  chatId: number,
  prefs: PrivatePreferences,
  action: "prices" | "news" | "market",
  messageId?: number,
  notice?: string,
): Promise<void> {
  const fa = prefs.language === "fa";
  const text = action === "prices"
    ? (fa ? "💹 قیمت کدام بازار را می‌خواهی؟" : "💹 Which market prices?")
    : action === "news"
      ? (fa ? "📰 خبر کدام بازار را می‌خواهی؟\nبازار را انتخاب کن." : "📰 Which market headlines?\nChoose a market.")
      : (fa
          ? `⭐ بازار محبوب فعلی: <b>${PRIVATE_MARKET_LABELS[prefs.favoriteMarket].fa}</b>\nبرای تغییر، بازار دیگری را انتخاب کن.`
          : `⭐ Current favorite: <b>${PRIVATE_MARKET_LABELS[prefs.favoriteMarket].en}</b>\nChoose another market to change it.`);
  const parent: PrivateCallback | undefined = action === "market"
    ? { action: "settings" }
    : undefined;
  await sendPrivateMessage(
    chatId,
    `${notice ? `${escapeTelegramHtml(notice)}\n\n` : ""}${text}`,
    privateMarketKeyboard(prefs.language, action, prefs.favoriteMarket, parent),
    messageId,
  );
}


async function renderDonationSupport(
  chatId: number,
  prefs: PrivatePreferences,
  messageId?: number,
  notice?: string,
): Promise<void> {
  const config = await loadDonationConfig();
  await sendPrivateMessage(
    chatId,
    donationSupportText(config, prefs.language, notice),
    donationSupportKeyboard(config, prefs.language),
    messageId,
  );
}

async function renderDonationTerms(
  chatId: number,
  prefs: PrivatePreferences,
  messageId?: number,
): Promise<void> {
  await sendPrivateMessage(
    chatId,
    donationTermsText(prefs.language),
    donationTermsKeyboard(prefs.language),
    messageId,
  );
}

async function loadOwnDonationPayments(userId: number): Promise<DonationPaymentSummary[]> {
  const { data, error } = await db.from("donation_payments")
    .select("id,amount_stars,status,paid_at,created_at,refund_requested_at,refunded_at")
    .eq("telegram_user_id", userId)
    .in("status", ["paid", "refund_requested", "refund_processing", "refunded"])
    .order("created_at", { ascending: false })
    .limit(5);
  return error ? [] : (data ?? []) as DonationPaymentSummary[];
}

async function renderDonationPaySupport(
  chatId: number,
  userId: number,
  prefs: PrivatePreferences,
  messageId?: number,
  notice?: string,
): Promise<void> {
  const payments = await loadOwnDonationPayments(userId);
  await sendPrivateMessage(
    chatId,
    donationPaySupportText({
      lang: prefs.language,
      timezone: prefs.timezone,
      payments,
      notice,
    }),
    donationPaySupportKeyboard(prefs.language, payments),
    messageId,
  );
}

async function createDonationInvoice(args: {
  chatId: number;
  userId: number;
  prefs: PrivatePreferences;
  amount: number;
  messageId?: number;
}): Promise<void> {
  const { chatId, userId, prefs, amount, messageId } = args;
  const fa = prefs.language === "fa";
  const config = await loadDonationConfig(true);
  if (!config.starsEnabled || !isValidDonationAmount(amount)) {
    await renderDonationSupport(chatId, prefs, messageId,
      fa ? "حمایت با Stars فعلاً فعال نیست." : "Stars support is not enabled right now.");
    return;
  }

  const { data: intent, error: intentError } = await db.rpc("create_donation_intent", {
    p_telegram_user_id: userId,
    p_private_chat_id: chatId,
    p_amount_stars: amount,
    p_language: prefs.language,
  });
  if (intentError || !intent?.allowed || !intent?.id) {
    await renderDonationSupport(chatId, prefs, messageId,
      intent?.reason === "rate_limited"
        ? (fa
            ? "درخواست پرداخت زیاد شد؛ کمی بعد دوباره بزن."
            : "Too many invoice requests; please try again shortly.")
        : (fa
            ? "درخواست پرداخت فعلاً ساخته نمی‌شود؛ کمی بعد دوباره بزن."
            : "Invoices are temporarily unavailable; please try again shortly."));
    return;
  }

  const invoice = buildDonationInvoice({
    chatId,
    paymentId: intent.id,
    amount,
    lang: prefs.language,
  });
  const sent = await tg("sendInvoice", invoice);
  if (!sent?.ok) {
    await db.from("donation_payments").update({
      status: "failed",
      last_error: String(sent?.description ?? "sendInvoice failed").slice(0, 1000),
    }).eq("id", intent.id);
    await renderDonationSupport(chatId, prefs, messageId,
      fa
        ? "درخواست پرداخت نرفت و مبلغی کم نشد. دوباره بزن."
        : "The invoice could not be sent; nothing was paid. Please try again.");
    return;
  }

  const { error: updateError } = await db.from("donation_payments").update({
    status: "invoice_sent",
    telegram_invoice_message_id: sent.result?.message_id ?? null,
    invoice_sent_at: new Date().toISOString(),
  }).eq("id", intent.id).eq("status", "created");
  if (updateError) {
    // The intent row already exists and pre-checkout accepts status
    // 'created', so a failed bookkeeping update must not block payment.
    await db.from("system_logs").insert({
      scope: "donations",
      level: "warn",
      message: `Donation invoice sent but status update failed for payment ${intent.id}`,
    });
  }
}

async function handleDonationCallback(q: any): Promise<boolean> {
  const parsed = parseDonationCallback(q.data);
  if (!parsed) return false;
  const callbackChat = q.message?.chat;
  const messageId = q.message?.message_id;
  const userId = q.from?.id;
  if (!callbackChat || !userId) return true;
  if (callbackChat.type !== "private") {
    const [username, prefs] = await Promise.all([
      getBotUsername(),
      loadPrivatePreferences({ from: q.from }),
    ]);
    const fa = prefs.language === "fa";
    await tg("answerCallbackQuery", {
      callback_query_id: q.id,
      text: username
        ? (fa
            ? `حمایت فقط در چت خصوصی انجام می‌شود: t.me/${username}?start=support`
            : `Support is handled privately: t.me/${username}?start=support`)
        : (fa
            ? "حمایت فقط در چت خصوصی GMIB انجام می‌شود."
            : "Support is handled in GMIB private chat."),
      show_alert: true,
    });
    return true;
  }

  const prefs = await loadPrivatePreferences({ from: q.from });
  await tg("answerCallbackQuery", { callback_query_id: q.id });
  const fa = prefs.language === "fa";

  switch (parsed.action) {
    case "menu":
    case "back":
      await setPendingDonationAmount(userId, prefs, false);
      await renderDonationSupport(callbackChat.id, prefs, messageId);
      return true;
    case "custom": {
      const config = await loadDonationConfig();
      if (!config.starsEnabled) {
        await renderDonationSupport(callbackChat.id, prefs, messageId);
        return true;
      }
      await setPendingDonationAmount(userId, prefs, true);
      await sendPrivateMessage(
        callbackChat.id,
        donationCustomAmountText(prefs.language),
        donationCustomAmountKeyboard(prefs.language),
        messageId,
      );
      return true;
    }
    case "cancel":
      await Promise.all([
        setPendingDonationAmount(userId, prefs, false),
        setPendingAiQuestion(userId, prefs, false),
      ]);
      await renderDonationSupport(callbackChat.id, prefs, messageId,
        fa ? "مبلغ دلخواه لغو شد." : "Custom amount cancelled.");
      return true;
    case "terms":
      await renderDonationTerms(callbackChat.id, prefs, messageId);
      return true;
    case "paysupport":
      await renderDonationPaySupport(callbackChat.id, userId, prefs, messageId);
      return true;
    case "amount": {
      const config = await loadDonationConfig();
      if (!config.suggestedAmounts.includes(parsed.amount)) {
        await renderDonationSupport(callbackChat.id, prefs, messageId,
          fa ? "این مبلغ دیگر در پیشنهادها نیست؛ یک مبلغ تازه انتخاب کن." : "That amount is no longer suggested; choose a fresh amount.");
        return true;
      }
      await setPendingDonationAmount(userId, prefs, false);
      await createDonationInvoice({
        chatId: callbackChat.id, userId, prefs, amount: parsed.amount, messageId,
      });
      return true;
    }
    case "refund": {
      const { data, error } = await db.rpc("request_donation_refund", {
        p_payment_id: parsed.paymentId,
        p_telegram_user_id: userId,
      });
      const notice = error
        ? (fa ? "درخواست بازپرداخت فعلاً ثبت نمی‌شود." : "The refund request could not be recorded right now.")
        : data?.outcome === "requested" || data?.outcome === "already_requested"
          ? (fa
              ? "درخواست بازپرداخت ثبت شد. نتیجه را در /paysupport ببین."
              : "Your refund review request was recorded. Check /paysupport for its status.")
          : data?.outcome === "already_refunded"
            ? (fa ? "این پرداخت قبلاً بازپرداخت شده است." : "This payment was already refunded.")
            : data?.outcome === "too_old"
              ? (fa ? "مهلت ۳۰ روزه بازپرداخت این پرداخت گذشته." : "The 30-day refund-request window for this payment has passed.")
              : (fa ? "این پرداخت قابل بازپرداخت نیست." : "This payment is not refundable.");
      await renderDonationPaySupport(callbackChat.id, userId, prefs, messageId, notice);
      return true;
    }
  }
}

async function handlePreCheckoutQuery(query: any): Promise<void> {
  const userId = query?.from?.id;
  const [prefs, config] = await Promise.all([
    loadPrivatePreferences({ from: query?.from }),
    loadDonationConfig(true),
  ]);
  let approved = false;
  let reason = "invalid_query";
  if (userId && query?.id) {
    const { data, error } = await db.rpc("approve_donation_pre_checkout", {
      p_invoice_payload: query.invoice_payload ?? "",
      p_telegram_user_id: userId,
      p_amount_stars: query.total_amount ?? null,
      p_currency: query.currency ?? "",
      p_pre_checkout_query_id: query.id,
      p_stars_enabled: config.starsEnabled,
    });
    if (!error && data?.approved) {
      approved = true;
    } else {
      reason = String(data?.reason ?? "database_unavailable");
      if (error) {
        await db.from("system_logs").insert({
          scope: "donations",
          level: "error",
          message: `Donation pre-checkout rejected because ledger check failed: ${error.message}`,
        });
      }
    }
  }
  // Telegram cancels the transaction if this answer takes over 10 seconds,
  // so this handler intentionally does no other work before answering.
  await tg("answerPreCheckoutQuery", approved
    ? { pre_checkout_query_id: query.id, ok: true }
    : {
        pre_checkout_query_id: query.id,
        ok: false,
        error_message: donationPreCheckoutError(prefs.language, reason),
      });
}

async function handleSuccessfulDonationPayment(msg: any): Promise<boolean> {
  const payment = msg?.successful_payment;
  if (!payment) return false;
  const chatId = msg.chat?.id;
  const userId = msg.from?.id;
  if (!chatId || !userId || msg.chat?.type !== "private") {
    await db.from("system_logs").insert({
      scope: "donations",
      level: "error",
      message: "Successful payment received outside private chat; not recorded as a GMIB donation",
    });
    return true;
  }
  const prefs = await loadPrivatePreferences(msg);
  const { data, error } = await db.rpc("record_donation_success", {
    p_invoice_payload: payment.invoice_payload ?? "",
    p_telegram_user_id: userId,
    p_private_chat_id: chatId,
    p_amount_stars: payment.total_amount ?? null,
    p_currency: payment.currency ?? "",
    p_telegram_payment_charge_id: payment.telegram_payment_charge_id ?? "",
    p_provider_payment_charge_id: payment.provider_payment_charge_id ?? null,
    p_language: prefs.language,
  });

  if (!error && data?.outcome === "recorded") {
    const lang = data.language === "en" ? "en" : "fa";
    await sendPrivateMessage(
      chatId,
      donationThanksText(Number(data.amount_stars ?? payment.total_amount), lang),
      [[
        { text: lang === "fa" ? "🧾 پشتیبانی پرداخت" : "🧾 Payment support", callback_data: "dn:paysupport" },
        { text: lang === "fa" ? "🏠 منوی اصلی" : "🏠 Main menu", callback_data: "pv:menu" },
      ]],
    );
    return true;
  }
  if (!error && data?.outcome === "duplicate") {
    // Telegram may redeliver updates. The ledger already has this charge;
    // do not send a second thank-you or create another record.
    return true;
  }

  await db.from("system_logs").insert({
    scope: "donations",
    level: "error",
    message: `Successful payment could not be reconciled: ${error?.message ?? data?.reason ?? "conflict"}`,
  });
  await renderDonationPaySupport(chatId, userId, prefs, undefined,
    prefs.language === "fa"
      ? "پرداختت رسیده، ولی ثبتش باید بررسی شود؛ همین‌جا پیگیری کن."
      : "Telegram delivered your payment but recording it needs review; follow up here in payment support.");
  return true;
}

async function handlePrivateUserCommand(msg: any): Promise<void> {
  const chatId = msg.chat.id;
  const userId = msg.from?.id;
  if (!userId) return;
  const state = await loadPrivateState(msg);
  let prefs = state.prefs;
  const text = String(msg.text ?? "");
  const command = parsePrivateCommand(text);

  if (state.pendingDonationRequestedAt) {
    const requestedAt = new Date(state.pendingDonationRequestedAt).getTime();
    const pendingFresh = Number.isFinite(requestedAt) &&
      Date.now() - requestedAt <= DONATION_CUSTOM_AMOUNT_TTL_MS;
    if (!pendingFresh) {
      await setPendingDonationAmount(userId, prefs, false);
    } else if (!text.trim().startsWith("/")) {
      const amount = parseCustomDonationAmount(text);
      if (amount === null) {
        await sendPrivateMessage(
          chatId,
          `${prefs.language === "fa"
            ? "این مبلغ درست نیست. فقط عددی بین ۱ تا ۱۰٬۰۰۰ استارز بفرست."
            : "That amount is not valid. Send one whole number from 1 to 10,000 Stars."}\n\n${donationCustomAmountText(prefs.language)}`,
          donationCustomAmountKeyboard(prefs.language),
        );
        return;
      }
      await setPendingDonationAmount(userId, prefs, false);
      await createDonationInvoice({ chatId, userId, prefs, amount });
      return;
    } else if (command.kind !== "support") {
      await setPendingDonationAmount(userId, prefs, false);
    }
  }

  if (state.pendingAiQuestionRequestedAt) {
    if (!pendingAiQuestionActive(state.pendingAiQuestionRequestedAt)) {
      await setPendingAiQuestion(userId, prefs, false);
    } else if (!text.trim().startsWith("/")) {
      const question = text.trim();
      if (question.length < 3) {
        await sendPrivateMessage(
          chatId,
          prefs.language === "fa"
            ? "سؤالت را کمی کامل‌تر بنویس؛ مثلاً: چرا امروز طلا حرکت کرده؟"
            : "Write a slightly fuller question, for example: Why is gold moving today?",
          privateAskPromptKeyboard(prefs.language),
        );
        return;
      }
      await setPendingAiQuestion(userId, prefs, false);
      await renderPrivateAi({
        chatId, userId, prefs,
        task: "grounded_qa", question,
      });
      return;
    } else if (command.kind !== "ask") {
      await setPendingAiQuestion(userId, prefs, false);
    }
  }

  if (command.kind === "menu" && command.payload) {
    const payload = command.payload;
    if (payload === "fa" || payload === "en") {
      prefs = { ...prefs, language: payload };
      await savePrivatePreferences(userId, prefs);
    } else if (payload.startsWith("price_")) {
      const asset = parsePrivateAsset(payload.slice("price_".length));
      if (asset) {
        await renderPrivateData({ chatId, userId, prefs, view: "price", market: asset.market, asset: asset.symbol });
        return;
      }
    } else if (payload.startsWith("news_")) {
      const market = parsePrivateMarket(payload.slice("news_".length));
      if (market === "economy") {
        await renderPrivateMarketChoice(chatId, prefs, "news");
        return;
      }
      if (market) {
        await renderPrivateData({ chatId, userId, prefs, view: "market", market });
        return;
      }
    } else if (payload === "calendar" || payload === "events") {
      await renderPrivateCalendar({ chatId, userId, prefs, scope: "today" });
      return;
    } else if (payload === "report") {
      await renderPrivateReportChoice(chatId, prefs);
      return;
    } else if (payload.startsWith("report_")) {
      const market = parsePrivateMarket(payload.slice("report_".length));
      if (market && market !== "economy") {
        await renderPrivateData({ chatId, userId, prefs, view: "market", market });
        return;
      }
    } else if (payload === "settings") {
      await renderPrivateSettings(chatId, prefs);
      return;
    } else if (payload === "add") {
      await renderPrivateAdd(chatId, prefs);
      return;
    } else if (payload === "help") {
      await sendPrivateMessage(chatId, privateHelpText(prefs.language), privateHelpKeyboard(prefs.language));
      return;
    } else if (payload.startsWith("markets_")) {
      const market = parsePrivateMarket(payload.slice("markets_".length));
      if (market) {
        await renderPrivateData({ chatId, userId, prefs, view: "market", market });
        return;
      }
    } else if (payload.startsWith("why_")) {
      const newsId = payload.slice("why_".length);
      if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(newsId)) {
        await renderPrivateAi({
          chatId, userId, prefs,
          task: "why_important", newsId,
        });
        return;
      }
    } else if (payload === "support" || payload.startsWith("donate_")) {
      // Forwarded single-chat invoices deep-link here. Never recreate an
      // invoice automatically; the user chooses an amount again privately.
      await renderDonationSupport(chatId, prefs);
      return;
    } else if (payload === "paysupport") {
      await renderDonationPaySupport(chatId, userId, prefs);
      return;
    } else if (payload === "terms") {
      await renderDonationTerms(chatId, prefs);
      return;
    }
  }

  switch (command.kind) {
    case "menu":
      await renderPrivateMenu(chatId, prefs);
      return;
    case "help":
      await sendPrivateMessage(
        chatId,
        privateHelpText(prefs.language),
        privateHelpKeyboard(prefs.language),
      );
      return;
    case "price":
      if (command.invalid) {
        await renderPrivateMarketChoice(chatId, prefs, "prices", undefined,
          prefs.language === "en"
            ? `I do not support “${command.invalid}” yet. Try BTC, ETH, EUR/USD, gold, or oil.`
            : `برای «${command.invalid}» هنوز قیمت ندارم. ${isolateLtr("BTC")}، ${isolateLtr("ETH")}، ${isolateLtr("EUR/USD")}، طلا یا نفت را امتحان کن.`);
      } else if (command.asset) {
        await renderPrivateData({
          chatId, userId, prefs, view: "price",
          market: command.asset.market, asset: command.asset.symbol,
        });
      } else if (command.market) {
        await renderPrivateData({ chatId, userId, prefs, view: "price", market: command.market });
      } else if (prefs.favoriteMarket === "economy") {
        await renderPrivateMarketChoice(chatId, prefs, "prices");
      } else {
        await sendPrivateMessage(
          chatId,
          prefs.language === "en" ? "💹 Choose an asset or view all prices." : "💹 یک دارایی انتخاب کن یا همه قیمت‌ها را ببین.",
          privateAssetKeyboard(prefs.language, prefs.favoriteMarket),
        );
      }
      return;
    case "report":
      if (command.invalid) {
        await renderPrivateReportChoice(chatId, prefs, undefined,
          prefs.language === "en" ? "Choose crypto, forex, gold, or oil." : "کریپتو، فارکس، طلا یا نفت را انتخاب کن.");
      } else if (command.market) {
        await renderPrivateData({ chatId, userId, prefs, view: "market", market: command.market });
      } else {
        await renderPrivateReportChoice(chatId, prefs);
      }
      return;
    case "news":
      if (command.invalid || command.market === "economy") {
        await renderPrivateReportChoice(chatId, prefs, undefined,
          prefs.language === "en" ? "Choose crypto, forex, gold, or oil." : "کریپتو، فارکس، طلا یا نفت را انتخاب کن.");
      } else if (command.market) {
        await renderPrivateData({ chatId, userId, prefs, view: "market", market: command.market });
      } else {
        await renderPrivateReportChoice(chatId, prefs);
      }
      return;
    case "calendar":
      await renderPrivateCalendar({ chatId, userId, prefs, scope: command.scope ?? "today" });
      return;
    case "markets":
      if (command.market && command.market !== "economy") {
        await renderPrivateData({ chatId, userId, prefs, view: "market", market: command.market });
      } else {
        await renderPrivateReportChoice(chatId, prefs);
      }
      return;
    case "language":
      if (command.language) {
        prefs = { ...prefs, language: command.language };
        await savePrivatePreferences(userId, prefs);
        if ((await loadPrivateDelivery(userId)).chat) await syncPrivateDeliveryPrefs(userId, prefs);
        await renderPrivateLanguage(chatId, prefs, undefined,
          prefs.language === "en" ? "Language updated." : "زبان تنظیم شد.");
      } else {
        await renderPrivateLanguage(chatId, prefs);
      }
      return;
    case "timezone":
      if (command.timezone && isValidTimeZone(command.timezone)) {
        prefs = { ...prefs, timezone: command.timezone };
        await savePrivatePreferences(userId, prefs);
        if ((await loadPrivateDelivery(userId)).chat) await syncPrivateDeliveryPrefs(userId, prefs);
        await renderPrivateLanguage(chatId, prefs, undefined,
          prefs.language === "en"
            ? `Time zone set to ${timezoneLabel(command.timezone, "en")}.`
            : `ساعت‌ها به وقت ${timezoneLabel(command.timezone, "fa")} شدند.`);
      } else {
        await renderPrivateLanguage(chatId, prefs, undefined,
          prefs.language === "en"
            ? "Send a timezone name, for example /timezone Asia/Tehran, or choose below."
            : "منطقه زمانی را بفرست، مثل /timezone Asia/Tehran، یا پایین انتخاب کن.");
      }
      return;
    case "ask":
      if (command.question) {
        await setPendingAiQuestion(userId, prefs, false);
        await renderPrivateAi({
          chatId, userId, prefs,
          task: "grounded_qa", question: command.question,
        });
      } else {
        await setPendingAiQuestion(userId, prefs, true);
        await sendPrivateMessage(
          chatId,
          privateAskPromptText(prefs.language),
          privateAskPromptKeyboard(prefs.language),
        );
      }
      return;
    case "support":
      await renderDonationSupport(chatId, prefs);
      return;
    case "paysupport":
      await renderDonationPaySupport(chatId, userId, prefs);
      return;
    case "terms":
      await renderDonationTerms(chatId, prefs);
      return;
    case "cancel":
      await Promise.all([
        setPendingDonationAmount(userId, prefs, false),
        setPendingAiQuestion(userId, prefs, false),
      ]);
      await renderPrivateMenu(chatId, prefs, undefined,
        prefs.language === "fa" ? "لغو شد." : "Cancelled.");
      return;
    case "add":
    case "share":
      await renderPrivateAdd(chatId, prefs);
      return;
    case "settings":
      await renderPrivateSettings(chatId, prefs);
      return;
    default:
      if (command.kind === "unknown" && command.text.length >= 10 &&
          !command.text.startsWith("/")) {
        await renderPrivateAi({
          chatId, userId, prefs,
          task: "grounded_qa", question: command.text,
        });
      } else {
        await renderPrivateMenu(chatId, prefs, undefined,
          prefs.language === "en"
            ? "Use the buttons, send BTC/gold/EUR/USD, or tap Ask GMIB and write your question."
            : "از دکمه‌ها استفاده کن، BTC یا طلا بفرست، یا روی «از GMIB بپرس» بزن.");
      }
  }
}

async function handlePrivateCallback(q: any): Promise<boolean> {
  if (await handleDonationCallback(q)) return true;
  const parsed = parsePrivateCallback(q.data);
  if (!parsed) return false;
  const callbackChat = q.message?.chat;
  const messageId = q.message?.message_id;
  const userId = q.from?.id;
  if (!callbackChat || !userId) return true;
  if (callbackChat.type !== "private") {
    const [username, prefs] = await Promise.all([
      getBotUsername(),
      loadPrivatePreferences({ from: q.from }),
    ]);
    const fa = prefs.language === "fa";
    await tg("answerCallbackQuery", {
      callback_query_id: q.id,
      text: username
        ? (fa
            ? `برای قیمت و خبر وارد چت خصوصی شو: t.me/${username}`
            : `Open GMIB privately for prices and headlines: t.me/${username}`)
        : (fa
            ? "برای قیمت و خبر وارد چت خصوصی GMIB شو."
            : "Open GMIB privately for prices and headlines."),
      show_alert: true,
    });
    return true;
  }
  const state = await loadPrivateState({ from: q.from });
  let prefs = state.prefs;
  const answer = async (text?: string) => {
    await tg("answerCallbackQuery", { callback_query_id: q.id, ...(text ? { text } : {}) });
  };
  if (parsed.action === "favorite") {
    await answer(prefs.language === "en"
      ? `${PRIVATE_MARKET_LABELS[parsed.market].en} is now your favorite market.`
      : `${PRIVATE_MARKET_LABELS[parsed.market].fa} بازار محبوبت شد.`);
  } else {
    await answer();
  }
  if (parsed.action !== "ask" && state.pendingAiQuestionRequestedAt) {
    await setPendingAiQuestion(userId, prefs, false);
  }
  if (parsed.action !== "mytimeadd" &&
      state.pendingScheduleTime?.market === "private") {
    await setPendingScheduleTime(userId, prefs, null);
  }

  switch (parsed.action) {
    case "menu":
      await renderPrivateMenu(callbackChat.id, prefs, messageId);
      return true;
    case "add":
    case "share":
      await renderPrivateAdd(callbackChat.id, prefs, messageId);
      return true;
    case "settings":
      await renderPrivateSettings(callbackChat.id, prefs, messageId);
      return true;
    case "help":
      await sendPrivateMessage(
        callbackChat.id,
        privateHelpText(prefs.language, parsed.topic),
        privateHelpKeyboard(prefs.language, parsed.topic),
        messageId,
      );
      return true;
    case "ask":
      await setPendingAiQuestion(userId, prefs, true);
      await sendPrivateMessage(
        callbackChat.id,
        privateAskPromptText(prefs.language),
        privateAskPromptKeyboard(prefs.language),
        messageId,
      );
      return true;
    case "report":
      if (parsed.market) {
        await renderPrivateData({
          chatId: callbackChat.id, userId, prefs, view: "market",
          market: parsed.market, messageId,
        });
      } else {
        await renderPrivateReportChoice(callbackChat.id, prefs, messageId);
      }
      return true;
    case "events":
      await renderPrivateCalendar({
        chatId: callbackChat.id, userId, prefs, messageId, scope: parsed.scope,
      });
      return true;
    case "mytime":
      await renderPrivateTime(callbackChat.id, prefs, messageId);
      return true;
    case "mytimeadd":
      await setPendingScheduleTime(userId, prefs, {
        targetChatId: String(userId), market: "private",
      });
      await renderPrivateTimeAdd(callbackChat.id, prefs, messageId);
      return true;
    case "mytimepreset": {
      const notice = await addPrivateScheduleTime(userId, prefs, parsed.time);
      await renderPrivateTime(callbackChat.id, prefs, messageId, notice);
      return true;
    }
    case "mytimetoggle": {
      const notice = await togglePrivateScheduleTime(userId, prefs, parsed.time);
      await renderPrivateTime(callbackChat.id, prefs, messageId, notice);
      return true;
    }
    case "mytimedelete":
      await sendPrivateMessage(
        callbackChat.id,
        privateTimeDeleteText(prefs.language, parsed.time),
        privateTimeDeleteKeyboard(prefs.language, parsed.time),
        messageId,
      );
      return true;
    case "mytimedeleteconfirm": {
      const notice = await deletePrivateScheduleTime(userId, prefs, parsed.time);
      await renderPrivateTime(callbackChat.id, prefs, messageId, notice);
      return true;
    }
    case "myalerts":
      await renderPrivateAlerts(callbackChat.id, prefs, messageId);
      return true;
    case "myalerttoggle": {
      const notice = await togglePrivateAlert(userId, prefs, parsed.kind);
      await renderPrivateAlerts(callbackChat.id, prefs, messageId, notice);
      return true;
    }
    case "refresh":
      if (parsed.view === "calendar") {
        await renderPrivateCalendar({
          chatId: callbackChat.id, userId, prefs, messageId,
          forceRefresh: true,
        });
      } else if (parsed.market) {
        await renderPrivateData({
          chatId: callbackChat.id, userId, prefs,
          view: parsed.view, market: parsed.market,
          asset: parsed.asset, messageId, forceRefresh: true,
        });
      }
      return true;
    case "why":
      await renderPrivateAi({
        chatId: callbackChat.id, userId, prefs,
        task: "why_important", newsId: parsed.newsId, messageId,
        parent: { action: "report" },
      });
      return true;
    case "calendar":
      await renderPrivateCalendar({
        chatId: callbackChat.id, userId, prefs, messageId, scope: "today",
      });
      return true;
    case "language":
      await renderPrivateLanguage(callbackChat.id, prefs, messageId);
      return true;
    case "markets":
      await renderPrivateMarketChoice(callbackChat.id, prefs, "market", messageId);
      return true;
    case "prices":
      if (parsed.market) {
        await renderPrivateData({ chatId: callbackChat.id, userId, prefs, view: "price", market: parsed.market, messageId });
      } else {
        await renderPrivateMarketChoice(callbackChat.id, prefs, "prices", messageId);
      }
      return true;
    case "news":
      if (parsed.market) {
        await renderPrivateData({ chatId: callbackChat.id, userId, prefs, view: "news", market: parsed.market, messageId });
      } else {
        await renderPrivateMarketChoice(callbackChat.id, prefs, "news", messageId);
      }
      return true;
    case "price": {
      const asset = parsePrivateAsset(parsed.asset);
      if (asset) {
        await renderPrivateData({
          chatId: callbackChat.id, userId, prefs, view: "price",
          market: asset.market, asset: asset.symbol, messageId,
        });
      }
      return true;
    }
    case "market":
      await renderPrivateData({
        chatId: callbackChat.id, userId, prefs, view: "market",
        market: parsed.market, messageId,
      });
      return true;
    case "favorite":
      prefs = { ...prefs, favoriteMarket: parsed.market };
      await savePrivatePreferences(userId, prefs);
      if ((await loadPrivateDelivery(userId)).chat) {
        await syncPrivateDeliveryPrefs(userId, prefs, { moveSchedules: true });
      }
      if (parsed.view) {
        await renderPrivateData({
          chatId: callbackChat.id, userId, prefs,
          view: parsed.view, market: parsed.market, messageId,
        });
      } else {
        await renderPrivateMarketChoice(callbackChat.id, prefs, "market", messageId);
      }
      return true;
    case "setlang":
      prefs = { ...prefs, language: parsed.language };
      await savePrivatePreferences(userId, prefs);
      if ((await loadPrivateDelivery(userId)).chat) await syncPrivateDeliveryPrefs(userId, prefs);
      await renderPrivateLanguage(callbackChat.id, prefs, messageId,
        prefs.language === "en" ? "Language updated." : "زبان تنظیم شد.");
      return true;
    case "settz":
      prefs = { ...prefs, timezone: parsed.timezone };
      await savePrivatePreferences(userId, prefs);
      if ((await loadPrivateDelivery(userId)).chat) await syncPrivateDeliveryPrefs(userId, prefs);
      await renderPrivateLanguage(callbackChat.id, prefs, messageId,
        prefs.language === "en"
          ? `Time zone set to ${timezoneLabel(parsed.timezone, "en")}.`
          : `ساعت‌ها به وقت ${timezoneLabel(parsed.timezone, "fa")} شدند.`);
      return true;
  }
}

async function handlePrivateSetup(msg: any, target: string): Promise<void> {
  const from = msg.from;
  if (!from) return;
  const prefs = await loadPrivatePreferences(msg);
  const lang = prefs.language;
  const fail = (fa: string, en: string) =>
    sendPrivateMessage(msg.chat.id, lang === "en" ? en : fa, privateErrorKeyboard(lang));
  const channel = await resolveTelegramChat(target);
  if (!channel || !["channel", "group", "supergroup"].includes(channel.type)) {
    await fail(
      "گروه یا کانال را پیدا نکردم. آیدی یا شناسه عددی را چک کن.",
      "Group or channel not found. Check its public username or numeric ID.",
    );
    return;
  }
  const member = await tg("getChatMember", { chat_id: channel.id, user_id: from.id });
  if (!isTelegramAdminStatus(member?.result?.status)) {
    await fail(
      "فقط مدیر همان گروه/کانال می‌تواند تنظیمات را عوض کند.",
      "Only that group/channel's creator or an admin can change its settings.",
    );
    return;
  }
  const me = await tg("getMe", {});
  const botMember = me?.result?.id
    ? await tg("getChatMember", { chat_id: channel.id, user_id: me.result.id })
    : null;
  if (!["administrator", "member"].includes(botMember?.result?.status)) {
    await fail(
      "اول GMIB را به گروه/کانال اضافه کن؛ برای کانال باید مدیر باشد.",
      "Add GMIB to the group/channel first; for a channel it must be an admin.",
    );
    return;
  }
  const row = await registerChat(channel, botMember.result.status);
  await renderOnboarding(msg.chat.id, row, undefined, undefined, lang);
}


/**
 * Ordinary members may ask in the group; the answer replies to their
 * question in the same group. Atomic anti-spam lives in Postgres
 * (30s/user, 5/min/group, 60/day/group). Channels are excluded because
 * a channel post has no identifiable ordinary user for quota.
 */
async function renderGroupAi(args: {
  msg: any;
  row: any;
  lang: "fa" | "en";
  question?: string;
}): Promise<void> {
  const chatId = args.msg.chat.id;
  const userId = args.msg.from?.id;
  const reply = (text: string) => tg("sendMessage", {
    chat_id: chatId,
    text,
    parse_mode: "HTML",
    disable_web_page_preview: true,
    reply_parameters: { message_id: args.msg.message_id },
  });
  if (!userId || !args.row?.id) return;
  if (!args.question || args.question.trim().length < 3) {
    await reply(args.lang === "en"
      ? "🤖 Ask like this:\n<code>/ask Why is gold moving today?</code>"
      : "🤖 این‌طوری بپرس:\n<code>/ask چرا امروز طلا حرکت کرده؟</code>");
    return;
  }
  const { data: claim, error: claimError } = await db.rpc(
    "claim_telegram_group_ai_request",
    { p_telegram_chat_id: chatId, p_telegram_user_id: userId },
  );
  if (claimError || !claim?.allowed) {
    // One short reply for the asker's own cooldown; stay silent on
    // group-wide caps so the bot itself cannot become the spam.
    if (!claimError && claim?.reason === "user_cooldown") {
      await reply(args.lang === "en" ? "🤖 Please wait a moment and ask again." : "🤖 کمی صبر کن و دوباره بپرس.");
    }
    return;
  }
  const enabled = normalizeEnabledMarkets(args.row.enabled_markets);
  const response = INTERNAL_SECRET
    ? await fetch(`${SUPABASE_URL}/functions/v1/worker-tick`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-gmib-internal-secret": INTERNAL_SECRET,
        },
        body: JSON.stringify({
          ai_request: {
            task: "grounded_qa",
            language: args.lang,
            telegram_user_id: userId,
            chat_db_id: args.row.id,
            market: enabled[0] ?? null,
            question: args.question.trim().slice(0, 500),
          },
        }),
        signal: AbortSignal.timeout(45_000),
      }).catch(() => null)
    : null;
  const result = response?.ok ? await response.json().catch(() => null) : null;
  await reply(result?.text ?? (args.lang === "en"
    ? "🤖 AI is temporarily unavailable; your quota was not used."
    : "🤖 هوش مصنوعی فعلاً جواب نمی‌دهد؛ سهمیه‌ات کم نشد."));
}

async function sendGroupPrivateRedirect(
  chatId: number,
  lang: "fa" | "en",
  payload = "menu",
  kind: PrivateGroupRedirectKind = "data",
): Promise<void> {
  const username = await getBotUsername();
  const keyboard = username ? [[{
    text: lang === "en" ? "💬 Open GMIB privately" : "💬 چت خصوصی GMIB",
    url: `https://t.me/${username}?start=${payload}`,
  }]] : undefined;
  await tg("sendMessage", {
    chat_id: chatId,
    text: privateGroupRedirectText(lang, kind),
    ...(keyboard ? { reply_markup: { inline_keyboard: keyboard } } : {}),
  });
}


async function handlePendingScheduleTime(msg: any): Promise<boolean> {
  const text = String(msg.text ?? "").trim();
  const timeOfDay = parseScheduleTimeInput(text);
  if (!timeOfDay || !msg.from?.id || !msg.chat?.id) return false;
  const state = await loadPrivateState(msg);
  const pending = state.pendingScheduleTime;
  if (!pendingScheduleTimeActive(pending) || !pending) return false;

  const isPrivate = msg.chat.type === "private";
  if (isPrivate && pending.market === "private") {
    const notice = await addPrivateScheduleTime(msg.from.id, state.prefs, timeOfDay);
    await clearPendingScheduleTime(msg.from);
    await renderPrivateTime(msg.chat.id, state.prefs, undefined, notice);
    return true;
  }
  // In a group, only the same group the admin was setting up may consume
  // the bare time. In private chat it belongs to the chosen group/channel.
  if (!isPrivate && String(msg.chat.id) !== pending.targetChatId) return false;

  const targetRow = await loadChatSettings(pending.targetChatId);
  const lang = isPrivate
    ? state.prefs.language
    : targetRow?.language === "en" ? "en" : "fa";
  const fail = async (fa: string, en: string) => {
    await tg("sendMessage", {
      chat_id: msg.chat.id,
      text: lang === "en" ? en : fa,
    });
  };
  if (!targetRow) {
    await clearPendingScheduleTime(msg.from);
    await fail("این گروه یا کانال را پیدا نکردم.", "I could not find that group or channel.");
    return true;
  }
  if (!(await isAdmin(pending.targetChatId, msg.from.id))) {
    await clearPendingScheduleTime(msg.from);
    await fail("این کار فقط دست مدیر است.", "Only an admin can do this.");
    return true;
  }
  if (isPrivate) {
    const me = await tg("getMe", {});
    const botMember = me?.result?.id
      ? await tg("getChatMember", { chat_id: pending.targetChatId, user_id: me.result.id })
      : null;
    if (!["administrator", "member"].includes(botMember?.result?.status)) {
      await clearPendingScheduleTime(msg.from);
      await fail("اول GMIB را به گروه یا کانال اضافه کن.", "Add GMIB to the group or channel first.");
      return true;
    }
  }
  try {
    const result = await addScheduleTime(targetRow, pending.market, timeOfDay);
    await clearPendingScheduleTime(msg.from);
    await renderSettings(
      msg.chat.id, undefined, "schedule",
      scheduleNotice(lang, result, pending.market, timeOfDay),
      isPrivate ? pending.targetChatId : undefined,
    );
  } catch {
    await fail("نشد ذخیره کنم؛ دوباره بفرست.", "I could not save it; send it again.");
  }
  return true;
}

async function handlePrivateCustomSchedule(msg: any): Promise<boolean> {
  const parsed = parseCustomScheduleCommand(msg.text ?? "");
  if (!parsed?.target || !msg.from) return false;
  const prefs = await loadPrivatePreferences(msg);
  const lang = prefs.language;
  const fail = (fa: string, en: string) =>
    sendPrivateMessage(msg.chat.id, lang === "en" ? en : fa, privateErrorKeyboard(lang));
  const target = await resolveTelegramChat(parsed.target);
  if (!target || !["channel", "group", "supergroup"].includes(target.type)) {
    await fail("گروه یا کانال پیدا نشد.", "Group or channel not found.");
    return true;
  }
  if (!(await isAdmin(String(target.id), msg.from.id))) {
    await fail(
      "فقط سازنده یا مدیر همان گروه/کانال می‌تواند ساعت گزارش را تغییر دهد.",
      "Only that group/channel's creator or an admin can change report times.",
    );
    return true;
  }
  const me = await tg("getMe", {});
  const botMember = me?.result?.id
    ? await tg("getChatMember", { chat_id: target.id, user_id: me.result.id })
    : null;
  if (!["administrator", "member"].includes(botMember?.result?.status)) {
    await fail("اول GMIB را به گروه/کانال اضافه کن.", "Add GMIB to the group/channel first.");
    return true;
  }
  const registered = await registerChat(target, botMember.result.status);
  const row = await loadChatSettings(registered.chat_id);
  try {
    const result = await addScheduleTime(row, parsed.market, parsed.timeOfDay);
    await renderSettings(
      msg.chat.id, undefined, "schedule",
      scheduleNotice(lang, result, parsed.market, parsed.timeOfDay),
      registered.chat_id,
    );
  } catch {
    await fail("نشد ذخیره کنم؛ دوباره بزن.", "I could not save it; try again.");
  }
  return true;
}

async function handleCommand(msg: any): Promise<void> {
  const chat = msg.chat;
  if (!chat) return;
  const text: string = msg.text ?? "";
  if (chat.type === "private") {
    const channelClaim = parseChannelClaimCommand(text);
    const startPayload = /^\/start(?:@\w+)?\s+(\S+)$/i.exec(text.trim())?.[1];
    const setupMatch = /^\/setup(?:@\w+)?\s+(@[A-Za-z0-9_]{5,32}|-\d+)$/i.exec(text.trim());
    if (await handlePendingSourceLink(msg)) return;
    if (await handlePendingScheduleTime(msg)) return;
    if (await handlePrivateCustomSchedule(msg)) return;
    if (channelClaim) await handleChannelClaim(msg, channelClaim.code, channelClaim.target);
    else if (startPayload?.startsWith("setup_")) await handlePrivateSetup(msg, startPayload.slice("setup_".length));
    else if (setupMatch) await handlePrivateSetup(msg, setupMatch[1]);
    else if (parseClaimCommand(text) !== null) {
      const prefs = await loadPrivatePreferences(msg);
      await sendPrivateMessage(
        chat.id,
        messages[prefs.language].claimPrivate,
        privateErrorKeyboard(prefs.language),
      );
    } else {
      await handlePrivateUserCommand(msg);
    }
    return;
  }
  const row = await registerChat(chat);
  const lang = row?.language === "en" ? "en" : "fa";
  const t = messages[lang];
  const from = msg.from;
  const command = text.split(/\s+/)[0].replace(/@\w+$/, "").toLowerCase();
  const claim = parseClaimCommand(text);
  if (claim !== null) {
    if (chat.type !== "channel") await handleClaim(msg, row, lang, claim);
    return;
  }
  if (chat.type !== "channel" && await handlePendingSourceLink(msg)) return;
  if (chat.type !== "channel" && await handlePendingScheduleTime(msg)) return;
  const privateCommand = parsePrivateCommand(text);
  if (chat.type !== "channel" && ["/support", "/donate", "/paysupport", "/terms"].includes(command)) {
    const payload = command === "/paysupport" ? "paysupport"
      : command === "/terms" ? "terms" : "support";
    await sendGroupPrivateRedirect(
      chat.id, lang, payload,
      payload === "paysupport" ? "paysupport" : payload === "terms" ? "terms" : "support",
    );
    return;
  }
  if (chat.type !== "channel" && ["/ask", "/ai"].includes(command)) {
    await renderGroupAi({
      msg, row, lang,
      question: privateCommand.kind === "ask" ? privateCommand.question : undefined,
    });
    return;
  }
  if (chat.type !== "channel" && ["/price", "/prices", "/news", "/calendar", "/events"].includes(command)) {
    const payload = privateCommand.kind === "price" && privateCommand.asset
      ? `price_${privateCommand.asset.symbol}`
      : privateCommand.kind === "news" && privateCommand.market
        ? `news_${privateCommand.market}`
        : privateCommand.kind === "calendar" ? "calendar" : "menu";
    await sendGroupPrivateRedirect(chat.id, lang, payload, "data");
    return;
  }
  if (chat.type !== "channel" && ["/start", "/help"].includes(command)) {
    const admin = !!from && await isAdmin(String(chat.id), from.id);
    if (!admin) {
      await sendGroupPrivateRedirect(
        chat.id, lang, "menu", command === "/help" ? "help" : "menu",
      );
      return;
    }
  }
  const configCommands = ["/settings", "/report", "/language", "/markets", "/timezone", "/scheduletime"];
  if (chat.type === "channel" && configCommands.includes(command)) return;
  if (configCommands.includes(command) && (!from || !(await isAdmin(String(chat.id), from.id)))) {
    const username = await getBotUsername();
    await tg("sendMessage", {
      chat_id: chat.id,
      text: t.notAdmin,
      ...(username ? {
        reply_markup: { inline_keyboard: [[{
          text: lang === "en" ? "💬 Open GMIB privately" : "💬 چت خصوصی GMIB",
          url: `https://t.me/${username}?start=menu`,
        }]] },
      } : {}),
    });
    return;
  }
  if (command === "/start" || command === "/settings") {
    if (["pending", "inferred", "disabled"].includes(row?.onboarding_status)) {
      await renderOnboarding(chat.id, row);
    } else {
      await renderSettings(chat.id, undefined, "main");
    }
  }
  else if (command === "/help") {
    await tg("sendMessage", {
      chat_id: chat.id,
      text: t.help,
      parse_mode: "HTML",
      disable_web_page_preview: true,
      reply_markup: { inline_keyboard: [
        [
          { text: lang === "en" ? "⚙️ Settings" : "⚙️ تنظیمات", callback_data: "gmib:menu" },
          { text: lang === "en" ? "🧪 Test report" : "🧪 تست گزارش", callback_data: buildOnboardingCallback("test", row.chat_id) },
        ],
        [dashboardButton(lang)],
      ] },
    });
  }
  else if (command === "/report") {
    if (!row || normalizeEnabledMarkets(row.enabled_markets).length === 0) {
      await tg("sendMessage", {
        chat_id: chat.id,
        text: t.reportNone,
        reply_markup: { inline_keyboard: [[
          { text: lang === "en" ? "📊 Choose markets" : "📊 انتخاب بازار", callback_data: "gmib:markets" },
          dashboardButton(lang),
        ]] },
      });
      return;
    }
    // No preparing message: the report itself is the next message.
    const response = await fetch(`${SUPABASE_URL}/functions/v1/worker-tick`, {
      method: "POST", headers: { "Content-Type": "application/json", "x-gmib-internal-secret": INTERNAL_SECRET },
      body: JSON.stringify({ chat_db_id: row.id, manual: true }),
    }).catch(() => null);
    if (response?.status === 429) {
      await tg("sendMessage", {
        chat_id: chat.id,
        text: t.reportRateLimited,
        reply_markup: { inline_keyboard: [[
          { text: lang === "en" ? "⚙️ Settings" : "⚙️ تنظیمات", callback_data: "gmib:menu" },
          dashboardButton(lang),
        ]] },
      });
    } else if (!response || !response.ok) {
      await tg("sendMessage", {
        chat_id: chat.id,
        text: t.reportFailed,
        reply_markup: { inline_keyboard: [[
          { text: lang === "en" ? "🧪 Send a test report" : "🧪 تست گزارش", callback_data: buildOnboardingCallback("test", row.chat_id) },
          dashboardButton(lang),
        ]] },
      });
    }
  } else if (command === "/scheduletime") {
    const parsed = parseCustomScheduleCommand(text);
    if (!parsed || parsed.target) {
      await renderSettings(
        chat.id, undefined, "scheduleadd",
        lang === "fa"
          ? "بازار را انتخاب کن؛ بعد فقط ساعت را بفرست، مثلاً 09:45"
          : "Choose a market, then just send the time, like 09:45",
      );
    } else {
      const settingsRow = await loadChatSettings(chat.id);
      try {
        const result = await addScheduleTime(settingsRow, parsed.market, parsed.timeOfDay);
        await renderSettings(
          chat.id, undefined, "schedule",
          scheduleNotice(lang, result, parsed.market, parsed.timeOfDay),
        );
      } catch {
        await renderSettings(
          chat.id, undefined, "schedule",
          lang === "fa" ? "نشد ذخیره کنم؛ دوباره بزن." : "I could not save it; try again.",
        );
      }
    }
  } else if (command === "/timezone") {
    const arg = text.trim().split(/\s+/)[1];
    if (!arg) {
      await renderSettings(chat.id, undefined, "language");
    } else if (!isValidTimeZone(arg) || !row) {
      await renderSettings(chat.id, undefined, "language", t.timezoneInvalid);
    } else {
      const { error } = await db.from("chats").update({ timezone: arg }).eq("id", row.id);
      await renderSettings(
        chat.id, undefined, "language",
        error ? t.timezoneInvalid : t.timezoneUpdated(timezoneLabel(arg, lang)),
      );
    }
  } else if (command === "/language") {
    const arg = text.trim().split(/\s+/)[1]?.toLowerCase();
    const newLang = arg === "en" ? "en" : arg === "fa" ? "fa" : null;
    if (newLang && row) {
      const { error } = await db.from("chats").update({ language: newLang }).eq("id", row.id);
      await renderSettings(
        chat.id, undefined, "language",
        error ? undefined : messages[newLang].language,
      );
    } else {
      await renderSettings(chat.id, undefined, "language", t.languageCurrent);
    }
  } else if (command === "/markets") {
    const argText = text.replace(/^\/markets(?:@\w+)?/i, "").trim().toLowerCase();
    if (!argText) {
      const enabled = Array.isArray(row?.enabled_markets) ? row.enabled_markets as string[] : [];
      const list = markets.map((m) => `${enabled.includes(m) ? "✅" : "▫️"} ${marketNames[m][lang]} — ${m}`).join("\n");
      await tg("sendMessage", { chat_id: chat.id, text: `${t.marketsCurrent}\n${enabled.length ? enabled.map((m) => marketNames[m]?.[lang] ?? m).join("، ") : t.marketsNone}\n\n${t.marketsHelp}${list}\n\n${t.marketsUsage}` });
      return;
    }
    const args = argText.split(/[\s,]+/).filter(Boolean);
    if (args.length === 1 && args[0] === "off") {
      const { error } = await db.from("chats").update({
        enabled_markets: [], asset_preferences: { commodities: [] },
      }).eq("id", row.id);
      if (!error) await disableSchedulesForMarkets(row.id, [...markets]);
      await tg("sendMessage", {
        chat_id: chat.id,
        text: error ? t.marketsSaveError : t.marketsUpdated,
        reply_markup: { inline_keyboard: [[
          { text: lang === "en" ? "📊 Markets" : "📊 بازارها", callback_data: "gmib:markets" },
          dashboardButton(lang),
        ]] },
      });
      return;
    }
    if (args.some((m) => !markets.includes(m as typeof markets[number]))) {
      await tg("sendMessage", {
        chat_id: chat.id,
        text: t.marketsInvalid,
        reply_markup: { inline_keyboard: [[
          { text: lang === "en" ? "📊 Choose markets" : "📊 انتخاب بازار", callback_data: "gmib:markets" },
        ]] },
      });
      return;
    }
    const nextMarkets = [...new Set(args)];
    const removed = normalizeEnabledMarkets(row.enabled_markets).filter((m) => !nextMarkets.includes(m));
    const { error } = await db.from("chats").update({
      enabled_markets: nextMarkets,
      asset_preferences: nextMarkets.includes("commodities")
        ? (row.asset_preferences ?? { commodities: ["gold", "oil"] })
        : { commodities: [] },
    }).eq("id", row.id);
    if (!error) await disableSchedulesForMarkets(row.id, removed);
    await tg("sendMessage", {
      chat_id: chat.id,
      text: error ? t.marketsSaveError : t.marketsUpdated,
      reply_markup: { inline_keyboard: [[
        { text: lang === "en" ? "📊 Markets" : "📊 بازارها", callback_data: "gmib:markets" },
        dashboardButton(lang),
      ]] },
    });
  }
}


async function ensureScheduleMarketEnabled(row: any, market: string): Promise<void> {
  if (!normalizeEnabledMarkets(row.enabled_markets).includes(market as any)) {
    const { error } = await db.from("chats").update({
      enabled_markets: [...normalizeEnabledMarkets(row.enabled_markets), market],
      is_active: true,
      ...(market === "commodities"
        ? { asset_preferences: row.asset_preferences ?? { commodities: ["gold", "oil"] } }
        : {}),
    }).eq("id", row.id);
    if (error) throw error;
  }
}

type AddScheduleResult = "added" | "enabled" | "duplicate" | "limit";

async function addScheduleTime(
  row: any,
  market: string,
  timeOfDay: string,
): Promise<AddScheduleResult> {
  const schedules = row._schedules ?? [];
  const existing = schedules.find((item: any) =>
    item.report_type === market && item.time_of_day === timeOfDay);
  if (existing?.enabled &&
      normalizeEnabledMarkets(row.enabled_markets).includes(market as any)) {
    return "duplicate";
  }
  if (!existing &&
      schedules.filter((item: any) => item.report_type === market).length >=
        MAX_REPORT_TIMES_PER_MARKET) {
    return "limit";
  }
  await ensureScheduleMarketEnabled(row, market);
  const { error } = await db.from("schedules").upsert(
    { chat_id: row.id, report_type: market, time_of_day: timeOfDay, enabled: true },
    { onConflict: "chat_id,report_type,time_of_day", ignoreDuplicates: false },
  );
  if (error) throw error;
  return existing ? "enabled" : "added";
}

async function toggleScheduleTime(
  row: any,
  market: string,
  timeOfDay: string,
): Promise<boolean> {
  const schedule = (row._schedules ?? []).find((item: any) =>
    item.report_type === market && item.time_of_day === timeOfDay);
  if (!schedule) return false;
  const currentlyOn = schedule.enabled &&
    normalizeEnabledMarkets(row.enabled_markets).includes(market as any);
  if (!currentlyOn) await ensureScheduleMarketEnabled(row, market);
  const { error } = await db.from("schedules")
    .update(currentlyOn ? { enabled: false, next_run_at: null } : { enabled: true })
    .eq("chat_id", row.id).eq("report_type", market).eq("time_of_day", timeOfDay);
  if (error) throw error;
  return true;
}

async function deleteScheduleTime(
  row: any,
  market: string,
  timeOfDay: string,
): Promise<boolean> {
  const { data, error } = await db.from("schedules").delete()
    .eq("chat_id", row.id).eq("report_type", market).eq("time_of_day", timeOfDay)
    .select("id");
  if (error) throw error;
  return (data?.length ?? 0) > 0;
}

function scheduleNotice(
  lang: "fa" | "en",
  result: AddScheduleResult,
  market: string,
  timeOfDay: string,
): string {
  const label = MARKET_LABELS[market as keyof typeof MARKET_LABELS]?.[lang] ?? market;
  const time = lang === "fa"
    ? timeOfDay.replace(/\d/g, (digit) => "۰۱۲۳۴۵۶۷۸۹"[Number(digit)])
    : timeOfDay;
  if (result === "duplicate") {
    return lang === "fa"
      ? `✅ ${label} ساعت ${time} از قبل روشن بود.`
      : `✅ ${label} at ${time} was already on.`;
  }
  if (result === "limit") {
    return lang === "fa"
      ? `برای ${label} همین ${MAX_REPORT_TIMES_PER_MARKET} ساعت کافی است.`
      : `${label} already has ${MAX_REPORT_TIMES_PER_MARKET} times.`;
  }
  return lang === "fa"
    ? `✅ ${label} ساعت ${time} روشن شد.`
    : `✅ ${label} report at ${time} is on.`;
}

function targetSettingsKeyboard(
  keyboard: any[][],
  targetChatId: number | string,
): any[][] {
  const mapCallback = (callback: string): string => {
    const parts = callback.split(":");
    if (parts[0] !== "gmib") return callback;
    if (parts[1] === "menu") return buildOnboardingCallback("menu", targetChatId);
    if (parts[1] === "markets") return buildOnboardingCallback("change", targetChatId);
    if (parts[1] === "test") return buildOnboardingCallback("test", targetChatId);
    if (parts[1] === "testmarket") {
      return buildOnboardingCallback("test", targetChatId, parts[2]);
    }
    if (["schedule", "scheduleadd", "scheduleinfo"].includes(parts[1])) {
      return buildOnboardingCallback(parts[1] as any, targetChatId);
    }
    if (parts[1] === "scheduleaddmarket") {
      return buildOnboardingCallback("schedulemarket", targetChatId, parts[2]);
    }
    if (parts[1] === "addscheduletime") {
      return buildOnboardingCallback("schedulepreset", targetChatId, `${parts[2]}_${parts[3]}`);
    }
    if (parts[1] === "togglescheduletime") {
      return buildOnboardingCallback("scheduletoggle", targetChatId, `${parts[2]}_${parts[3]}`);
    }
    if (parts[1] === "scheduledelete") {
      return buildOnboardingCallback("scheduledelete", targetChatId, `${parts[2]}_${parts[3]}`);
    }
    if (parts[1] === "deletescheduletime") {
      return buildOnboardingCallback("scheduledeleteconfirm", targetChatId, `${parts[2]}_${parts[3]}`);
    }
    if (parts[1] === "sources") return buildOnboardingCallback("src", targetChatId);
    if (parts[1] === "sourceadd") return buildOnboardingCallback("srcadd", targetChatId);
    if (parts[1] === "sourceaddmarket") {
      return buildOnboardingCallback("srcmarket", targetChatId, parts[2]);
    }
    if (parts[1] === "sourceconfirm") return buildOnboardingCallback("srcok", targetChatId);
    if (parts[1] === "sourcecancel") return buildOnboardingCallback("srcno", targetChatId);
    if (parts[1] === "sourcetoggle") {
      return buildOnboardingCallback("srctoggle", targetChatId, parts[2]);
    }
    if (parts[1] === "sourcedelete") {
      return buildOnboardingCallback("srcdel", targetChatId, parts[2]);
    }
    if (parts[1] === "deletesource") {
      return buildOnboardingCallback("srcdelok", targetChatId, parts[2]);
    }
    return callback;
  };
  return keyboard.map((row) => row.map((button) => button.callback_data
    ? { ...button, callback_data: mapCallback(button.callback_data) }
    : button));
}

async function loadChatSettings(
  chatId: number,
  pendingSource?: PendingSource | null,
): Promise<any> {
  const { data: row } = await db.from("chats").select("*").eq("chat_id", chatId).maybeSingle();
  if (!row) return null;
  const [{ data: schedules }, { data: selections }] = await Promise.all([
    db.from("schedules").select("report_type,enabled,time_of_day").eq("chat_id", row.id),
    db.from("chat_sources").select("source_id,enabled").eq("chat_id", row.id),
  ]);
  const selectionRows = selections ?? [];
  let sources: any[] = [];
  if (selectionRows.length) {
    const { data: sourceRows } = await db.from("news_sources")
      .select("id,name,category,feed_url,feed_format,active,status,owner_id,owner_chat_id")
      .in("id", selectionRows.map((item: any) => item.source_id));
    const custom = (sourceRows ?? []).filter((source: any) =>
      source.owner_id !== null || source.owner_chat_id !== null);
    const healthBySource = new Map<string, any>();
    if (custom.length) {
      const { data: healthRows } = await db.from("source_health")
        .select("source_id,ok,error,checked_at")
        .in("source_id", custom.map((source: any) => source.id))
        .order("checked_at", { ascending: false })
        .limit(200);
      for (const health of healthRows ?? []) {
        if (!healthBySource.has(health.source_id)) healthBySource.set(health.source_id, health);
      }
    }
    const enabledBySource = new Map(selectionRows.map((item: any) => [item.source_id, item.enabled]));
    sources = custom.map((source: any) => {
      const health = healthBySource.get(source.id);
      return {
        ...source,
        enabled: enabledBySource.get(source.id) !== false,
        healthy: health ? health.ok === true : source.status !== "red",
        health_error: health?.ok === false ? health.error : null,
      };
    }).sort((a: any, b: any) =>
      String(a.category).localeCompare(String(b.category)) ||
      String(a.name).localeCompare(String(b.name), "fa"));
  }
  return {
    ...row,
    _schedules: schedules ?? [],
    _selections: selectionRows,
    _sources: sources,
    _pendingSource: pendingSource?.url && pendingSource.name && pendingSource.format
      ? {
          market: pendingSource.market,
          url: pendingSource.url,
          name: pendingSource.name,
          format: pendingSource.format,
          itemCount: pendingSource.itemCount ?? 0,
          latestTitle: pendingSource.latestTitle,
          latestUrl: pendingSource.latestUrl,
        }
      : null,
  };
}
async function resolveFeedDns(hostname: string): Promise<string[]> {
  const resolve = (Deno as any).resolveDns;
  if (typeof resolve !== "function") throw new Error("resolveDns not implemented");
  const [a, aaaa] = await Promise.all([
    resolve(hostname, "A").catch(() => []),
    resolve(hostname, "AAAA").catch(() => []),
  ]);
  return [...a, ...aaaa];
}

function extractFeedUrl(text: string): string | null {
  const match = text.match(/https?:\/\/[^\s<>"']+/i);
  if (!match) return null;
  return match[0].replace(/[),.!?؟،؛]+$/u, "");
}

async function assertSourceNotDuplicate(row: any, feedUrl: string): Promise<void> {
  const [{ data: sameFeed }, { data: selections }] = await Promise.all([
    db.from("news_sources")
      .select("id,owner_id,owner_chat_id,feed_url")
      .eq("feed_url", feedUrl),
    db.from("chat_sources").select("source_id").eq("chat_id", row.id),
  ]);
  const selectedIds = new Set((selections ?? []).map((item: any) => item.source_id));
  const duplicate = (sameFeed ?? []).some((source: any) =>
    source.owner_chat_id === row.id ||
    selectedIds.has(source.id) ||
    (source.owner_id === null && source.owner_chat_id === null));
  if (duplicate) {
    throw new SourceValidationError("duplicate_source", "Source already registered.", 409);
  }
}

async function checkSourceValidationRateLimit(telegramUserId: number): Promise<void> {
  const since = new Date(Date.now() - 60 * 60_000).toISOString();
  const { count, error } = await db.from("source_validation_attempts")
    .select("id", { count: "exact", head: true })
    .eq("telegram_user_id", telegramUserId)
    .gte("created_at", since);
  if (!error && (count ?? 0) >= 20) {
    throw new SourceValidationError("rate_limited", "Too many source checks.", 429);
  }
  await db.from("source_validation_attempts").insert({
    telegram_user_id: telegramUserId,
  });
}

async function uniqueChatSourceName(row: any, desired: string, feedUrl: string): Promise<string> {
  const clean = desired.trim().replace(/\s+/g, " ").slice(0, 80) ||
    new URL(feedUrl).hostname.replace(/^www\./, "");
  const { data: existing } = await db.from("news_sources")
    .select("name")
    .eq("owner_chat_id", row.id);
  const names = new Set((existing ?? []).map((item: any) => String(item.name).toLowerCase()));
  if (!names.has(clean.toLowerCase())) return clean;
  const host = new URL(feedUrl).hostname.replace(/^www\./, "");
  const withHost = `${clean.slice(0, 55)} (${host})`.slice(0, 80);
  if (!names.has(withHost.toLowerCase())) return withHost;
  for (let i = 2; i <= 20; i++) {
    const candidate = `${clean.slice(0, 72)} ${i}`;
    if (!names.has(candidate.toLowerCase())) return candidate;
  }
  return clean;
}

async function validateSourceCandidate(args: {
  row: any;
  market: string;
  rawUrl: string;
  telegramUserId: number;
}): Promise<Omit<PendingSource, "requestedAt">> {
  const url = validateFeedUrl(args.rawUrl).toString();
  if (isKnownDeadFeedUrl(url)) {
    throw new SourceValidationError("known_dead_feed", "Known dead feed.", 422);
  }
  await assertSourceNotDuplicate(args.row, url);
  await checkSourceValidationRateLimit(args.telegramUserId);
  const inspected = await safeFetchFeed(url, {
    timeoutMs: 10_000,
    maxBytes: 2_000_000,
    maxRedirects: 3,
    resolveDns: resolveFeedDns,
  });
  await assertSourceNotDuplicate(args.row, inspected.finalUrl);
  const hostname = new URL(inspected.finalUrl).hostname.replace(/^www\./, "");
  const name = await uniqueChatSourceName(
    args.row,
    inspected.feedTitle || hostname,
    inspected.finalUrl,
  );
  return {
    targetChatId: String(args.row.chat_id),
    market: args.market,
    url: inspected.finalUrl,
    name,
    format: inspected.format,
    language: inspected.language,
    latestTitle: inspected.latestItem?.title ?? null,
    latestUrl: inspected.latestItem?.url ?? null,
    itemCount: inspected.itemCount,
  };
}

async function confirmPendingSource(args: {
  row: any;
  pending: PendingSource;
  telegramUserId: number;
}): Promise<void> {
  if (!args.pending.url) throw new Error("pending source has no URL");
  const candidate = await validateSourceCandidate({
    row: args.row,
    market: args.pending.market,
    rawUrl: args.pending.url,
    telegramUserId: args.telegramUserId,
  });
  const { count } = await db.from("news_sources")
    .select("id", { count: "exact", head: true })
    .eq("owner_chat_id", args.row.id);
  if ((count ?? 0) >= 20) {
    throw new SourceValidationError("source_limit", "Chat source limit reached.", 409);
  }
  const { data: priorSelections } = await db.from("chat_sources")
    .select("source_id").eq("chat_id", args.row.id).limit(1);
  const hadSelections = (priorSelections?.length ?? 0) > 0;

  const { data: source, error: insertError } = await db.from("news_sources").insert({
    name: candidate.name,
    category: candidate.market,
    kind: "rss",
    feed_format: candidate.format,
    language: candidate.language ?? "en",
    website: new URL(candidate.url!).origin,
    feed_url: candidate.url,
    status: "green",
    active: true,
    owner_id: null,
    owner_chat_id: args.row.id,
    telegram_added_by: args.telegramUserId,
  }).select("id").single();
  if (insertError || !source) {
    if (insertError?.code === "23505") {
      throw new SourceValidationError("duplicate_source", "Source already registered.", 409);
    }
    throw insertError ?? new Error("source insert failed");
  }

  const { error: selectionError } = await db.from("chat_sources").upsert({
    chat_id: args.row.id,
    source_id: source.id,
    enabled: true,
  }, { onConflict: "chat_id,source_id" });
  if (selectionError) {
    await db.from("news_sources").delete().eq("id", source.id);
    throw selectionError;
  }

  // First bot source: defaults stay on and this source is added to them.
  // If the dashboard already made an exact selection, preserve that mode.
  if (!hadSelections && args.row.source_selection_mode !== "additive") {
    const { error: modeError } = await db.from("chats")
      .update({ source_selection_mode: "additive" })
      .eq("id", args.row.id);
    if (modeError) throw modeError;
  }
  await ensureScheduleMarketEnabled(args.row, candidate.market);
  await db.from("source_health").insert({
    source_id: source.id,
    ok: true,
    latency_ms: 0,
    error: null,
  });
}

async function toggleChatSource(row: any, sourceId: string): Promise<boolean> {
  const source = (row._sources ?? []).find((item: any) => item.id === sourceId);
  if (!source) return false;
  const nextEnabled = !(source.enabled && source.active);
  const { error } = await db.from("chat_sources")
    .update({ enabled: nextEnabled })
    .eq("chat_id", row.id)
    .eq("source_id", sourceId);
  if (error) throw error;
  if (nextEnabled && source.owner_chat_id === row.id && !source.active) {
    await db.from("news_sources").update({ active: true }).eq("id", sourceId);
  }
  if (nextEnabled) await ensureScheduleMarketEnabled(row, source.category);
  return true;
}

async function deleteChatSource(row: any, sourceId: string): Promise<boolean> {
  const source = (row._sources ?? []).find((item: any) => item.id === sourceId);
  if (!source) return false;
  if (source.owner_chat_id === row.id) {
    const { error } = await db.from("news_sources").delete().eq("id", sourceId);
    if (error) throw error;
    return true;
  }
  // Dashboard personal source: remove it from this chat only, never delete
  // the owner's source or affect another chat.
  const { error } = await db.from("chat_sources").delete()
    .eq("chat_id", row.id)
    .eq("source_id", sourceId);
  if (error) throw error;
  return true;
}

async function handlePendingSourceLink(msg: any): Promise<boolean> {
  const text = String(msg.text ?? "").trim();
  if (!text || !msg.from?.id || !msg.chat?.id) return false;
  const state = await loadPrivateState(msg);
  const pending = state.pendingSource;
  if (!pendingSourceActive(pending) || !pending || pending.url) return false;
  const isPrivate = msg.chat.type === "private";
  if (!isPrivate && String(msg.chat.id) !== pending.targetChatId) return false;
  if (text.startsWith("/")) return false;

  const targetRow = await loadChatSettings(Number(pending.targetChatId));
  const lang = targetRow?.language === "en" ? "en" : "fa";
  const fail = async (message: string) => {
    await tg("sendMessage", { chat_id: msg.chat.id, text: message });
  };
  if (!targetRow) {
    await clearPendingSource(msg.from);
    await fail(lang === "en" ? "I could not find that group or channel." : "این گروه یا کانال را پیدا نکردم.");
    return true;
  }
  if (!(await isAdmin(pending.targetChatId, msg.from.id))) {
    await clearPendingSource(msg.from);
    await fail(lang === "en" ? "Only an admin can do this." : "این کار فقط دست مدیر است.");
    return true;
  }
  if (isPrivate) {
    const me = await tg("getMe", {});
    const botMember = me?.result?.id
      ? await tg("getChatMember", { chat_id: pending.targetChatId, user_id: me.result.id })
      : null;
    if (!["administrator", "member"].includes(botMember?.result?.status)) {
      await clearPendingSource(msg.from);
      await fail(lang === "en" ? "Add GMIB to the group or channel first." : "اول GMIB را به گروه یا کانال اضافه کن.");
      return true;
    }
  }

  const rawUrl = extractFeedUrl(text);
  if (!rawUrl) {
    await fail(lang === "en"
      ? "Send the full RSS, Atom, or news JSON link; it starts with https://"
      : "لینک کامل RSS، Atom یا JSON خبری را بفرست؛ با https:// شروع می‌شود.");
    return true;
  }
  try {
    const candidate = await validateSourceCandidate({
      row: targetRow,
      market: pending.market,
      rawUrl,
      telegramUserId: msg.from.id,
    });
    await setPendingSource(msg.from.id, state.prefs, candidate);
    await renderSettings(
      msg.chat.id,
      undefined,
      "sourceconfirm",
      undefined,
      isPrivate ? Number(pending.targetChatId) : msg.chat.id,
      { ...candidate, requestedAt: new Date().toISOString() },
    );
  } catch (error) {
    const code = error instanceof SourceValidationError ? error.code : "";
    if (code === "duplicate_source") {
      await clearPendingSource(msg.from);
      await renderSettings(
        msg.chat.id,
        undefined,
        "sources",
        friendlyFeedError(error, lang),
        isPrivate ? Number(pending.targetChatId) : msg.chat.id,
      );
    } else {
      await fail(`🔴 ${friendlyFeedError(error, lang)}`);
    }
  }
  return true;
}

async function renderSettings(
  chatId: number,
  messageId: number | undefined,
  page: string,
  notice?: string,
  targetChatId: number = chatId,
  pendingSource?: PendingSource | null,
): Promise<void> {
  const row = await loadChatSettings(targetChatId, pendingSource);
  if (!row) return;
  const lang = row.language === "en" ? "en" : "fa";
  const normalized = page.startsWith("scheduletime:") ||
      page.startsWith("scheduledelete:") || page.startsWith("sourcelink:") ||
      page.startsWith("sourcedelete:")
    ? page
    : normalizeTelegramSettingsPage(page);
  let keyboard = telegramSettingsKeyboard(lang, normalized, row, DASHBOARD_URL);
  if (targetChatId !== chatId) keyboard = targetSettingsKeyboard(keyboard, targetChatId);
  const payload: any = {
    chat_id: chatId,
    text: `${notice ? `${escapeTelegramHtml(notice)}\n\n` : ""}${telegramSettingsText(lang, normalized, row)}`,
    parse_mode: "HTML",
    disable_web_page_preview: true,
    reply_markup: { inline_keyboard: keyboard },
  };
  if (messageId) payload.message_id = messageId;
  await tg(messageId ? "editMessageText" : "sendMessage", payload);
}


async function sendManualTestReport(
  row: any,
  market: string,
  callbackChatId: number,
  lang: "fa" | "en",
): Promise<"sent" | "rate_limited" | "no_data" | "failed"> {
  const response = await fetch(`${SUPABASE_URL}/functions/v1/worker-tick`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-gmib-internal-secret": INTERNAL_SECRET },
    body: JSON.stringify({ chat_db_id: row.id, manual: true, report_type: market }),
  }).catch(() => null);
  if (response?.ok) return "sent";
  if (response?.status === 429) return "rate_limited";
  const payload: any = await response?.json().catch(() => null);
  if (Array.isArray(payload?.errors) &&
      payload.errors.some((error: unknown) => String(error).endsWith(": no_data"))) {
    return "no_data";
  }
  return "failed";
}

async function reportManualTestFailure(
  callbackChatId: number,
  lang: "fa" | "en",
  result: "rate_limited" | "no_data" | "failed",
): Promise<void> {
  const text = result === "rate_limited"
    ? (lang === "en" ? "A test report cannot be sent right now. Try again shortly." : "تست گزارش فعلاً نمی‌رود؛ کمی بعد دوباره بزن.")
    : result === "no_data"
      ? (lang === "en" ? "This market has no usable data right now, so I did not send an empty report." : "این بازار الان داده مطمئن ندارد؛ گزارش خالی نفرستادم.")
      : (lang === "en" ? "Test report failed. Try again later." : "تست گزارش نرفت؛ کمی بعد دوباره بزن.");
  await tg("sendMessage", {
    chat_id: callbackChatId,
    text,
    reply_markup: { inline_keyboard: [[
      { text: lang === "en" ? "⚙️ Settings" : "⚙️ تنظیمات", callback_data: "gmib:menu" },
      dashboardButton(lang),
    ]] },
  });
}

async function handleOnboardingCallback(q: any): Promise<boolean> {
  const parsed = parseOnboardingCallback(q.data);
  if (!parsed) return false;
  const callbackChat = q.message?.chat;
  const messageId = q.message?.message_id;
  const userId = q.from?.id;
  if (!callbackChat || !userId) return true;

  // Load the row first only to choose alert language; no settings data is
  // revealed before authorization below.
  const { data: existingRow } = await db.from("chats").select("*")
    .eq("chat_id", Number(parsed.targetChatId)).maybeSingle();
  const alertLang = existingRow?.language === "en" ? "en" : existingRow ? "fa" : userLanguage(q.from);
  const member = await tg("getChatMember", { chat_id: parsed.targetChatId, user_id: userId });
  const authorization = authorizeOnboardingCallback({
    memberStatus: member?.result?.status,
    callbackChatId: callbackChat.id,
    callbackChatType: callbackChat.type,
    targetChatId: parsed.targetChatId,
  });
  if (!authorization.allowed) {
    const username = await getBotUsername();
    const fa = alertLang === "fa";
    await tg("answerCallbackQuery", {
      callback_query_id: q.id,
      text: username
        ? (fa
            ? `فقط مدیر این چت می‌تواند تنظیمات را عوض کند. برای گروه خودت: t.me/${username}`
            : `Only this group/channel's admin can change settings. Add GMIB to yours: t.me/${username}`)
        : (fa
            ? "فقط مدیر این چت می‌تواند تنظیمات را عوض کند."
            : "Only this group/channel's admin can change settings."),
      show_alert: true,
    });
    return true;
  }

  // Telegram may retry a callback query; de-duplicate by query id so a
  // toggle is never applied twice for one tap.
  const dedupeKey = `callback:${q.id}`;
  if (!existingRow) {
    await tg("answerCallbackQuery", {
      callback_query_id: q.id,
      text: alertLang === "en"
        ? "This group/channel is not registered yet."
        : "این چت هنوز ثبت نشده.",
      show_alert: true,
    });
    return true;
  }
  if (!(await claimOnboardingEvent(existingRow.id, "callback", dedupeKey, userId))) {
    await tg("answerCallbackQuery", { callback_query_id: q.id });
    return true;
  }

  let row = existingRow;
  const lang = row.language === "en" ? "en" : "fa";
  const answer = async (text?: string) => {
    await tg("answerCallbackQuery", { callback_query_id: q.id, ...(text ? { text } : {}) });
  };

  try {
    if (parsed.action === "market" && parsed.value) {
      const before = normalizeEnabledMarkets(row.enabled_markets);
      const settings = toggleOnboardingChoice(
        row.enabled_markets,
        row.asset_preferences,
        parsed.value as OnboardingChoice,
      );
      const patch: Record<string, unknown> = {
        enabled_markets: settings.enabledMarkets,
        asset_preferences: settings.assetPreferences,
        is_active: true,
      };
      if (row.onboarding_status !== "legacy") {
        patch.onboarding_status = "pending";
        patch.onboarding_completed_at = null;
        patch.onboarding_started_at = new Date().toISOString();
        patch.onboarding_timeout_checked_at = null;
      }
      const { data: updated, error } = await db.from("chats").update(patch).eq("id", row.id).select("*").maybeSingle();
      if (error) throw error;
      row = updated ?? { ...row, ...patch };
      const removed = before.filter((market) => !settings.enabledMarkets.includes(market));
      await disableSchedulesForMarkets(row.id, removed);
    } else if (parsed.action === "language" && (parsed.value === "fa" || parsed.value === "en")) {
      const { data: updated, error } = await db.from("chats")
        .update({
          language: parsed.value,
          ...(row.onboarding_status === "pending"
            ? { onboarding_started_at: new Date().toISOString(), onboarding_timeout_checked_at: null }
            : {}),
        }).eq("id", row.id).select("*").maybeSingle();
      if (error) throw error;
      row = updated ?? { ...row, language: parsed.value };
    } else if (parsed.action === "breaking") {
      const next = row.breaking_news_enabled === false;
      const { data: updated, error } = await db.from("chats")
        .update({
          breaking_news_enabled: next,
          ...(row.onboarding_status === "pending"
            ? { onboarding_started_at: new Date().toISOString(), onboarding_timeout_checked_at: null }
            : {}),
        }).eq("id", row.id).select("*").maybeSingle();
      if (error) throw error;
      row = updated ?? { ...row, breaking_news_enabled: next };
    } else if (parsed.action === "timezone") {
      if (parsed.value === "menu") {
        await tg("editMessageText", {
          chat_id: callbackChat.id,
          message_id: messageId,
          text: lang === "en"
            ? `🕒 Choose the report time zone.\nCurrent: ${timezoneLabel(row.timezone ?? "Asia/Tehran", lang)}`
            : `🕒 ساعت گزارش‌ها به وقت کجا باشد؟\nفعلی: ${timezoneLabel(row.timezone ?? "Asia/Tehran", lang)}`,
          parse_mode: "HTML",
          disable_web_page_preview: true,
          reply_markup: {
            inline_keyboard: [
              ...COMMON_TIMEZONES.map((zone) => [{
                text: `${row.timezone === zone ? "✅ " : "🕒 "}${timezoneLabel(zone, lang)}`,
                callback_data: buildOnboardingCallback("timezone", row.chat_id, zone),
              }]),
              [{ text: lang === "en" ? "⬅️ Back" : "➡️ بازگشت", callback_data: buildOnboardingCallback("menu", row.chat_id) }],
            ],
          },
        });
        await answer();
        return true;
      }
      if (!parsed.value || !isValidTimeZone(parsed.value)) {
        await answer(lang === "en" ? "Invalid timezone." : "این منطقه زمانی درست نیست.");
        return true;
      }
      const { data: updated, error } = await db.from("chats")
        .update({
          timezone: parsed.value,
          ...(row.onboarding_status === "pending"
            ? { onboarding_started_at: new Date().toISOString(), onboarding_timeout_checked_at: null }
            : {}),
        }).eq("id", row.id).select("*").maybeSingle();
      if (error) throw error;
      row = updated ?? { ...row, timezone: parsed.value };
    } else if (parsed.action === "confirm") {
      if (!["pending", "inferred"].includes(row.onboarding_status)) {
        await renderOnboarding(callbackChat.id, row, messageId);
        await answer();
        return true;
      }
      const inference = inferOnboardingChoices(row.title ?? "");
      if (!inference.confident || inference.choices.length === 0) {
        await answer(lang === "en" ? "Please choose a market first." : "اول یک بازار انتخاب کن.");
        await renderOnboarding(callbackChat.id, row, messageId);
        return true;
      }
      const settings = settingsFromChoices(inference.choices);
      const preserved = normalizeEnabledMarkets(row.enabled_markets).filter(
        (market) => !["crypto", "forex", "commodities"].includes(market),
      );
      const patch = {
        enabled_markets: normalizeEnabledMarkets([...settings.enabledMarkets, ...preserved]),
        asset_preferences: settings.assetPreferences,
        inferred_choices: inference.choices,
        onboarding_status: "completed",
        onboarding_completed_at: new Date().toISOString(),
        onboarding_notified_at: new Date().toISOString(),
        is_active: true,
      };
      const { data: updated, error } = await db.from("chats").update(patch).eq("id", row.id).select("*").maybeSingle();
      if (error) throw error;
      row = updated ?? { ...row, ...patch };
      await ensureDefaultSchedules(row);
      await answer(lang === "en" ? "Reports are on: 08:00 and 20:00." : "گزارش‌ها روشن شدند: ۰۸:۰۰ و ۲۰:۰۰.");
    } else if (parsed.action === "finish") {
      if (choicesFromChat(row.enabled_markets, row.asset_preferences).length === 0 &&
          normalizeEnabledMarkets(row.enabled_markets).length === 0) {
        const inference = inferOnboardingChoices(row.title ?? "");
        if (!inference.confident || inference.choices.length === 0) {
          await answer(lang === "en" ? "Choose at least one market." : "حداقل یک بازار انتخاب کن.");
          await renderOnboarding(callbackChat.id, row, messageId);
          return true;
        }
        const settings = settingsFromChoices(inference.choices);
        const patch = {
          enabled_markets: settings.enabledMarkets,
          asset_preferences: settings.assetPreferences,
          inferred_choices: inference.choices,
          onboarding_status: "completed",
          onboarding_completed_at: new Date().toISOString(),
          is_active: true,
        };
        const { data: updated, error } = await db.from("chats")
          .update(patch).eq("id", row.id).select("*").maybeSingle();
        if (error) throw error;
        row = updated ?? { ...row, ...patch };
        await ensureDefaultSchedules(row);
        await answer(lang === "en" ? "Reports are on: 08:00 and 20:00." : "گزارش‌ها روشن شدند: ۰۸:۰۰ و ۲۰:۰۰.");
        await renderOnboarding(callbackChat.id, row, messageId);
        return true;
      }
      const patch: Record<string, unknown> = { is_active: true };
      if (row.onboarding_status !== "legacy") {
        patch.onboarding_status = "completed";
        patch.onboarding_completed_at = new Date().toISOString();
      }
      const { data: updated, error } = await db.from("chats").update(patch).eq("id", row.id).select("*").maybeSingle();
      if (error) throw error;
      row = updated ?? { ...row, ...patch };
      if (row.onboarding_status !== "legacy") await ensureDefaultSchedules(row);
      await answer(lang === "en" ? "Reports are on: 08:00 and 20:00." : "گزارش‌ها روشن شدند: ۰۸:۰۰ و ۲۰:۰۰.");
    } else if (parsed.action === "disable") {
      const patch: Record<string, unknown> = { is_active: false };
      if (row.onboarding_status !== "legacy") patch.onboarding_status = "disabled";
      const { data: updated, error } = await db.from("chats").update(patch).eq("id", row.id).select("*").maybeSingle();
      if (error) throw error;
      row = updated ?? { ...row, ...patch };
      await disableSchedulesForMarkets(row.id, [...markets]);
      await answer(lang === "en"
        ? "Okay — set it up anytime from /settings."
        : "باشه؛ هر وقت خواستی از /settings شروع کن.");
    } else if (parsed.action === "change" || parsed.action === "menu") {
      if (row.onboarding_status === "inferred" || row.onboarding_status === "disabled") {
        const { data: updated } = await db.from("chats").update({
          onboarding_status: "pending",
          onboarding_started_at: new Date().toISOString(),
          onboarding_timeout_checked_at: null,
          is_active: true,
        }).eq("id", row.id).select("*").maybeSingle();
        row = updated ?? { ...row, onboarding_status: "pending", is_active: true };
      }
    } else if (parsed.action === "test") {
      const enabled = normalizeEnabledMarkets(row.enabled_markets);
      if (!parsed.value) {
        await renderSettings(callbackChat.id, messageId, "test", undefined, row.chat_id);
        await answer();
        return true;
      }
      if (!enabled.includes(parsed.value as any) || row.is_active === false) {
        await answer(lang === "en" ? "Choose an enabled market and start reports first." : "یک بازار روشن انتخاب کن و گزارش‌ها را شروع کن.");
        await renderSettings(callbackChat.id, messageId, "test", undefined, row.chat_id);
        return true;
      }
      await answer();
      const result = await sendManualTestReport(row, parsed.value, callbackChat.id, lang);
      // Success needs no extra message: the report itself is the result.
      if (result !== "sent") await reportManualTestFailure(callbackChat.id, lang, result);
      return true;
    } else if (["schedule", "scheduleadd", "scheduleinfo"].includes(parsed.action)) {
      await renderSettings(callbackChat.id, messageId, parsed.action, undefined, row.chat_id);
      await answer();
      return true;
    } else if (parsed.action === "schedulemarket" && parsed.value) {
      await rememberPendingScheduleTime(q.from, row.chat_id, parsed.value);
      await renderSettings(
        callbackChat.id, messageId, `scheduletime:${parsed.value}`, undefined, row.chat_id,
      );
      await answer();
      return true;
    } else if (parsed.action === "scheduledelete" && parsed.value) {
      const [market, compactTime] = parsed.value.split("_");
      await renderSettings(
        callbackChat.id, messageId, `scheduledelete:${market}:${compactTime}`,
        undefined, row.chat_id,
      );
      await answer();
      return true;
    } else if (parsed.action === "scheduledeleteconfirm" && parsed.value) {
      const [market, compactTime] = parsed.value.split("_");
      const timeOfDay = `${compactTime.slice(0, 2)}:${compactTime.slice(2)}`;
      const settingsRow = await loadChatSettings(row.chat_id);
      const deleted = await deleteScheduleTime(settingsRow, market, timeOfDay);
      const label = MARKET_LABELS[market as keyof typeof MARKET_LABELS]?.[lang] ?? market;
      const shownTime = lang === "fa"
        ? timeOfDay.replace(/\d/g, (digit) => "۰۱۲۳۴۵۶۷۸۹"[Number(digit)]) : timeOfDay;
      await renderSettings(
        callbackChat.id, messageId, "schedule",
        deleted
          ? (lang === "fa" ? `🗑 ساعت ${shownTime} ${label} حذف شد.` : `🗑 ${label} at ${shownTime} was deleted.`)
          : (lang === "fa" ? "این ساعت دیگر نیست." : "That time is already gone."),
        row.chat_id,
      );
      await answer();
      return true;
    } else if (
      (parsed.action === "schedulepreset" || parsed.action === "scheduletoggle") &&
      parsed.value
    ) {
      const [market, compactTime] = parsed.value.split("_");
      const timeOfDay = `${compactTime.slice(0, 2)}:${compactTime.slice(2)}`;
      await clearPendingScheduleTime(q.from);
      const settingsRow = await loadChatSettings(row.chat_id);
      let notice: string | undefined;
      if (parsed.action === "schedulepreset") {
        const result = await addScheduleTime(settingsRow, market, timeOfDay);
        notice = scheduleNotice(lang, result, market, timeOfDay);
      } else {
        await toggleScheduleTime(settingsRow, market, timeOfDay);
      }
      await renderSettings(callbackChat.id, messageId, "schedule", notice, row.chat_id);
      await answer();
      return true;
    } else if (parsed.action === "src" || parsed.action === "srcadd") {
      await renderSettings(
        callbackChat.id, messageId,
        parsed.action === "src" ? "sources" : "sourceadd",
        undefined, row.chat_id,
      );
      await answer();
      return true;
    } else if (parsed.action === "srcmarket" && parsed.value) {
      await rememberPendingSource(q.from, row.chat_id, parsed.value);
      await renderSettings(
        callbackChat.id, messageId, `sourcelink:${parsed.value}`,
        undefined, row.chat_id,
      );
      await answer();
      return true;
    } else if (parsed.action === "srcno") {
      await clearPendingSource(q.from);
      await renderSettings(
        callbackChat.id, messageId, "sources",
        lang === "en" ? "Cancelled." : "لغو شد.",
        row.chat_id,
      );
      await answer();
      return true;
    } else if (parsed.action === "srcok") {
      const state = await loadPrivateState({ from: q.from });
      const pending = state.pendingSource;
      if (!pendingSourceActive(pending) || !pending?.url ||
          pending.targetChatId !== String(row.chat_id)) {
        await clearPendingSource(q.from);
        await renderSettings(
          callbackChat.id, messageId, "sources",
          lang === "en" ? "That request expired; add the source again." : "این درخواست تمام شده؛ دوباره منبع را اضافه کن.",
          row.chat_id,
        );
        await answer();
        return true;
      }
      try {
        const settingsRow = await loadChatSettings(row.chat_id);
        await confirmPendingSource({
          row: settingsRow,
          pending,
          telegramUserId: userId,
        });
        await clearPendingSource(q.from);
        await renderSettings(
          callbackChat.id, messageId, "sources",
          lang === "en" ? "✅ Source added." : "✅ منبع با موفقیت ثبت شد.",
          row.chat_id,
        );
      } catch (error) {
        const code = error instanceof SourceValidationError ? error.code : "";
        if (code === "duplicate_source" || code === "source_limit") {
          await clearPendingSource(q.from);
          await renderSettings(
            callbackChat.id, messageId, "sources",
            friendlyFeedError(error, lang), row.chat_id,
          );
        } else {
          await answer(`🔴 ${friendlyFeedError(error, lang)}`);
          return true;
        }
      }
      await answer();
      return true;
    } else if (parsed.action === "srctoggle" && parsed.value) {
      const settingsRow = await loadChatSettings(row.chat_id);
      await toggleChatSource(settingsRow, parsed.value);
      await renderSettings(callbackChat.id, messageId, "sources", undefined, row.chat_id);
      await answer();
      return true;
    } else if (parsed.action === "srcdel" && parsed.value) {
      await renderSettings(
        callbackChat.id, messageId, `sourcedelete:${parsed.value}`,
        undefined, row.chat_id,
      );
      await answer();
      return true;
    } else if (parsed.action === "srcdelok" && parsed.value) {
      const settingsRow = await loadChatSettings(row.chat_id);
      const deleted = await deleteChatSource(settingsRow, parsed.value);
      await renderSettings(
        callbackChat.id, messageId, "sources",
        deleted
          ? (lang === "en" ? "🗑 Source deleted." : "🗑 منبع حذف شد.")
          : (lang === "en" ? "That source is already gone." : "این منبع دیگر نیست."),
        row.chat_id,
      );
      await answer();
      return true;
    } else if (parsed.action === "help") {
      await answer(lang === "en" ? "Only admins can change setup." : "فقط مدیرها تنظیمات را عوض می‌کنند.");
      return true;
    }

    await renderOnboarding(callbackChat.id, row, messageId);
    if (!["confirm", "finish", "disable"].includes(parsed.action)) await answer();
    return true;
  } catch (error) {
    await db.from("system_logs").insert({
      scope: "telegram-onboarding", level: "error",
      message: `Onboarding callback failed for chat ${parsed.targetChatId}: ${String((error as any)?.message ?? error)}`,
      meta: { chat_id: parsed.targetChatId, telegram_user_id: userId },
    });
    await answer(lang === "en" ? "Could not save. Try again." : "ذخیره نشد؛ دوباره بزن.");
    return true;
  }
}

async function handleSettingsCallback(q: any): Promise<void> {
  const chatId = q.message?.chat?.id;
  const messageId = q.message?.message_id;
  const userId = q.from?.id;
  if (!chatId || !userId) return;
  // Row is loaded first only for alert language; nothing is revealed or
  // changed before the admin check.
  const row = await loadChatSettings(chatId);
  const lang = row?.language === "en" ? "en" : row ? "fa" : userLanguage(q.from);
  const fa = lang === "fa";
  if (!(await isAdmin(String(chatId), userId))) {
    const username = await getBotUsername();
    await tg("answerCallbackQuery", {
      callback_query_id: q.id,
      text: username
        ? (fa
            ? `فقط مدیرهای گروه می‌توانند. برای گروه خودت: t.me/${username}`
            : `Only group admins can do this. For your own group: t.me/${username}`)
        : (fa ? "فقط مدیرهای گروه می‌توانند." : "Only group admins can do this."),
      show_alert: true,
    });
    return;
  }
  if (!row) {
    await tg("answerCallbackQuery", {
      callback_query_id: q.id,
      text: fa ? "گروه ثبت نشده." : "This group is not registered.",
      show_alert: true,
    });
    return;
  }
  const action = String(q.data ?? "").split(":");
  const page = action[1] ?? "menu";
  const answer = async (text?: string) => {
    await tg("answerCallbackQuery", { callback_query_id: q.id, ...(text ? { text } : {}) });
  };

  if (page === "close") {
    const deleted = messageId
      ? await tg("deleteMessage", { chat_id: chatId, message_id: messageId })
      : null;
    if (!deleted?.ok && messageId) {
      await tg("editMessageText", {
        chat_id: chatId,
        message_id: messageId,
        text: fa ? "⚙️ تنظیمات بسته شد." : "⚙️ Settings closed.",
        reply_markup: { inline_keyboard: [] },
      });
    }
    await answer();
    return;
  } else if (page === "setlang" && (action[2] === "fa" || action[2] === "en")) {
    await db.from("chats").update({ language: action[2] }).eq("id", row.id);
    await renderSettings(chatId, messageId, "language");
  } else if (page === "settz" && action[2] && isValidTimeZone(action[2])) {
    await db.from("chats").update({ timezone: action[2] }).eq("id", row.id);
    await renderSettings(chatId, messageId, "language");
  } else if (
    page === "togglechoice" &&
    ["crypto", "forex", "gold", "oil"].includes(action[2])
  ) {
    const before = normalizeEnabledMarkets(row.enabled_markets);
    const settings = toggleOnboardingChoice(
      row.enabled_markets,
      row.asset_preferences,
      action[2] as OnboardingChoice,
    );
    await db.from("chats").update({
      enabled_markets: settings.enabledMarkets,
      asset_preferences: settings.assetPreferences,
      is_active: true,
    }).eq("id", row.id);
    const removed = before.filter((market) => !settings.enabledMarkets.includes(market));
    await disableSchedulesForMarkets(row.id, removed);
    await renderSettings(chatId, messageId, "markets");
  } else if (page === "togglemarket" && markets.includes(action[2] as any)) {
    const current = normalizeEnabledMarkets(row.enabled_markets);
    const turningOff = current.includes(action[2] as any);
    const next = turningOff ? current.filter((m) => m !== action[2]) : [...current, action[2]];
    await db.from("chats").update({
      enabled_markets: next,
      ...(action[2] === "commodities" && turningOff
        ? { asset_preferences: { commodities: [] } }
        : action[2] === "commodities" && !turningOff
          ? { asset_preferences: row.asset_preferences ?? { commodities: ["gold", "oil"] } }
          : {}),
    }).eq("id", row.id);
    // Keep market/schedule semantics consistent with the dashboard:
    // a disabled market never keeps an enabled schedule.
    if (turningOff) {
      await db.from("schedules").update({ enabled: false, next_run_at: null })
        .eq("chat_id", row.id).eq("report_type", action[2]);
    }
    await renderSettings(chatId, messageId, "markets");
  } else if (page === "togglebreaking") {
    const nextBreaking = row.breaking_news_enabled === false;
    const cfg = normalizeAlertSettings(row.alert_settings, nextBreaking);
    await db.from("chats").update({
      breaking_news_enabled: nextBreaking,
      alert_settings: alertSettingsToJson(cfg),
    }).eq("id", row.id);
    await renderSettings(chatId, messageId, "alerts");
  } else if (["togglecalendar", "togglesharp", "togglepin", "togglecalpin"].includes(page)) {
    const cfg = normalizeAlertSettings(row.alert_settings, row.breaking_news_enabled !== false);
    if (page === "togglecalendar") cfg.calendarEnabled = !cfg.calendarEnabled;
    if (page === "togglesharp") cfg.sharpMovesEnabled = !cfg.sharpMovesEnabled;
    if (page === "togglepin") cfg.pinImportant = !cfg.pinImportant;
    if (page === "togglecalpin") {
      cfg.pinRedCalendarEvents = !cfg.pinRedCalendarEvents;
      // The pin is part of calendar alerts: turning it on must not leave
      // a silently disconnected switch behind a disabled calendar.
      if (cfg.pinRedCalendarEvents) cfg.calendarEnabled = true;
    }
    await db.from("chats").update({ alert_settings: alertSettingsToJson(cfg) }).eq("id", row.id);
    await renderSettings(chatId, messageId, "alerts");
  } else if (page === "test") {
    await renderSettings(chatId, messageId, "test");
  } else if (page === "testmarket" && markets.includes(action[2] as any)) {
    const enabled = normalizeEnabledMarkets(row.enabled_markets);
    if (!enabled.includes(action[2] as any) || row.is_active === false) {
      await renderSettings(chatId, messageId, "test");
      await answer(fa ? "یک بازار روشن را انتخاب کن." : "Choose an enabled market.");
      return;
    }
    if (!(await claimOnboardingEvent(row.id, "callback", `callback:${q.id}`, userId))) {
      await answer();
      return;
    }
    await answer();
    const result = await sendManualTestReport(row, action[2], chatId, lang);
    if (result !== "sent") await reportManualTestFailure(chatId, lang, result);
    return;
  } else if (page === "sources" || page === "sourceadd") {
    await renderSettings(chatId, messageId, page);
  } else if (page === "sourceaddmarket" && markets.includes(action[2] as any)) {
    await rememberPendingSource(q.from, chatId, action[2]);
    await renderSettings(chatId, messageId, `sourcelink:${action[2]}`);
  } else if (page === "sourcecancel") {
    await clearPendingSource(q.from);
    await renderSettings(chatId, messageId, "sources", fa ? "لغو شد." : "Cancelled.");
  } else if (page === "sourceconfirm") {
    if (!(await claimOnboardingEvent(row.id, "callback", `callback:${q.id}`, userId))) {
      await renderSettings(chatId, messageId, "sources");
      await answer();
      return;
    }
    const state = await loadPrivateState({ from: q.from });
    const pending = state.pendingSource;
    if (!pendingSourceActive(pending) || !pending?.url ||
        pending.targetChatId !== String(chatId)) {
      await clearPendingSource(q.from);
      await renderSettings(
        chatId, messageId, "sources",
        fa ? "این درخواست تمام شده؛ دوباره منبع را اضافه کن." : "That request expired; add the source again.",
      );
      await answer();
      return;
    }
    try {
      await confirmPendingSource({ row, pending, telegramUserId: userId });
      await clearPendingSource(q.from);
      await renderSettings(
        chatId, messageId, "sources",
        fa ? "✅ منبع با موفقیت ثبت شد." : "✅ Source added.",
      );
    } catch (error) {
      const code = error instanceof SourceValidationError ? error.code : "";
      if (code === "duplicate_source" || code === "source_limit") {
        await clearPendingSource(q.from);
        await renderSettings(chatId, messageId, "sources", friendlyFeedError(error, lang));
      } else {
        await answer(`🔴 ${friendlyFeedError(error, lang)}`);
        return;
      }
    }
  } else if (page === "sourcetoggle" && action[2]) {
    if (!(await claimOnboardingEvent(row.id, "callback", `callback:${q.id}`, userId))) {
      await renderSettings(chatId, messageId, "sources");
      await answer();
      return;
    }
    await toggleChatSource(row, action[2]);
    await renderSettings(chatId, messageId, "sources");
  } else if (page === "sourcedelete" && action[2]) {
    await renderSettings(chatId, messageId, `sourcedelete:${action[2]}`);
  } else if (page === "deletesource" && action[2]) {
    if (!(await claimOnboardingEvent(row.id, "callback", `callback:${q.id}`, userId))) {
      await renderSettings(chatId, messageId, "sources");
      await answer();
      return;
    }
    const deleted = await deleteChatSource(row, action[2]);
    await renderSettings(
      chatId, messageId, "sources",
      deleted
        ? (fa ? "🗑 منبع حذف شد." : "🗑 Source deleted.")
        : (fa ? "این منبع دیگر نیست." : "That source is already gone."),
    );
  } else if (page === "scheduleadd") {
    await renderSettings(chatId, messageId, "scheduleadd");
  } else if (page === "scheduleaddmarket" && markets.includes(action[2] as any)) {
    await rememberPendingScheduleTime(q.from, chatId, action[2]);
    await renderSettings(chatId, messageId, `scheduletime:${action[2]}`);
  } else if (
    (page === "togglescheduletime" || page === "addscheduletime" || page === "deletescheduletime" || page === "adddefaults") &&
    markets.includes(action[2] as any)
  ) {
    await clearPendingScheduleTime(q.from);
    // Telegram can retry a callback; claim it once so a toggle is not
    // applied twice for one tap.
    if (!(await claimOnboardingEvent(row.id, "callback", `callback:${q.id}`, userId))) {
      await renderSettings(chatId, messageId, "schedule");
      await answer();
      return;
    }
    const market = action[2];
    let notice: string | undefined;
    try {
      if (page === "adddefaults") {
        await ensureScheduleMarketEnabled(row, market);
        await db.from("schedules").upsert(
          buildDefaultScheduleRows(row.id, [market as any]),
          { onConflict: "chat_id,report_type,time_of_day", ignoreDuplicates: true },
        );
      } else {
        const compactTime = action[3] ?? "";
        const timeOfDay = /^(?:[01]\d|2[0-3])[0-5]\d$/.test(compactTime)
          ? `${compactTime.slice(0, 2)}:${compactTime.slice(2)}`
          : null;
        if (timeOfDay && page === "addscheduletime") {
          const result = await addScheduleTime(row, market, timeOfDay);
          notice = scheduleNotice(lang, result, market, timeOfDay);
        } else if (timeOfDay && page === "deletescheduletime") {
          const deleted = await deleteScheduleTime(row, market, timeOfDay);
          const label = MARKET_LABELS[market as keyof typeof MARKET_LABELS]?.[lang] ?? market;
          const shownTime = fa
            ? timeOfDay.replace(/\d/g, (digit) => "۰۱۲۳۴۵۶۷۸۹"[Number(digit)]) : timeOfDay;
          notice = deleted
            ? (fa ? `🗑 ساعت ${shownTime} ${label} حذف شد.` : `🗑 ${label} at ${shownTime} was deleted.`)
            : (fa ? "این ساعت دیگر نیست." : "That time is already gone.");
        } else if (timeOfDay) {
          await toggleScheduleTime(row, market, timeOfDay);
        }
      }
    } catch {
      notice = fa ? "نشد ذخیره کنم؛ دوباره بزن." : "I could not save it; try again.";
    }
    await renderSettings(chatId, messageId, "schedule", notice);
  } else if (page === "toggleschedule" && markets.includes(action[2] as any)) {
    const market = action[2];
    const currentRows = row._schedules.filter((s: any) => s.report_type === market);
    const enabled = !(currentRows.some((s: any) => s.enabled) &&
      normalizeEnabledMarkets(row.enabled_markets).includes(market as any));
    if (enabled && !normalizeEnabledMarkets(row.enabled_markets).includes(market as any)) {
      await db.from("chats").update({
        enabled_markets: [...normalizeEnabledMarkets(row.enabled_markets), market],
        ...(market === "commodities"
          ? { asset_preferences: row.asset_preferences ?? { commodities: ["gold", "oil"] } }
          : {}),
      }).eq("id", row.id);
    }
    if (currentRows.length) {
      await db.from("schedules").update({ enabled })
        .eq("chat_id", row.id).eq("report_type", market);
    } else if (enabled) {
      await db.from("schedules").upsert(
        buildDefaultScheduleRows(row.id, [market as any]),
        { onConflict: "chat_id,report_type,time_of_day", ignoreDuplicates: true },
      );
    }
    await renderSettings(chatId, messageId, "schedule");
  } else if (page === "scheduledelete" && markets.includes(action[2] as any)) {
    await renderSettings(chatId, messageId, `scheduledelete:${action[2]}:${action[3] ?? ""}`);
  } else if (page === "scheduleinfo") {
    await renderSettings(chatId, messageId, "schedule");
  } else {
    await renderSettings(chatId, messageId, normalizeTelegramSettingsPage(page));
  }
  await answer();
}


Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 200 });
  const provided = req.headers.get("X-Telegram-Bot-Api-Secret-Token") ?? "";
  const expected = /^[A-Za-z0-9_-]{1,256}$/.test(WEBHOOK_SECRET) ? WEBHOOK_SECRET :
    Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(WEBHOOK_SECRET))), b => b.toString(16).padStart(2, "0")).join("");
  if (!safeEqual(provided, expected)) return new Response(JSON.stringify({ error: "unauthorized" }), { status: 401 });
  try {
    const update = await req.json();
    if (update.pre_checkout_query) {
      await handlePreCheckoutQuery(update.pre_checkout_query);
      return new Response(JSON.stringify({ ok: true }), { headers: { "Content-Type": "application/json" } });
    }
    if (update.callback_query) {
      if (!(await handlePrivateCallback(update.callback_query)) &&
          !(await handleOnboardingCallback(update.callback_query))) {
        await handleSettingsCallback(update.callback_query);
      }
      return new Response(JSON.stringify({ ok: true }), { headers: { "Content-Type": "application/json" } });
    }
    const message = update.message ?? update.channel_post;
    if (message?.successful_payment) {
      await handleSuccessfulDonationPayment(message);
    } else if (message) {
      await handleCommand(message);
    }
    if (update.my_chat_member) {
      const u = update.my_chat_member, status = u.new_chat_member?.status;
      if (u.chat && status) {
        const row = await registerChat(u.chat, status);
        if (["member", "administrator"].includes(status)) {
          if (u.chat.type === "channel") {
            await sendChannelSetupDm(row, u.from?.id, userLanguage(u.from));
          } else if (["group", "supergroup"].includes(u.chat.type)) {
            await sendGroupWelcome(row);
          }
        }
      }
    }
    return new Response(JSON.stringify({ ok: true }), { headers: { "Content-Type": "application/json" } });
  } catch (err) {
    await db.from("system_logs").insert({ scope: "telegram-webhook", level: "error", message: String(err) });
    return new Response(JSON.stringify({ error: "internal" }), { status: 500, headers: { "Content-Type": "application/json" } });
  }
});
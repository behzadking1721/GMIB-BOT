import { createClient } from "npm:@supabase/supabase-js@2.58.0";
import { hashClaimCode, parseClaimCommand } from "../_shared/claim-code.ts";
import { isValidTimeZone, MARKETS, MARKET_LABELS, normalizeEnabledMarkets } from "../_shared/chat-settings.ts";
import {
  buildBotLinks, buildDefaultScheduleRows, buildOnboardingCallback, canClaimChannel,
  choicesFromChat, escapeTelegramHtml, inferOnboardingChoices, isTelegramAdminStatus,
  normalizeBotUsername, onboardingWelcomeText, ONBOARDING_CHOICES, ONBOARDING_CHOICE_LABELS,
  parseChannelClaimCommand, parseOnboardingCallback, safeDashboardUrl,
  settingsFromChoices, toggleOnboardingChoice, authorizeOnboardingCallback,
  type OnboardingChoice,
} from "../_shared/onboarding.ts";
import { alertSettingsToJson, normalizeAlertSettings } from "../_shared/alerts.ts";
import {
  buildPrivateCallback, formatPrivateCalendar, formatPrivateNews, formatPrivatePrices,
  normalizePrivatePreferences, parsePrivateAsset, parsePrivateCallback, parsePrivateCommand,
  parsePrivateMarket, privateAssetKeyboard, privateBackKeyboard, privateCacheKey,
  privateGroupRedirectText, privateHelpText, privateLanguageKeyboard, privateMarketKeyboard,
  privateMenuKeyboard, privateMenuText as privateUserMenuText, privateWhyKeyboard,
  PRIVATE_MARKET_LABELS,
  type PrivateMarket, type PrivatePreferences, type PrivateView,
} from "../_shared/private-chat.ts";
import {
  buildDonationInvoice, donationCustomAmountKeyboard, donationCustomAmountText,
  donationPaySupportKeyboard, donationPaySupportText, donationPreCheckoutError,
  donationSupportAvailable, donationSupportKeyboard, donationSupportText,
  donationTermsText, donationThanksText, DONATION_CUSTOM_AMOUNT_TTL_MS,
  DONATION_SETTING_KEYS, isValidDonationAmount, normalizeDonationConfig,
  parseCustomDonationAmount, parseDonationCallback,
  type DonationConfig, type DonationPaymentSummary,
} from "../_shared/donations.ts";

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
const markets = MARKETS;
const marketNames: Record<string, { fa: string; en: string }> = MARKET_LABELS;
const messages = {
  fa: {
    start: "سلام! من GMIB هستم، ربات اطلاعات بازار.\n\nمن را به گروه یا کانال خود اضافه کنید و از دستور /settings برای پیکربندی استفاده کنید.",
    help: "دستورات:\n/start — شروع\n/settings — تنظیمات این گروه\n/report — دریافت فوری گزارش\n/language — تغییر زبان\n/timezone — منطقه زمانی گزارش‌ها\n/markets — نمایش و انتخاب بازارها\n/claim CODE — اتصال گروه به حساب داشبورد\n/ask سؤال — پاسخ هوش مصنوعی با منبع در همین گروه\nدر چت خصوصی: /price BTC، /news crypto، /calendar، /support، /paysupport، /terms",
    settings: (c: string) => `تنظیمات «${c}»`,
    report: "در حال تهیه گزارش...",
    language: "زبان تنظیم شد.",
    languageCurrent: "زبان فعلی: فارسی. برای تغییر: /language en",
    marketsHelp: "بازارهای قابل انتخاب:\n",
    marketsCurrent: "بازارهای فعال این گروه:",
    marketsNone: "هنوز بازاری فعال نیست.",
    marketsUsage: "برای فعال‌سازی، شناسه‌ها را بعد از دستور بنویسید:\n/markets crypto forex\nبرای غیرفعال‌کردن همه: /markets off",
    marketsUpdated: "تنظیمات بازارهای این گروه ذخیره شد.",
    marketsInvalid: "شناسه بازار نامعتبر است. گزینه‌ها: crypto, forex, stocks, iranian, economy, commodities\nهیچ تغییری ذخیره نشد.",
    notAdmin: "فقط مدیران گروه می‌توانند این تنظیمات را تغییر دهند.",
    claimUsage: "برای اتصال این گروه به حساب داشبورد GMIB، کد یک‌بارمصرف را از داشبورد بگیرید و اینجا بفرستید:\n/claim CODE",
    claimSuccess: "✅ این گروه به حساب داشبورد شما در GMIB متصل شد. حالا می‌توانید آن را از داشبورد مدیریت کنید.",
    claimInvalid: "این کد معتبر نیست یا منقضی شده است. از داشبورد یک کد جدید بگیرید و دوباره تلاش کنید.",
    claimRateLimited: "تلاش‌های ناموفق زیاد بوده است. چند دقیقه صبر کنید و بعد با یک کد جدید تلاش کنید.",
    claimPrivate: "برای اتصال گروه، کد را داخل همان گروه بفرستید: /claim CODE",
    reportNone: "هنوز بازاری برای این گروه فعال نیست. اول با /markets یک بازار را فعال کنید.",
    reportRateLimited: "به‌تازگی گزارش دستی ارسال شده است. چند دقیقه صبر کنید و دوباره تلاش کنید.",
    reportFailed: "ارسال گزارش ناموفق بود. بعداً دوباره تلاش کنید.",
    timezoneCurrent: (tz: string) => `منطقه زمانی فعلی: ${tz}\nبرای تغییر، نام IANA را بفرستید:\n/timezone Asia/Tehran`,
    timezoneUpdated: (tz: string) => `منطقه زمانی تنظیم شد: ${tz}`,
    timezoneInvalid: "این منطقه زمانی معتبر نیست. مثال: /timezone Asia/Tehran",
  },
  en: {
    start: "Hello! I am GMIB, the market intelligence bot.\n\nAdd me to your group or channel and use /settings to configure.",
    help: "Commands:\n/start — start\n/settings — settings for this chat\n/report — get a report now\n/language — change language\n/timezone — report timezone\n/markets — view and select markets\n/claim CODE — connect this group to your dashboard account\nIn private chat: /price BTC, /news crypto, /calendar, /support, /paysupport, /terms",
    settings: (c: string) => `Settings for "${c}"`,
    report: "Preparing report...",
    language: "Language updated.",
    languageCurrent: "Current: English. To switch: /language fa",
    marketsHelp: "Available markets:\n",
    marketsCurrent: "Enabled markets in this group:",
    marketsNone: "No markets are enabled yet.",
    marketsUsage: "To enable markets, add their IDs after the command:\n/markets crypto forex\nTo disable all: /markets off",
    marketsUpdated: "This group's market settings have been saved.",
    marketsInvalid: "Invalid market ID. Options: crypto, forex, stocks, iranian, economy, commodities\nNo changes were saved.",
    notAdmin: "Only group administrators can change these settings.",
    claimUsage: "To connect this group to your GMIB dashboard account, get a one-time code from the dashboard and send it here:\n/claim CODE",
    claimSuccess: "✅ This group is now connected to your GMIB dashboard account. You can manage it from the dashboard.",
    claimInvalid: "This code is invalid or expired. Get a new code from the dashboard and try again.",
    claimRateLimited: "Too many failed attempts. Wait a few minutes, then try again with a new code.",
    claimPrivate: "To connect a group, send the code inside that group: /claim CODE",
    reportNone: "No markets are enabled for this group yet. Enable one with /markets first.",
    reportRateLimited: "A manual report was sent recently. Wait a few minutes and try again.",
    reportFailed: "The report could not be sent. Try again later.",
    timezoneCurrent: (tz: string) => `Current timezone: ${tz}\nTo change it, send an IANA name:\n/timezone Asia/Tehran`,
    timezoneUpdated: (tz: string) => `Timezone set to ${tz}`,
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

function onboardingKeyboard(row: any, lang: "fa" | "en", links: Awaited<ReturnType<typeof botLinks>>): any[][] {
  const fa = lang === "fa";
  const target = row.chat_id;
  const selected = choicesFromChat(row.enabled_markets, row.asset_preferences);
  const inference = inferOnboardingChoices(row.title ?? "");
  const keyboard: any[][] = [
    ONBOARDING_CHOICES.slice(0, 2).map((choice) => ({
      text: `${selected.includes(choice) ? "✅" : "▫️"} ${ONBOARDING_CHOICE_LABELS[choice].square} ${ONBOARDING_CHOICE_LABELS[choice][lang]}`,
      callback_data: buildOnboardingCallback("market", target, choice),
    })),
    ONBOARDING_CHOICES.slice(2).map((choice) => ({
      text: `${selected.includes(choice) ? "✅" : "▫️"} ${ONBOARDING_CHOICE_LABELS[choice].square} ${ONBOARDING_CHOICE_LABELS[choice][lang]}`,
      callback_data: buildOnboardingCallback("market", target, choice),
    })),
    [
      { text: `${lang === "fa" ? "✅" : "▫️"} فارسی`, callback_data: buildOnboardingCallback("language", target, "fa") },
      { text: `${lang === "en" ? "✅" : "▫️"} English`, callback_data: buildOnboardingCallback("language", target, "en") },
    ],
    [
      {
        text: `${row.breaking_news_enabled !== false ? "✅" : "▫️"} ${fa ? "خبر فوری مهم" : "Important breaking news"}`,
        callback_data: buildOnboardingCallback("breaking", target),
      },
      {
        text: `🕒 ${row.timezone ?? "Asia/Tehran"}`,
        callback_data: buildOnboardingCallback("timezone", target, "menu"),
      },
    ],
  ];
  if (inference.confident && ["pending", "inferred"].includes(row.onboarding_status)) {
    keyboard.push([{
      text: fa ? "✅ همین بازارها درست است" : "✅ Confirm suggested markets",
      callback_data: buildOnboardingCallback("confirm", target),
    }]);
  }
  keyboard.push([
    { text: fa ? "🚀 شروع گزارش‌ها" : "🚀 Start reports", callback_data: buildOnboardingCallback("finish", target) },
    { text: fa ? "⏸️ فعلاً خاموش" : "⏸️ Keep off", callback_data: buildOnboardingCallback("disable", target) },
  ]);
  if (selected.length && ["completed", "inferred", "legacy"].includes(row.onboarding_status ?? "legacy")) {
    keyboard.push([{ text: fa ? "🧪 ارسال گزارش آزمایشی" : "🧪 Send test report", callback_data: buildOnboardingCallback("test", target) }]);
  }
  keyboard.push([{ text: fa ? "⚙️ تنظیمات کامل در داشبورد" : "⚙️ Full dashboard settings", url: DASHBOARD_URL }]);
  if (links) {
    keyboard.push([
      { text: fa ? "➕ افزودن به گروه" : "➕ Add to group", url: links.addToGroup },
      { text: fa ? "📣 افزودن به کانال" : "📣 Add to channel", url: links.addToChannel },
    ]);
    keyboard.push([{ text: fa ? "🔗 اشتراک‌گذاری GMIB" : "🔗 Share GMIB", url: links.share }]);
  }
  return keyboard;
}

function onboardingStatusText(row: any, lang: "fa" | "en"): string {
  const fa = lang === "fa";
  const selected = choicesFromChat(row.enabled_markets, row.asset_preferences);
  const names = selected.map((choice) =>
    `${ONBOARDING_CHOICE_LABELS[choice].square} ${ONBOARDING_CHOICE_LABELS[choice][lang]}`).join(fa ? "، " : ", ");
  const status = row.onboarding_status ?? "legacy";
  const statusLabel = fa
    ? ({ pending: "در حال راه‌اندازی", inferred: "با بازار پیشنهادی فعال شده", completed: "کامل شده", disabled: "خاموش", legacy: "تنظیمات قبلی" } as Record<string,string>)[status]
    : ({ pending: "setup pending", inferred: "active with suggested markets", completed: "completed", disabled: "off", legacy: "existing settings" } as Record<string,string>)[status];
  return [
    onboardingWelcomeText({ lang, title: row.title ?? "GMIB", inference: inferOnboardingChoices(row.title ?? ""), isChannel: row.type === "channel" }),
    `${fa ? "وضعیت" : "Status"}: <b>${escapeTelegramHtml(statusLabel ?? status)}</b>`,
    `${fa ? "بازارهای انتخاب‌شده" : "Selected"}: <b>${names || (fa ? "هنوز هیچ‌کدام" : "none yet")}</b>`,
    `${fa ? "خبر فوری" : "Breaking news"}: <b>${row.breaking_news_enabled !== false ? (fa ? "روشن" : "on") : (fa ? "خاموش" : "off")}</b> · ${escapeTelegramHtml(row.timezone ?? "Asia/Tehran")}`,
  ].join("\n\n");
}

async function renderOnboarding(
  destinationChatId: number,
  row: any,
  messageId?: number,
): Promise<boolean> {
  const lang = row.language === "en" ? "en" : "fa";
  const links = await botLinks(lang);
  const payload: any = {
    chat_id: destinationChatId,
    text: onboardingStatusText(row, lang),
    parse_mode: "HTML",
    disable_web_page_preview: true,
    reply_markup: { inline_keyboard: onboardingKeyboard(row, lang, links) },
  };
  if (messageId) payload.message_id = messageId;
  const result = await tg(messageId ? "editMessageText" : "sendMessage", payload);
  if (result?.ok && !messageId && row.type !== "channel") {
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

async function sendChannelSetupDm(row: any, telegramUserId: number): Promise<void> {
  if (!row || row.type !== "channel" || !telegramUserId) return;
  const dedupeKey = `channel-dm:${row.id}:${telegramUserId}`;
  if (!(await claimOnboardingEvent(row.id, "channel-dm", dedupeKey, telegramUserId))) return;
  const lang = row.language === "en" ? "en" : "fa";
  const links = await botLinks(lang);
  const username = await getBotUsername();
  const setupUrl = username ? `https://t.me/${username}?start=setup_${row.chat_id}` : null;
  const text = lang === "en"
    ? `<b>📣 GMIB channel setup</b>\n\nI was added to <b>${escapeTelegramHtml(row.title)}</b>. I will not post setup messages in the channel. Open setup here or connect it from the dashboard with a channel claim code.`
    : `<b>📣 راه‌اندازی کانال GMIB</b>\n\nبه کانال <b>${escapeTelegramHtml(row.title)}</b> اضافه شدم. پیام تنظیمات داخل کانال نمی‌فرستم. راه‌اندازی را همین‌جا انجام بده یا از داشبورد با کد اتصال کانال وصلش کن.`;
  const keyboard: any[][] = [];
  if (setupUrl) keyboard.push([{ text: lang === "en" ? "⚙️ Set up this channel" : "⚙️ راه‌اندازی این کانال", url: setupUrl }]);
  keyboard.push([{ text: lang === "en" ? "Dashboard" : "داشبورد", url: DASHBOARD_URL }]);
  if (links) keyboard.push([{ text: lang === "en" ? "🔗 Share GMIB" : "🔗 اشتراک‌گذاری GMIB", url: links.share }]);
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
    await tg("sendMessage", { chat_id: chat.id, text: t.claimUsage });
    return;
  }
  const from = msg.from;
  if (!from || !(await isAdmin(String(chat.id), from.id))) {
    await tg("sendMessage", { chat_id: chat.id, text: t.notAdmin });
    return;
  }
  if (!row) {
    await tg("sendMessage", { chat_id: chat.id, text: t.claimInvalid });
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
    await tg("sendMessage", { chat_id: chat.id, text: t.claimRateLimited });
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
    await tg("sendMessage", { chat_id: chat.id, text: t.claimInvalid });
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
    await tg("sendMessage", { chat_id: chat.id, text: t.claimInvalid });
    return;
  }
  await db.from("system_logs").insert({
    scope: "telegram-claim", level: "info",
    message: `Chat ${chat.title ?? chat.id} connected to a dashboard account`,
    meta: { chat_id: String(chat.id), telegram_user_id: from.id },
  });
  await tg("sendMessage", { chat_id: chat.id, text: t.claimSuccess });
}


async function resolveTelegramChat(target: string): Promise<any | null> {
  const result = await tg("getChat", { chat_id: target });
  return result?.ok ? result.result : null;
}

async function handleChannelClaim(msg: any, code: string, target: string): Promise<void> {
  const from = msg.from;
  const lang = "fa";
  const fail = async (message: string) => {
    await db.from("system_logs").insert({
      scope: "telegram-channel-claim", level: "warn",
      message: `Failed channel claim for target ${target}`,
      meta: { target, telegram_user_id: from?.id ?? null },
    });
    await tg("sendMessage", { chat_id: msg.chat.id, text: message });
  };
  if (!from) return;
  const since = new Date(Date.now() - 10 * 60 * 1000).toISOString();
  const { count: recentFailures } = await db.from("system_logs")
    .select("id", { count: "exact", head: true })
    .eq("scope", "telegram-channel-claim").eq("level", "warn")
    .eq("meta->>telegram_user_id", String(from.id)).gte("created_at", since);
  if ((recentFailures ?? 0) >= 10) {
    await tg("sendMessage", { chat_id: msg.chat.id, text: messages[lang].claimRateLimited });
    return;
  }
  const channel = await resolveTelegramChat(target);
  if (!channel || channel.type !== "channel") {
    await fail("کانال پیدا نشد. نام کاربری عمومی کانال یا شناسه عددی آن را بررسی کن؛ ربات هم باید مدیر کانال باشد.");
    return;
  }
  const member = await tg("getChatMember", { chat_id: channel.id, user_id: from.id });
  const me = await tg("getMe", {});
  const botMember = me?.result?.id
    ? await tg("getChatMember", { chat_id: channel.id, user_id: me.result.id })
    : null;
  if (!isTelegramAdminStatus(member?.result?.status)) {
    await fail("فقط سازنده یا مدیر همان کانال می‌تواند آن را به داشبورد وصل کند.");
    return;
  }
  if (!["administrator", "member"].includes(botMember?.result?.status)) {
    await fail("اول GMIB را به‌عنوان مدیر به کانال اضافه کن، بعد دوباره تلاش کن.");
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
    await fail("این کد اتصال کانال معتبر نیست یا منقضی شده است. از داشبورد کد جدید بگیر.");
    return;
  }
  const { error: linkError } = await db.from("chat_admins").upsert(
    { chat_id: row.id, user_id: claimed.user_id },
    { onConflict: "chat_id,user_id", ignoreDuplicates: true },
  );
  if (linkError) {
    await fail("اتصال کانال کامل نشد. چند لحظه بعد با کد جدید تلاش کن.");
    return;
  }
  await db.from("system_logs").insert({
    scope: "telegram-channel-claim", level: "info",
    message: `Channel ${channel.title ?? channel.id} connected to a dashboard account`,
    meta: { chat_id: String(channel.id), telegram_user_id: from.id },
  });
  await tg("sendMessage", {
    chat_id: msg.chat.id,
    text: `✅ کانال «${channel.title ?? target}» به حساب داشبوردت وصل شد. حالا بازارها را انتخاب کن:`,
  });
  await renderOnboarding(msg.chat.id, row);
}

const privateResponseCache = new Map<string, { expiresAt: number; value: any }>();

interface PrivateState {
  prefs: PrivatePreferences;
  pendingDonationRequestedAt: string | null;
}

async function loadPrivateState(msg: any): Promise<PrivateState> {
  const userId = msg?.from?.id;
  if (!userId) {
    return {
      prefs: normalizePrivatePreferences(null, msg?.from?.language_code),
      pendingDonationRequestedAt: null,
    };
  }
  const { data, error } = await db.from("telegram_user_preferences")
    .select("language,timezone,favorite_market,pending_donation_requested_at")
    .eq("telegram_user_id", userId)
    .maybeSingle();
  if (error) {
    // Activation order applies the migration before this webhook. If the
    // table is temporarily unavailable, defaults keep the menu usable;
    // data requests still fail closed at the rate-limit RPC.
    return {
      prefs: normalizePrivatePreferences(null, msg?.from?.language_code),
      pendingDonationRequestedAt: null,
    };
  }
  return {
    prefs: normalizePrivatePreferences(data, msg?.from?.language_code),
    pendingDonationRequestedAt: data?.pending_donation_requested_at ?? null,
  };
}

async function loadPrivatePreferences(msg: any): Promise<PrivatePreferences> {
  return (await loadPrivateState(msg)).prefs;
}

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
  }, { onConflict: "telegram_user_id" });
  return !error;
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

async function renderPrivateMenu(
  chatId: number,
  prefs: PrivatePreferences,
  messageId?: number,
  notice?: string,
): Promise<void> {
  const [links, donationConfig] = await Promise.all([
    botLinks(prefs.language),
    loadDonationConfig(),
  ]);
  const setup = prefs.language === "en"
    ? "\n\nChannel setup: /setup @yourchannel\nConnect a channel to the dashboard: /claimchannel CODE @yourchannel"
    : "\n\nراه‌اندازی کانال: /setup @yourchannel\nاتصال کانال به داشبورد: /claimchannel CODE @yourchannel";
  await sendPrivateMessage(
    chatId,
    `${notice ? `${escapeTelegramHtml(notice)}\n\n` : ""}${privateUserMenuText(prefs.language, prefs.favoriteMarket)}${setup}`,
    privateMenuKeyboard(prefs.language, links, DASHBOARD_URL, {
      supportAvailable: donationSupportAvailable(donationConfig),
    }),
    messageId,
  );
}

async function claimPrivateDataRequest(
  chatId: number,
  userId: number,
  action: PrivateView | "calendar" | "ai",
  prefs: PrivatePreferences,
  messageId?: number,
): Promise<boolean> {
  const { data, error } = await db.rpc("claim_telegram_private_request", {
    p_telegram_user_id: userId,
    p_action: action,
  });
  if (!error && data?.allowed) return true;
  const retry = Number(data?.retry_after_seconds ?? 60);
  const text = error
    ? (prefs.language === "en"
        ? "Market data is temporarily unavailable. Please try again shortly."
        : "داده بازار موقتاً در دسترس نیست؛ کمی بعد دوباره تلاش کن.")
    : prefs.language === "en"
      ? `Too many requests. Please wait about ${Math.max(1, Math.ceil(retry / 60))} minute(s).`
      : `درخواست‌ها زیاد شده؛ حدود ${Math.max(1, Math.ceil(retry / 60))} دقیقه صبر کن.`;
  await sendPrivateMessage(chatId, text, privateBackKeyboard(prefs.language), messageId);
  return false;
}

async function fetchPrivatePreview(args: {
  view: PrivateView;
  market: PrivateMarket;
  asset?: string;
  prefs: PrivatePreferences;
}): Promise<any | null> {
  const key = privateCacheKey({
    lang: args.prefs.language,
    timezone: args.prefs.timezone,
    view: args.view,
    market: args.market,
    asset: args.asset,
  });
  const cached = privateResponseCache.get(key);
  if (cached && cached.expiresAt > Date.now()) return cached.value;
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

function privateDataKeyboard(
  prefs: PrivatePreferences,
  market: PrivateMarket,
  view: PrivateView | "calendar",
  news: any[] = [],
): any[][] {
  const fa = prefs.language === "fa";
  const rows: any[][] = view === "news"
    ? privateWhyKeyboard(prefs.language, news)
    : [];
  if (view !== "calendar") {
    const actions: any[] = [];
    if (market !== "economy") {
      actions.push({
        text: fa ? "💹 قیمت‌ها" : "💹 Prices",
        callback_data: buildPrivateCallback({ action: "prices", market }),
      });
    }
    actions.push({
      text: fa ? "📰 خبرها" : "📰 News",
      callback_data: buildPrivateCallback({ action: "news", market }),
    });
    actions.push({
      text: prefs.favoriteMarket === market
        ? (fa ? "⭐ بازار محبوب" : "⭐ Favorite")
        : (fa ? "☆ محبوب کن" : "☆ Make favorite"),
      callback_data: buildPrivateCallback({ action: "favorite", market }),
    });
    rows.push(actions);
  }
  rows.push(privateBackKeyboard(prefs.language)[0]);
  return rows;
}

async function renderPrivateData(args: {
  chatId: number;
  userId: number;
  prefs: PrivatePreferences;
  view: PrivateView;
  market: PrivateMarket;
  asset?: string;
  messageId?: number;
}): Promise<void> {
  if (!(await claimPrivateDataRequest(
    args.chatId, args.userId, args.view, args.prefs, args.messageId,
  ))) return;
  const result = await fetchPrivatePreview(args);
  if (!result) {
    await sendPrivateMessage(
      args.chatId,
      args.prefs.language === "en"
        ? "Market data is temporarily unavailable. No stale or invented value is shown."
        : "داده بازار موقتاً در دسترس نیست؛ عدد قدیمی یا ساختگی نمایش نمی‌دهیم.",
      privateBackKeyboard(args.prefs.language),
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
    privateDataKeyboard(args.prefs, args.market, args.view, result.news ?? []),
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
}): Promise<void> {
  if (!(await claimPrivateDataRequest(
    args.chatId, args.userId, "ai", args.prefs, args.messageId,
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
  await sendPrivateMessage(
    args.chatId,
    result?.text ?? (args.prefs.language === "en"
      ? "🤖 AI is temporarily unavailable. Try Prices or News, or ask again shortly."
      : "🤖 هوش مصنوعی موقتاً در دسترس نیست. قیمت‌ها یا خبرها را ببین، یا کمی بعد دوباره بپرس."),
    privateBackKeyboard(args.prefs.language),
    args.messageId,
  );
}

async function renderPrivateCalendar(args: {
  chatId: number;
  userId: number;
  prefs: PrivatePreferences;
  messageId?: number;
}): Promise<void> {
  if (!(await claimPrivateDataRequest(
    args.chatId, args.userId, "calendar", args.prefs, args.messageId,
  ))) return;
  const key = privateCacheKey({
    lang: args.prefs.language,
    timezone: args.prefs.timezone,
    view: "calendar",
  });
  const cached = privateResponseCache.get(key);
  let status = cached && cached.expiresAt > Date.now() ? cached.value : null;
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
    }),
    privateDataKeyboard(args.prefs, "economy", "calendar"),
    args.messageId,
  );
}

async function renderPrivateMarketChoice(
  chatId: number,
  prefs: PrivatePreferences,
  action: "prices" | "news" | "market",
  messageId?: number,
): Promise<void> {
  const fa = prefs.language === "fa";
  const text = action === "prices"
    ? (fa ? "💹 قیمت کدام بازار را می‌خواهی؟" : "💹 Which market prices?")
    : action === "news"
      ? (fa ? "📰 خبرهای کدام بازار؟" : "📰 Headlines for which market?")
      : (fa ? "📊 یک بازار را انتخاب کن؛ ⭐ بازار محبوب توست." : "📊 Choose a market; ⭐ is your favorite.");
  await sendPrivateMessage(
    chatId,
    text,
    privateMarketKeyboard(prefs.language, action, prefs.favoriteMarket),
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
  const config = await loadDonationConfig();
  await sendPrivateMessage(
    chatId,
    donationTermsText(prefs.language),
    donationSupportKeyboard(config, prefs.language),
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
            ? "درخواست صورت‌حساب زیاد شده؛ کمی بعد دوباره تلاش کن."
            : "Too many invoice requests; please try again shortly.")
        : (fa
            ? "ساخت صورت‌حساب موقتاً ممکن نیست؛ کمی بعد دوباره تلاش کن."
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
        ? "ارسال صورت‌حساب ناموفق بود؛ مبلغی پرداخت نشده است. دوباره تلاش کن."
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
    const username = await getBotUsername();
    await tg("answerCallbackQuery", {
      callback_query_id: q.id,
      text: username
        ? `حمایت فقط در چت خصوصی انجام می‌شود: t.me/${username}?start=support`
        : "حمایت فقط در چت خصوصی GMIB انجام می‌شود.",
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
      await setPendingDonationAmount(userId, prefs, false);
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
        ? (fa ? "ثبت درخواست بازپرداخت موقتاً ممکن نیست." : "The refund request could not be recorded right now.")
        : data?.outcome === "requested" || data?.outcome === "already_requested"
          ? (fa
              ? "درخواست بررسی بازپرداخت ثبت شد. نتیجه همین‌جا در /paysupport دیده می‌شود."
              : "Your refund review request was recorded. Check /paysupport for its status.")
          : data?.outcome === "already_refunded"
            ? (fa ? "این پرداخت قبلاً بازپرداخت شده است." : "This payment was already refunded.")
            : data?.outcome === "too_old"
              ? (fa ? "مهلت ۳۰ روزه درخواست بازپرداخت این پرداخت گذشته است." : "The 30-day refund-request window for this payment has passed.")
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
        { text: lang === "fa" ? "⭐ حمایت" : "⭐ Support", callback_data: "dn:menu" },
        { text: lang === "fa" ? "⬅️ منوی اصلی" : "⬅️ Main menu", callback_data: "pv:menu" },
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
      ? "پرداختت از تلگرام رسیده ولی ثبتش نیاز به بررسی دارد؛ همین‌جا درخواست پشتیبانی را پیگیری کن."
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
            ? "مبلغ معتبر نیست. فقط یک عدد صحیح بین ۱ تا ۱۰٬۰۰۰ استارز بفرست."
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
      if (market) {
        await renderPrivateData({ chatId, userId, prefs, view: "news", market });
        return;
      }
    } else if (payload === "calendar") {
      await renderPrivateCalendar({ chatId, userId, prefs });
      return;
    } else if (payload.startsWith("markets_")) {
      const market = parsePrivateMarket(payload.slice("markets_".length));
      if (market) {
        await renderPrivateData({ chatId, userId, prefs, view: "market", market });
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
      await sendPrivateMessage(chatId, privateHelpText(prefs.language), privateBackKeyboard(prefs.language));
      return;
    case "price":
      if (command.invalid) {
        await renderPrivateMenu(chatId, prefs, undefined,
          prefs.language === "en"
            ? `I do not support “${command.invalid}” yet. Try BTC, ETH, EUR/USD, gold, or oil.`
            : `«${command.invalid}» را هنوز پشتیبانی نمی‌کنم. BTC، ETH، EUR/USD، طلا یا نفت را امتحان کن.`);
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
    case "news":
      if (command.invalid) {
        await renderPrivateMenu(chatId, prefs, undefined,
          prefs.language === "en" ? "Choose crypto, forex, gold, oil, or economy news." : "خبر کریپتو، فارکس، طلا، نفت یا اقتصاد را انتخاب کن.");
      } else {
        await renderPrivateData({
          chatId, userId, prefs, view: "news",
          market: command.market ?? prefs.favoriteMarket,
        });
      }
      return;
    case "calendar":
      await renderPrivateCalendar({ chatId, userId, prefs });
      return;
    case "markets":
      if (command.market) {
        await renderPrivateData({ chatId, userId, prefs, view: "market", market: command.market });
      } else {
        await renderPrivateMarketChoice(chatId, prefs, "market");
      }
      return;
    case "language":
      if (command.language) {
        prefs = { ...prefs, language: command.language };
        await savePrivatePreferences(userId, prefs);
        await renderPrivateMenu(chatId, prefs);
      } else {
        await sendPrivateMessage(
          chatId,
          prefs.language === "en" ? "🌐 Language and timezone" : "🌐 زبان و منطقه زمانی",
          privateLanguageKeyboard(prefs.language, prefs.timezone),
        );
      }
      return;
    case "timezone":
      if (command.timezone && isValidTimeZone(command.timezone)) {
        prefs = { ...prefs, timezone: command.timezone };
        await savePrivatePreferences(userId, prefs);
        await renderPrivateMenu(chatId, prefs, undefined,
          prefs.language === "en" ? `Timezone set to ${command.timezone}.` : `منطقه زمانی ${command.timezone} تنظیم شد.`);
      } else {
        await sendPrivateMessage(
          chatId,
          prefs.language === "en"
            ? "Send an IANA timezone, for example /timezone Asia/Tehran, or choose below."
            : "نام منطقه زمانی را بفرست، مثل /timezone Asia/Tehran، یا پایین انتخاب کن.",
          privateLanguageKeyboard(prefs.language, prefs.timezone),
        );
      }
      return;
    case "ask":
      if (command.question) {
        await renderPrivateAi({
          chatId, userId, prefs,
          task: "grounded_qa", question: command.question,
        });
      } else {
        await sendPrivateMessage(
          chatId,
          prefs.language === "en"
            ? "🤖 Ask about fresh market news, for example:\n<code>/ask Why is gold moving today?</code>\n\nI answer only from GMIB headlines and sources; no trading advice."
            : "🤖 درباره خبرهای تازه بازار بپرس؛ مثلاً:\n<code>/ask چرا امروز طلا حرکت کرده؟</code>\n\nفقط بر اساس خبر و منبع‌های GMIB جواب می‌دهم؛ توصیه معامله نمی‌دهم.",
          privateBackKeyboard(prefs.language),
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
      await setPendingDonationAmount(userId, prefs, false);
      await renderPrivateMenu(chatId, prefs, undefined,
        prefs.language === "fa" ? "لغو شد." : "Cancelled.");
      return;
    case "add":
    case "share":
      await renderPrivateMenu(chatId, prefs);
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
            ? "Use the buttons, send BTC/gold/EUR/USD, or ask with /ask."
            : "از دکمه‌ها استفاده کن، BTC/طلا/EUR/USD بفرست، یا با /ask سؤال بپرس.");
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
    const username = await getBotUsername();
    await tg("answerCallbackQuery", {
      callback_query_id: q.id,
      text: username
        ? `برای قیمت و خبر وارد چت خصوصی شو: t.me/${username}`
        : "برای قیمت و خبر وارد چت خصوصی GMIB شو.",
      show_alert: true,
    });
    return true;
  }
  let prefs = await loadPrivatePreferences({ from: q.from });
  const answer = async (text?: string) => {
    await tg("answerCallbackQuery", { callback_query_id: q.id, ...(text ? { text } : {}) });
  };
  await answer();

  switch (parsed.action) {
    case "menu":
    case "add":
    case "share":
      await renderPrivateMenu(callbackChat.id, prefs, messageId);
      return true;
    case "help":
      await sendPrivateMessage(callbackChat.id, privateHelpText(prefs.language), privateBackKeyboard(prefs.language), messageId);
      return true;
    case "ask":
      await sendPrivateMessage(
        callbackChat.id,
        prefs.language === "en"
          ? "🤖 Send your question with <code>/ask</code>, for example:\n<code>/ask Why is Bitcoin moving today?</code>"
          : "🤖 سؤالت را با <code>/ask</code> بفرست؛ مثلاً:\n<code>/ask چرا امروز بیت‌کوین حرکت کرده؟</code>",
        privateBackKeyboard(prefs.language),
        messageId,
      );
      return true;
    case "why":
      await renderPrivateAi({
        chatId: callbackChat.id, userId, prefs,
        task: "why_important", newsId: parsed.newsId, messageId,
      });
      return true;
    case "calendar":
      await renderPrivateCalendar({ chatId: callbackChat.id, userId, prefs, messageId });
      return true;
    case "language":
      await sendPrivateMessage(
        callbackChat.id,
        prefs.language === "en" ? "🌐 Language and timezone" : "🌐 زبان و منطقه زمانی",
        privateLanguageKeyboard(prefs.language, prefs.timezone),
        messageId,
      );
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
      await renderPrivateMenu(callbackChat.id, prefs, messageId,
        prefs.language === "en"
          ? `${PRIVATE_MARKET_LABELS[parsed.market].en} is now your favorite market.`
          : `${PRIVATE_MARKET_LABELS[parsed.market].fa} بازار محبوبت شد.`);
      return true;
    case "setlang":
      prefs = { ...prefs, language: parsed.language };
      await savePrivatePreferences(userId, prefs);
      await renderPrivateMenu(callbackChat.id, prefs, messageId);
      return true;
    case "settz":
      prefs = { ...prefs, timezone: parsed.timezone };
      await savePrivatePreferences(userId, prefs);
      await renderPrivateMenu(callbackChat.id, prefs, messageId,
        prefs.language === "en" ? `Timezone set to ${parsed.timezone}.` : `منطقه زمانی ${parsed.timezone} تنظیم شد.`);
      return true;
  }
}

async function handlePrivateSetup(msg: any, target: string): Promise<void> {
  const from = msg.from;
  if (!from) return;
  const channel = await resolveTelegramChat(target);
  if (!channel || !["channel", "group", "supergroup"].includes(channel.type)) {
    await tg("sendMessage", { chat_id: msg.chat.id, text: "گروه یا کانال پیدا نشد. نام کاربری عمومی یا شناسه عددی را بررسی کن." });
    return;
  }
  const member = await tg("getChatMember", { chat_id: channel.id, user_id: from.id });
  if (!isTelegramAdminStatus(member?.result?.status)) {
    await tg("sendMessage", { chat_id: msg.chat.id, text: "فقط سازنده یا مدیر همان گروه/کانال می‌تواند تنظیماتش را تغییر دهد." });
    return;
  }
  const me = await tg("getMe", {});
  const botMember = me?.result?.id
    ? await tg("getChatMember", { chat_id: channel.id, user_id: me.result.id })
    : null;
  if (!["administrator", "member"].includes(botMember?.result?.status)) {
    await tg("sendMessage", { chat_id: msg.chat.id, text: "اول GMIB را به گروه/کانال اضافه کن؛ برای کانال باید مدیر باشد." });
    return;
  }
  const row = await registerChat(channel, botMember.result.status);
  await renderOnboarding(msg.chat.id, row);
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
      await reply(args.lang === "en" ? "🤖 One moment…" : "🤖 یک لحظه…");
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
    : "🤖 هوش مصنوعی موقتاً در دسترس نیست؛ سهمیه‌ات مصرف نشد."));
}

async function sendGroupPrivateRedirect(
  chatId: number,
  lang: "fa" | "en",
  payload = "menu",
): Promise<void> {
  const username = await getBotUsername();
  const keyboard = username ? [[{
    text: lang === "en" ? "💬 Open GMIB privately" : "💬 چت خصوصی GMIB",
    url: `https://t.me/${username}?start=${payload}`,
  }]] : undefined;
  await tg("sendMessage", {
    chat_id: chatId,
    text: privateGroupRedirectText(lang),
    ...(keyboard ? { reply_markup: { inline_keyboard: keyboard } } : {}),
  });
}

async function handleCommand(msg: any): Promise<void> {
  const chat = msg.chat;
  if (!chat) return;
  const text: string = msg.text ?? "";
  if (chat.type === "private") {
    const channelClaim = parseChannelClaimCommand(text);
    const startPayload = /^\/start(?:@\w+)?\s+(\S+)$/i.exec(text.trim())?.[1];
    const setupMatch = /^\/setup(?:@\w+)?\s+(@[A-Za-z0-9_]{5,32}|-\d+)$/i.exec(text.trim());
    if (channelClaim) await handleChannelClaim(msg, channelClaim.code, channelClaim.target);
    else if (startPayload?.startsWith("setup_")) await handlePrivateSetup(msg, startPayload.slice("setup_".length));
    else if (setupMatch) await handlePrivateSetup(msg, setupMatch[1]);
    else if (parseClaimCommand(text) !== null) {
      await tg("sendMessage", { chat_id: chat.id, text: messages.fa.claimPrivate });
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
  const privateCommand = parsePrivateCommand(text);
  if (chat.type !== "channel" && ["/support", "/donate", "/paysupport", "/terms"].includes(command)) {
    const payload = command === "/paysupport" ? "paysupport"
      : command === "/terms" ? "terms" : "support";
    await sendGroupPrivateRedirect(chat.id, lang, payload);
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
    await sendGroupPrivateRedirect(chat.id, lang, payload);
    return;
  }
  if (chat.type !== "channel" && ["/start", "/help"].includes(command)) {
    const admin = !!from && await isAdmin(String(chat.id), from.id);
    if (!admin) {
      await sendGroupPrivateRedirect(chat.id, lang);
      return;
    }
  }
  const configCommands = ["/settings", "/report", "/language", "/markets", "/timezone"];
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
  if (command === "/start") {
    if (row?.onboarding_status === "pending" || row?.onboarding_status === "inferred") {
      await renderOnboarding(chat.id, row);
    } else {
      await tg("sendMessage", { chat_id: chat.id, text: t.start });
    }
  }
  else if (command === "/help") await tg("sendMessage", { chat_id: chat.id, text: t.help });
  else if (command === "/settings") {
    if (row?.onboarding_status === "pending" || row?.onboarding_status === "inferred") {
      await renderOnboarding(chat.id, row);
    } else {
      await renderSettings(chat.id, undefined, "main");
    }
  }
  else if (command === "/report") {
    if (!row || normalizeEnabledMarkets(row.enabled_markets).length === 0) {
      await tg("sendMessage", { chat_id: chat.id, text: t.reportNone });
      return;
    }
    await tg("sendMessage", { chat_id: chat.id, text: t.report });
    const response = await fetch(`${SUPABASE_URL}/functions/v1/worker-tick`, {
      method: "POST", headers: { "Content-Type": "application/json", "x-gmib-internal-secret": INTERNAL_SECRET },
      body: JSON.stringify({ chat_db_id: row.id, manual: true }),
    }).catch(() => null);
    if (response?.status === 429) {
      await tg("sendMessage", { chat_id: chat.id, text: t.reportRateLimited });
    } else if (!response || !response.ok) {
      await tg("sendMessage", { chat_id: chat.id, text: t.reportFailed });
    }
  } else if (command === "/timezone") {
    const arg = text.trim().split(/\s+/)[1];
    if (!arg) {
      await tg("sendMessage", { chat_id: chat.id, text: t.timezoneCurrent(row?.timezone ?? "Asia/Tehran") });
    } else if (!isValidTimeZone(arg) || !row) {
      await tg("sendMessage", { chat_id: chat.id, text: t.timezoneInvalid });
    } else {
      const { error } = await db.from("chats").update({ timezone: arg }).eq("id", row.id);
      await tg("sendMessage", { chat_id: chat.id, text: error ? t.timezoneInvalid : t.timezoneUpdated(arg) });
    }
  } else if (command === "/language") {
    const arg = text.trim().split(/\s+/)[1]?.toLowerCase();
    const newLang = arg === "en" ? "en" : arg === "fa" ? "fa" : null;
    if (newLang && row) {
      await db.from("chats").update({ language: newLang }).eq("id", row.id);
      await tg("sendMessage", { chat_id: chat.id, text: messages[newLang].language });
    } else await tg("sendMessage", { chat_id: chat.id, text: lang === "fa" ? t.languageCurrent : t.languageCurrent });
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
      await tg("sendMessage", { chat_id: chat.id, text: error ? "Could not save market settings." : t.marketsUpdated });
      return;
    }
    if (args.some((m) => !markets.includes(m as typeof markets[number]))) {
      await tg("sendMessage", { chat_id: chat.id, text: t.marketsInvalid }); return;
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
    await tg("sendMessage", { chat_id: chat.id, text: error ? "Could not save market settings." : t.marketsUpdated });
  }
}

function settingsKeyboard(lang: "fa" | "en", page = "main", chatId?: number, row?: any, links?: Awaited<ReturnType<typeof botLinks>>): any {
  const fa = lang === "fa";
  const main = [
    [{ text: fa ? "🌐 زبان" : "🌐 Language", callback_data: "gmib:language" }],
    [{ text: fa ? "📊 بازارها" : "📊 Markets", callback_data: "gmib:markets" }],
    [{ text: fa ? "📰 اخبار" : "📰 News", callback_data: "gmib:news" }],
    [{ text: fa ? "🕒 زمان‌بندی" : "🕒 Schedule", callback_data: "gmib:schedule" }],
    [{ text: fa ? "📋 وضعیت تنظیمات" : "📋 Settings status", callback_data: "gmib:status" }],
    [{ text: fa ? "🧭 راه‌اندازی بازارها" : "🧭 Market setup", callback_data: buildOnboardingCallback("menu", row?.chat_id ?? chatId ?? 0) }],
    [{ text: fa ? "⚙️ داشبورد" : "⚙️ Dashboard", url: DASHBOARD_URL }],
    ...(links ? [[
      { text: fa ? "➕ گروه" : "➕ Group", url: links.addToGroup },
      { text: fa ? "📣 کانال" : "📣 Channel", url: links.addToChannel },
      { text: fa ? "🔗 اشتراک" : "🔗 Share", url: links.share },
    ]] : []),
  ];
  if (page === "language") return [
    [{ text: (row?.language === "fa" ? "✅ " : "") + "فارسی", callback_data: "gmib:setlang:fa" }],
    [{ text: (row?.language === "en" ? "✅ " : "") + "English", callback_data: "gmib:setlang:en" }],
    [{ text: fa ? "⬅️ بازگشت" : "⬅️ Back", callback_data: "gmib:menu" }],
  ];
  if (page === "markets") {
    const enabled = Array.isArray(row?.enabled_markets) ? row.enabled_markets : [];
    return [
      ...markets.map(m => [{ text: (enabled.includes(m) ? "✅ " : "▫️ ") + marketNames[m][lang], callback_data: "gmib:togglemarket:" + m }]),
      [{ text: fa ? "⬅️ بازگشت" : "⬅️ Back", callback_data: "gmib:menu" }],
    ];
  }
  if (page === "news") {
    const alerts = normalizeAlertSettings(row?.alert_settings, row?.breaking_news_enabled !== false);
    return [
      [{ text: (row?.breaking_news_enabled !== false ? "✅ " : "▫️ ") + (fa ? "اخبار فوری مهم" : "Important breaking news"), callback_data: "gmib:togglebreaking" }],
      [{ text: (alerts.calendarEnabled ? "✅ " : "▫️ ") + (fa ? "هشدار تقویم اقتصادی" : "Economic calendar alerts"), callback_data: "gmib:togglecalendar" }],
      [{ text: (alerts.sharpMovesEnabled ? "✅ " : "▫️ ") + (fa ? "حرکت شدید بازار" : "Sharp market moves"), callback_data: "gmib:togglesharp" }],
      [{ text: (alerts.pinImportant ? "✅ " : "▫️ ") + (fa ? "پین هشدار مهم (اختیاری)" : "Pin critical alerts (opt-in)"), callback_data: "gmib:togglepin" }],
      [{ text: fa ? "⬅️ بازگشت" : "⬅️ Back", callback_data: "gmib:menu" }],
    ];
  }
  if (page === "schedule") {
    const enabled = Array.isArray(row?.enabled_markets) ? row.enabled_markets : [];
    const sched = row?._schedules ?? [];
    return [
      ...markets.map(m => {
        const rows = sched.filter((x: any) => x.report_type === m);
        const on = rows.some((x: any) => x.enabled) && enabled.includes(m);
        const times = rows.length
          ? [...rows].sort((a: any, b: any) => a.time_of_day.localeCompare(b.time_of_day)).map((x: any) => x.time_of_day).join(" و ")
          : "08:00 و 20:00";
        return [{ text: ((on ? "🟢 " : "⚪ ") + marketNames[m][lang] + " · " + times), callback_data: "gmib:toggleschedule:" + m }];
      }),
      [{ text: (fa ? "ℹ️ ساعت‌ها به وقت " : "ℹ️ Times in ") + (row?.timezone ?? "Asia/Tehran"), callback_data: "gmib:scheduleinfo" }],
      [{ text: fa ? "⬅️ بازگشت" : "⬅️ Back", callback_data: "gmib:menu" }],
    ];
  }
  return main;
}
async function loadChatSettings(chatId: number): Promise<any> {
  const { data: row } = await db.from("chats").select("*").eq("chat_id", chatId).maybeSingle();
  if (!row) return null;
  const { data: schedules } = await db.from("schedules").select("report_type,enabled,time_of_day").eq("chat_id", row.id);
  const { data: selections } = await db.from("chat_sources").select("source_id,enabled").eq("chat_id", row.id);
  return { ...row, _schedules: schedules ?? [], _selections: selections ?? [] };
}
async function renderSettings(chatId: number, messageId: number | undefined, page: string): Promise<void> {
  const row = await loadChatSettings(chatId);
  if (!row) return;
  const lang = row.language === "en" ? "en" : "fa";
  const fa = lang === "fa";
  const titles: Record<string,string> = {
    main: fa ? "⚙️ تنظیمات GMIB" : "⚙️ GMIB Settings",
    language: fa ? "🌐 انتخاب زبان گزارش‌ها" : "🌐 Report language",
    markets: fa ? "📊 بازارهای فعال این گروه" : "📊 Markets enabled for this group",
    news: fa ? "📰 تنظیمات اخبار" : "📰 News settings",
    schedule: fa ? "🕒 زمان‌بندی گزارش‌ها" : "🕒 Report schedule",
    status: fa ? "📋 وضعیت تنظیمات این گروه" : "📋 This group's settings",
  };
  let text = titles[page] ?? titles.main;
  if (page === "status" || page === "main") {
    const enabled = normalizeEnabledMarkets(row.enabled_markets);
    const names = enabled.map((m) => marketNames[m][lang]);
    const activeSchedules = (row._schedules ?? [])
      .filter((x: any) => x.enabled && enabled.includes(x.report_type))
      .sort((a: any, b: any) => a.time_of_day.localeCompare(b.time_of_day))
      .map((x: any) => `${marketNames[x.report_type]?.[lang] ?? x.report_type} ${x.time_of_day}`);
    const selections = row._selections ?? [];
    const sourceMode = selections.length === 0
      ? (fa ? "منابع پیش‌فرض GMIB" : "Default GMIB sources")
      : (fa ? `انتخاب اختصاصی (${selections.filter((x: any) => x.enabled).length} منبع فعال)` : `Explicit selection (${selections.filter((x: any) => x.enabled).length} active)`);
    text += "\n\n" + (fa ? "وضعیت گروه: " : "Chat: ") + (row.is_active === false ? (fa ? "غیرفعال" : "Inactive") : (fa ? "فعال" : "Active"));
    text += "\n" + (fa ? "زبان: " : "Language: ") + (lang === "fa" ? "فارسی" : "English");
    text += "\n" + (fa ? "منطقه زمانی: " : "Timezone: ") + (row.timezone ?? "Asia/Tehran");
    text += "\n" + (fa ? "بازارها: " : "Markets: ") + (names.length ? names.join(fa ? "، " : ", ") : (fa ? "هیچ‌کدام" : "None"));
    text += "\n" + (fa ? "گزارش‌های زمان‌بندی‌شده: " : "Scheduled reports: ") +
      (activeSchedules.length ? activeSchedules.join(fa ? "، " : ", ") : (fa ? "هیچ‌کدام" : "None"));
    text += "\n" + (fa ? "اخبار فوری: " : "Breaking news: ") + (row.breaking_news_enabled !== false ? (fa ? "روشن" : "On") : (fa ? "خاموش" : "Off"));
    const alertCfg = normalizeAlertSettings(row.alert_settings, row.breaking_news_enabled !== false);
    const onOff = (v: boolean) => v ? (fa ? "روشن" : "On") : (fa ? "خاموش" : "Off");
    text += "\n" + (fa ? "تقویم اقتصادی: " : "Calendar alerts: ") + onOff(alertCfg.calendarEnabled) +
      (fa ? " (فقط با ارائه‌دهنده قانونی فعال می‌شود)" : " (active only with a lawful provider)");
    text += "\n" + (fa ? "حرکت شدید: " : "Sharp moves: ") + onOff(alertCfg.sharpMovesEnabled) +
      " · BTC 3% · " + (fa ? "طلا" : "Gold") + " 1% · " + (fa ? "نفت" : "Oil") + " 2% / 1h";
    text += "\n" + (fa ? "پین هشدار مهم: " : "Pin critical alerts: ") + onOff(alertCfg.pinImportant);
    text += "\n" + (fa ? "ساعت سکوت: " : "Quiet hours: ") +
      (alertCfg.quietHoursEnabled ? `${alertCfg.quietStart}–${alertCfg.quietEnd}` : onOff(false));
    text += "\n" + (fa ? "منابع خبر: " : "News sources: ") + sourceMode;
    const choices = choicesFromChat(row.enabled_markets, row.asset_preferences);
    if (choices.length) {
      text += "\n" + (fa ? "انتخاب‌های اصلی: " : "Priority choices: ") +
        choices.map((choice) => `${ONBOARDING_CHOICE_LABELS[choice].square} ${ONBOARDING_CHOICE_LABELS[choice][lang]}`).join(fa ? "، " : ", ");
    }
    text += "\n" + (fa ? "راه‌اندازی: " : "Onboarding: ") + (row.onboarding_status ?? "legacy");
  }
  if (page === "scheduleinfo") {
    text = fa
      ? `ساعت گزارش‌ها به وقت منطقه زمانی گروه (${row.timezone ?? "Asia/Tehran"}) است. برای تغییر: /timezone Asia/Tehran\nگزارش فقط وقتی ارسال می‌شود که هم بازار و هم زمان‌بندی‌اش فعال باشند.`
      : `Report times use this group's timezone (${row.timezone ?? "Asia/Tehran"}). Change it with /timezone Asia/Tehran\nA report is sent only when both its market and schedule are enabled.`;
  }
  const links = await botLinks(lang);
  const markup = { inline_keyboard: settingsKeyboard(lang, page === "status" ? "main" : page, chatId, row, links) };
  const method = messageId ? "editMessageText" : "sendMessage";
  const payload: any = { chat_id: chatId, text, reply_markup: markup };
  if (messageId) payload.message_id = messageId;
  await tg(method, payload);
}

async function handleOnboardingCallback(q: any): Promise<boolean> {
  const parsed = parseOnboardingCallback(q.data);
  if (!parsed) return false;
  const callbackChat = q.message?.chat;
  const messageId = q.message?.message_id;
  const userId = q.from?.id;
  if (!callbackChat || !userId) return true;

  const member = await tg("getChatMember", { chat_id: parsed.targetChatId, user_id: userId });
  const authorization = authorizeOnboardingCallback({
    memberStatus: member?.result?.status,
    callbackChatId: callbackChat.id,
    callbackChatType: callbackChat.type,
    targetChatId: parsed.targetChatId,
  });
  if (!authorization.allowed) {
    const username = await getBotUsername();
    await tg("answerCallbackQuery", {
      callback_query_id: q.id,
      text: username
        ? `فقط مدیر این گروه/کانال می‌تواند تنظیمات را تغییر دهد. برای افزودن GMIB به گروه خودت: t.me/${username}`
        : "فقط مدیر این گروه/کانال می‌تواند تنظیمات را تغییر دهد.",
      show_alert: true,
    });
    return true;
  }

  // Telegram may retry a callback query; de-duplicate by query id so a
  // toggle is never applied twice for one tap.
  const dedupeKey = `callback:${q.id}`;
  const { data: existingRow } = await db.from("chats").select("*")
    .eq("chat_id", Number(parsed.targetChatId)).maybeSingle();
  if (!existingRow) {
    await tg("answerCallbackQuery", { callback_query_id: q.id, text: "این گروه/کانال هنوز ثبت نشده است.", show_alert: true });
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
        const zones = ["Asia/Tehran", "UTC", "Europe/London", "America/New_York", "Asia/Dubai"];
        await tg("editMessageText", {
          chat_id: callbackChat.id,
          message_id: messageId,
          text: lang === "en"
            ? `🕒 Choose a timezone, or send /timezone IANA_NAME in the group.\nCurrent: ${row.timezone ?? "Asia/Tehran"}`
            : `🕒 منطقه زمانی را انتخاب کن، یا در گروه بفرست: /timezone Asia/Tehran\nفعلی: ${row.timezone ?? "Asia/Tehran"}`,
          reply_markup: {
            inline_keyboard: [
              ...zones.map((zone) => [{
                text: `${row.timezone === zone ? "✅ " : ""}${zone}`,
                callback_data: buildOnboardingCallback("timezone", row.chat_id, zone),
              }]),
              [{ text: lang === "en" ? "⬅️ Back" : "⬅️ بازگشت", callback_data: buildOnboardingCallback("menu", row.chat_id) }],
            ],
          },
        });
        await answer();
        return true;
      }
      if (!parsed.value || !isValidTimeZone(parsed.value)) {
        await answer(lang === "en" ? "Invalid timezone." : "منطقه زمانی معتبر نیست.");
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
      await answer(lang === "en" ? "Reports are on: 08:00 and 20:00." : "گزارش‌ها روشن شد: ۰۸:۰۰ و ۲۰:۰۰.");
    } else if (parsed.action === "finish") {
      if (choicesFromChat(row.enabled_markets, row.asset_preferences).length === 0 &&
          normalizeEnabledMarkets(row.enabled_markets).length === 0) {
        await answer(lang === "en" ? "Choose at least one market." : "حداقل یک بازار انتخاب کن.");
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
      await answer(lang === "en" ? "Reports are on: 08:00 and 20:00." : "گزارش‌ها روشن شد: ۰۸:۰۰ و ۲۰:۰۰.");
    } else if (parsed.action === "disable") {
      const patch: Record<string, unknown> = { is_active: false };
      if (row.onboarding_status !== "legacy") patch.onboarding_status = "disabled";
      const { data: updated, error } = await db.from("chats").update(patch).eq("id", row.id).select("*").maybeSingle();
      if (error) throw error;
      row = updated ?? { ...row, ...patch };
      await disableSchedulesForMarkets(row.id, [...markets]);
      await answer(lang === "en" ? "Reports are off." : "گزارش‌ها خاموش شد.");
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
      if (!enabled.length || row.is_active === false) {
        await answer(lang === "en" ? "Choose a market and start reports first." : "اول بازار را انتخاب و گزارش‌ها را شروع کن.");
        return true;
      }
      await answer(lang === "en" ? "Preparing a test report…" : "گزارش آزمایشی در حال آماده‌شدن است…");
      const response = await fetch(`${SUPABASE_URL}/functions/v1/worker-tick`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-gmib-internal-secret": INTERNAL_SECRET },
        body: JSON.stringify({ chat_db_id: row.id, manual: true, report_type: enabled[0] }),
      }).catch(() => null);
      await tg("sendMessage", {
        chat_id: callbackChat.id,
        text: response?.status === 429
          ? (lang === "en" ? "A test report was sent recently. Wait a few minutes." : "به‌تازگی گزارش آزمایشی ارسال شده؛ چند دقیقه صبر کن.")
          : response?.ok
            ? (lang === "en" ? "✅ Test report sent." : "✅ گزارش آزمایشی ارسال شد.")
            : (lang === "en" ? "Test report failed. Try again later." : "ارسال گزارش آزمایشی ناموفق بود؛ بعداً تلاش کن."),
      });
      return true;
    } else if (parsed.action === "help") {
      await answer(lang === "en" ? "Only admins can change setup." : "فقط مدیرها می‌توانند تنظیمات را تغییر دهند.");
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
    await answer(lang === "en" ? "Could not save. Try again." : "ذخیره نشد؛ دوباره تلاش کن.");
    return true;
  }
}

async function handleSettingsCallback(q: any): Promise<void> {
  const chatId = q.message?.chat?.id;
  const messageId = q.message?.message_id;
  const userId = q.from?.id;
  if (!chatId || !userId) return;
  if (!(await isAdmin(String(chatId), userId))) {
    const username = await getBotUsername();
    await tg("answerCallbackQuery", {
      callback_query_id: q.id,
      text: username ? `فقط مدیران گروه مجازند. برای گروه خودت: t.me/${username}` : "فقط مدیران گروه مجازند.",
      show_alert: true,
    });
    return;
  }
  const action = String(q.data ?? "").split(":");
  const row = await loadChatSettings(chatId);
  if (!row) {
    await tg("answerCallbackQuery", { callback_query_id: q.id, text: "گروه ثبت نشده است.", show_alert: true });
    return;
  }
  const page = action[1] ?? "menu";
  if (page === "setlang" && (action[2] === "fa" || action[2] === "en")) {
    await db.from("chats").update({ language: action[2] }).eq("id", row.id);
    await renderSettings(chatId, messageId, "main");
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
      await db.from("schedules").update({ enabled: false })
        .eq("chat_id", row.id).eq("report_type", action[2]);
    }
    await renderSettings(chatId, messageId, "markets");
  } else if (page === "togglebreaking") {
    await db.from("chats").update({ breaking_news_enabled: row.breaking_news_enabled === false }).eq("id", row.id);
    await renderSettings(chatId, messageId, "news");
  } else if (["togglecalendar", "togglesharp", "togglepin"].includes(page)) {
    const cfg = normalizeAlertSettings(row.alert_settings, row.breaking_news_enabled !== false);
    if (page === "togglecalendar") cfg.calendarEnabled = !cfg.calendarEnabled;
    if (page === "togglesharp") cfg.sharpMovesEnabled = !cfg.sharpMovesEnabled;
    if (page === "togglepin") cfg.pinImportant = !cfg.pinImportant;
    await db.from("chats").update({ alert_settings: alertSettingsToJson(cfg) }).eq("id", row.id);
    await renderSettings(chatId, messageId, "news");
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
  } else if (page === "scheduleinfo") {
    await renderSettings(chatId, messageId, "scheduleinfo");
  } else {
    await renderSettings(chatId, messageId, page === "menu" ? "main" : page);
  }
  await tg("answerCallbackQuery", { callback_query_id: q.id });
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
            await sendChannelSetupDm(row, u.from?.id);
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
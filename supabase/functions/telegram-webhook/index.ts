import { createClient } from "npm:@supabase/supabase-js@2.58.0";
import { hashClaimCode, parseClaimCommand } from "../_shared/claim-code.ts";
import { isValidTimeZone, MARKETS, MARKET_LABELS, normalizeEnabledMarkets } from "../_shared/chat-settings.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SECRET_KEYS_RAW = Deno.env.get("SUPABASE_SECRET_KEYS") ?? "";
let SECRET_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
try { if (SECRET_KEYS_RAW) SECRET_KEY = JSON.parse(SECRET_KEYS_RAW)["default"] ?? SECRET_KEY; } catch {}
if (!SECRET_KEY) throw new Error("Supabase server secret key is not configured");
const TELEGRAM_TOKEN = Deno.env.get("TELEGRAM_BOT_TOKEN") ?? "";
const WEBHOOK_SECRET = Deno.env.get("TELEGRAM_WEBHOOK_SECRET") ?? "";
const INTERNAL_SECRET = Deno.env.get("GMIB_INTERNAL_SECRET") ?? "";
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
const markets = MARKETS;
const marketNames: Record<string, { fa: string; en: string }> = MARKET_LABELS;
const messages = {
  fa: {
    start: "سلام! من GMIB هستم، ربات اطلاعات بازار.\n\nمن را به گروه یا کانال خود اضافه کنید و از دستور /settings برای پیکربندی استفاده کنید.",
    help: "دستورات:\n/start — شروع\n/settings — تنظیمات این گروه\n/report — دریافت فوری گزارش\n/language — تغییر زبان\n/timezone — منطقه زمانی گزارش‌ها\n/markets — نمایش و انتخاب بازارها\n/claim CODE — اتصال گروه به حساب داشبورد",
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
    help: "Commands:\n/start — start\n/settings — settings for this chat\n/report — get a report now\n/language — change language\n/timezone — report timezone\n/markets — view and select markets\n/claim CODE — connect this group to your dashboard account",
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
async function registerChat(chat: any): Promise<void> {
  const { data: existing } = await db.from("chats").select("id").eq("chat_id", chat.id).maybeSingle();
  if (existing) return;
  await db.from("chats").insert({ chat_id: chat.id, title: chat.title ?? chat.username ?? String(chat.id), type: chat.type });
  await db.from("system_logs").insert({ scope: "telegram", level: "info", message: `Chat registered: ${chat.title ?? chat.id}` });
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

async function handleCommand(msg: any): Promise<void> {
  const chat = msg.chat;
  if (!chat) return;
  const text: string = msg.text ?? "";
  if (chat.type === "private") {
    if (text.startsWith("/start")) await tg("sendMessage", { chat_id: chat.id, text: "سلام! به GMIB خوش آمدید. 🌍\n\nبرای استفاده در گروه، من را به گروه اضافه کنید.\n\n/help — راهنما" });
    else if (text.startsWith("/help")) await tg("sendMessage", { chat_id: chat.id, text: "دستورات GMIB:\n/start — شروع\n/help — راهنما\nبرای تنظیمات و گزارش‌ها، ربات را به یک گروه اضافه کنید." });
    else if (parseClaimCommand(text) !== null) await tg("sendMessage", { chat_id: chat.id, text: messages.fa.claimPrivate });
    return;
  }
  await registerChat(chat);
  const { data: row } = await db.from("chats").select("id, language, enabled_markets, timezone, is_active").eq("chat_id", chat.id).maybeSingle();
  const lang = row?.language === "en" ? "en" : "fa";
  const t = messages[lang];
  const from = msg.from;
  const command = text.split(/\s+/)[0].replace(/@\w+$/, "").toLowerCase();
  const claim = parseClaimCommand(text);
  if (claim !== null) {
    if (chat.type !== "channel") await handleClaim(msg, row, lang, claim);
    return;
  }
  const configCommands = ["/settings", "/report", "/language", "/markets", "/timezone"];
  if (chat.type === "channel" && configCommands.includes(command)) return;
  if (configCommands.includes(command) && (!from || !(await isAdmin(String(chat.id), from.id)))) {
    await tg("sendMessage", { chat_id: chat.id, text: t.notAdmin }); return;
  }
  if (command === "/start") await tg("sendMessage", { chat_id: chat.id, text: t.start });
  else if (command === "/help") await tg("sendMessage", { chat_id: chat.id, text: t.help });
  else if (command === "/settings") await renderSettings(chat.id, undefined, "main");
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
      const { error } = await db.from("chats").update({ enabled_markets: [] }).eq("id", row.id);
      await tg("sendMessage", { chat_id: chat.id, text: error ? "Could not save market settings." : t.marketsUpdated });
      return;
    }
    if (args.some((m) => !markets.includes(m as typeof markets[number]))) {
      await tg("sendMessage", { chat_id: chat.id, text: t.marketsInvalid }); return;
    }
    const { error } = await db.from("chats").update({ enabled_markets: [...new Set(args)] }).eq("id", row.id);
    await tg("sendMessage", { chat_id: chat.id, text: error ? "Could not save market settings." : t.marketsUpdated });
  }
}

function settingsKeyboard(lang: "fa" | "en", page = "main", chatId?: number, row?: any): any {
  const fa = lang === "fa";
  const main = [
    [{ text: fa ? "🌐 زبان" : "🌐 Language", callback_data: "gmib:language" }],
    [{ text: fa ? "📊 بازارها" : "📊 Markets", callback_data: "gmib:markets" }],
    [{ text: fa ? "📰 اخبار" : "📰 News", callback_data: "gmib:news" }],
    [{ text: fa ? "🕒 زمان‌بندی" : "🕒 Schedule", callback_data: "gmib:schedule" }],
    [{ text: fa ? "📋 وضعیت تنظیمات" : "📋 Settings status", callback_data: "gmib:status" }],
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
  if (page === "news") return [
    [{ text: (row?.breaking_news_enabled !== false ? "✅ " : "▫️ ") + (fa ? "اخبار فوری" : "Breaking news"), callback_data: "gmib:togglebreaking" }],
    [{ text: fa ? "⬅️ بازگشت" : "⬅️ Back", callback_data: "gmib:menu" }],
  ];
  if (page === "schedule") {
    const enabled = Array.isArray(row?.enabled_markets) ? row.enabled_markets : [];
    const sched = row?._schedules ?? [];
    return [
      ...markets.map(m => {
        const s = sched.find((x: any) => x.report_type === m);
        const on = s?.enabled && enabled.includes(m);
        return [{ text: ((on ? "🟢 " : "⚪ ") + marketNames[m][lang] + " · " + (s?.time_of_day ?? "07:30")), callback_data: "gmib:toggleschedule:" + m }];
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
    text += "\n" + (fa ? "منابع خبر: " : "News sources: ") + sourceMode;
  }
  if (page === "scheduleinfo") {
    text = fa
      ? `ساعت گزارش‌ها به وقت منطقه زمانی گروه (${row.timezone ?? "Asia/Tehran"}) است. برای تغییر: /timezone Asia/Tehran\nگزارش فقط وقتی ارسال می‌شود که هم بازار و هم زمان‌بندی‌اش فعال باشند.`
      : `Report times use this group's timezone (${row.timezone ?? "Asia/Tehran"}). Change it with /timezone Asia/Tehran\nA report is sent only when both its market and schedule are enabled.`;
  }
  const markup = { inline_keyboard: settingsKeyboard(lang, page === "status" ? "main" : page, chatId, row) };
  const method = messageId ? "editMessageText" : "sendMessage";
  const payload: any = { chat_id: chatId, text, reply_markup: markup };
  if (messageId) payload.message_id = messageId;
  await tg(method, payload);
}
async function handleSettingsCallback(q: any): Promise<void> {
  const chatId = q.message?.chat?.id;
  const messageId = q.message?.message_id;
  const userId = q.from?.id;
  if (!chatId || !userId) return;
  if (!(await isAdmin(String(chatId), userId))) {
    await tg("answerCallbackQuery", { callback_query_id: q.id, text: "فقط مدیران گروه مجازند.", show_alert: true });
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
    await db.from("chats").update({ enabled_markets: next }).eq("id", row.id);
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
  } else if (page === "toggleschedule" && markets.includes(action[2] as any)) {
    const market = action[2];
    const current = row._schedules.find((s: any) => s.report_type === market);
    const enabled = !(current?.enabled && normalizeEnabledMarkets(row.enabled_markets).includes(market as any));
    if (enabled && !normalizeEnabledMarkets(row.enabled_markets).includes(market as any)) {
      await db.from("chats").update({
        enabled_markets: [...normalizeEnabledMarkets(row.enabled_markets), market],
      }).eq("id", row.id);
    }
    await db.from("schedules").upsert({
      chat_id: row.id, report_type: market, enabled,
      time_of_day: current?.time_of_day ?? "07:30",
    }, { onConflict: "chat_id,report_type" });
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
    if (update.callback_query) { await handleSettingsCallback(update.callback_query); return new Response(JSON.stringify({ ok: true }), { headers: { "Content-Type": "application/json" } }); }
    const message = update.message ?? update.channel_post;
    if (message) await handleCommand(message);
    if (update.my_chat_member) {
      const u = update.my_chat_member, status = u.new_chat_member?.status;
      if (["member", "administrator"].includes(status) && u.chat) await registerChat(u.chat);
    }
    return new Response(JSON.stringify({ ok: true }), { headers: { "Content-Type": "application/json" } });
  } catch (err) {
    await db.from("system_logs").insert({ scope: "telegram-webhook", level: "error", message: String(err) });
    return new Response(JSON.stringify({ error: "internal" }), { status: 500, headers: { "Content-Type": "application/json" } });
  }
});
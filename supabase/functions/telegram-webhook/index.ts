// GMIB edge function: telegram-webhook v1
import { createClient } from "npm:@supabase/supabase-js@2.58.0";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Client-Info, Apikey",
};

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const TELEGRAM_TOKEN = Deno.env.get("TELEGRAM_BOT_TOKEN") ?? "";

const db = createClient(SUPABASE_URL, SERVICE_ROLE);

async function tg(method: string, payload: unknown): Promise<any> {
  if (!TELEGRAM_TOKEN) return { ok: false, description: "no token" };
  const res = await fetch(`https://api.telegram.org/bot${TELEGRAM_TOKEN}/${method}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  return res.json();
}

type Msg = Record<string, string>;

const MSG: Record<"fa" | "en", Msg> = {
  fa: {
    start: "سلام! من GMIB هستم، ربات اطلاعات بازار.\n\nمن را به گروه یا کانال خود اضافه کنید و از دستور /settings برای پیکربندی استفاده کنید.",
    help: "دستورات:\n/start — شروع\n/settings — تنظیمات این گروه\n/report — دریافت فوری گزارش\n/language — تغییر زبان\n/markets — بازارهای فعال",
    settings: (c: string) => `تنظیمات «${c}»`,
    report: "در حال تهیه گزارش...",
    language: "زبان تنظیم شد.",
    markets: "بازارهای فعال به‌روزرسانی شد.",
    notAdmin: "فقط مدیران می‌توانند این کار را انجام دهند.",
    noReport: "هنوز بازاری فعال نشده است. از /markets استفاده کنید.",
  },
  en: {
    start: "Hello! I am GMIB, the market intelligence bot.\n\nAdd me to your group or channel and use /settings to configure.",
    help: "Commands:\n/start — start\n/settings — settings for this chat\n/report — get a report now\n/language — change language\n/markets — enabled markets",
    settings: (c: string) => `Settings for "${c}"`,
    report: "Preparing report...",
    language: "Language updated.",
    markets: "Enabled markets updated.",
    notAdmin: "Only administrators can do this.",
    noReport: "No market is enabled yet. Use /markets.",
  },
};

function pick(l: string): Msg {
  return MSG[(l === "en" ? "en" : "fa") as "fa" | "en"];
}

async function isAdmin(telegramChatId: string, userId: number): Promise<boolean> {
  const r = await tg("getChatMember", { chat_id: telegramChatId, user_id: userId });
  return r?.ok && ["creator", "administrator"].includes(r.result?.status);
}

async function registerChat(chat: any): Promise<void> {
  const { data: existing } = await db
    .from("chats")
    .select("id, language")
    .eq("chat_id", chat.id)
    .maybeSingle();
  if (existing) return;
  await db.from("chats").insert({
    chat_id: chat.id,
    title: chat.title ?? chat.username ?? String(chat.id),
    type: chat.type,
  });
  await db.from("system_logs").insert({
    scope: "telegram",
    level: "info",
    message: `Chat registered: ${chat.title ?? chat.id}`,
  });
}

async function handleCommand(msg: any): Promise<void> {
  const chat = msg.chat;
  if (!chat || chat.type === "private") return;
  await registerChat(chat);

  const { data: row } = await db
    .from("chats")
    .select("id, language")
    .eq("chat_id", chat.id)
    .maybeSingle();
  const lang = (row?.language === "en" ? "en" : "fa") as "fa" | "en";
  const t = pick(lang);
  const text: string = msg.text ?? "";
  const from = msg.from;

  // Commands that change config require Telegram admin rights
  const configCommands = ["/settings", "/report", "/language", "/markets"];
  const isConfigCmd = configCommands.some((c) => text.startsWith(c));
  if (isConfigCmd && from && !(await isAdmin(String(chat.id), from.id))) {
    await tg("sendMessage", { chat_id: chat.id, text: t.notAdmin });
    return;
  }

  if (text.startsWith("/start")) {
    await tg("sendMessage", { chat_id: chat.id, text: t.start });
  } else if (text.startsWith("/help")) {
    await tg("sendMessage", { chat_id: chat.id, text: t.help });
  } else if (text.startsWith("/settings")) {
    await tg("sendMessage", { chat_id: chat.id, text: t.settings(chat.title ?? "") });
  } else if (text.startsWith("/report")) {
    await tg("sendMessage", { chat_id: chat.id, text: t.report });
    await fetch(`${SUPABASE_URL}/functions/v1/worker-tick`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${SERVICE_ROLE}`,
      },
      body: JSON.stringify({ chat_db_id: row?.id, manual: true }),
    });
  } else if (text.startsWith("/language")) {
    const newLang = text.includes("en") ? "en" : text.includes("fa") ? "fa" : null;
    if (newLang && row) {
      await db.from("chats").update({ language: newLang }).eq("id", row.id);
      await tg("sendMessage", { chat_id: chat.id, text: pick(newLang).language });
    } else {
      await tg("sendMessage", {
        chat_id: chat.id,
        text: lang === "fa" ? "زبان فعلی: فارسی. برای تغییر: /language en" : "Current: English. To switch: /language fa",
      });
    }
  } else if (text.startsWith("/markets")) {
    const m = text.replace("/markets", "").trim();
    const valid = ["crypto", "forex", "stocks", "iranian", "economy", "commodities"];
    if (m && row) {
      const enabled = m.split(/[\s,]+/).filter((x) => valid.includes(x));
      await db.from("chats").update({ enabled_markets: enabled }).eq("id", row.id);
      await tg("sendMessage", { chat_id: chat.id, text: t.markets });
    } else {
      const { data: c } = await db.from("chats").select("enabled_markets").eq("chat_id", chat.id).maybeSingle();
      const list = c?.enabled_markets?.length ? (c.enabled_markets as string[]).join(", ") : t.noReport;
      await tg("sendMessage", { chat_id: chat.id, text: `${t.markets}\n${list}` });
    }
  }
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 200, headers: corsHeaders });
  try {
    const update = await req.json();
    if (update.message) await handleCommand(update.message);
    return new Response(JSON.stringify({ ok: true }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (err) {
    await db.from("system_logs").insert({
      scope: "telegram-webhook",
      level: "error",
      message: String(err?.message ?? err),
    });
    return new Response(JSON.stringify({ error: "internal" }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});

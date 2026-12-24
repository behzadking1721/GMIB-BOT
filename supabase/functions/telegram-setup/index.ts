// GMIB Telegram webhook setup endpoint
// Protected by GMIB_INTERNAL_SECRET. Never expose this secret to Telegram or clients.
const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const TELEGRAM_TOKEN = Deno.env.get("TELEGRAM_BOT_TOKEN") ?? "";
const TELEGRAM_WEBHOOK_SECRET = Deno.env.get("TELEGRAM_WEBHOOK_SECRET") ?? "";
const INTERNAL_SECRET = Deno.env.get("GMIB_INTERNAL_SECRET") ?? "";

const ALLOWED_UPDATES = [
  "message",
  "channel_post",
  "my_chat_member",
  "callback_query",
  // Required for Telegram Stars: without this update type Telegram will not
  // deliver pre-checkout queries to the webhook and payments cannot complete.
  "pre_checkout_query",
] as const;

const COMMANDS_FA = [
  { command: "start", description: "منوی اصلی GMIB" },
  { command: "price", description: "قیمت بازار" },
  { command: "news", description: "مهم‌ترین خبرها" },
  { command: "calendar", description: "تقویم اقتصادی رسمی" },
  { command: "ask", description: "از GMIB درباره خبرها بپرس" },
  { command: "markets", description: "انتخاب بازار" },
  { command: "support", description: "حمایت داوطلبانه از GMIB" },
  { command: "paysupport", description: "پشتیبانی پرداخت و بازپرداخت" },
  { command: "terms", description: "شرایط حمایت" },
  { command: "language", description: "زبان و منطقه زمانی" },
  { command: "help", description: "راهنما" },
] as const;

const COMMANDS_EN = [
  { command: "start", description: "GMIB main menu" },
  { command: "price", description: "Market prices" },
  { command: "news", description: "Top headlines" },
  { command: "calendar", description: "Official economic calendar" },
  { command: "ask", description: "Ask GMIB about the news" },
  { command: "markets", description: "Choose a market" },
  { command: "support", description: "Support GMIB voluntarily" },
  { command: "paysupport", description: "Payment help and refunds" },
  { command: "terms", description: "Support terms" },
  { command: "language", description: "Language and timezone" },
  { command: "help", description: "Help" },
] as const;

function safeSecretEqual(provided: string, expected: string): boolean {
  if (!provided || !expected) return false;
  const a = new TextEncoder().encode(provided);
  const b = new TextEncoder().encode(expected);
  let diff = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  return diff === 0;
}

// Telegram accepts only A-Z, a-z, 0-9, "_" and "-" in secret_token.
// Derive a deterministic URL-safe value when the stored random secret is standard Base64.
async function telegramHeaderSecret(raw: string): Promise<string> {
  if (/^[A-Za-z0-9_-]{1,256}$/.test(raw)) return raw;
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(raw));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

async function telegramApi(method: string, body: Record<string, unknown>) {
  const response = await fetch(`https://api.telegram.org/bot${TELEGRAM_TOKEN}/${method}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const result = await response.json().catch(() => null);
  return { response, result };
}

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") return new Response("Method Not Allowed", { status: 405 });
  const provided = req.headers.get("x-gmib-internal-secret") ?? "";
  if (!safeSecretEqual(provided, INTERNAL_SECRET)) {
    return Response.json({ error: "unauthorized" }, { status: 401 });
  }
  if (!SUPABASE_URL || !TELEGRAM_TOKEN || !TELEGRAM_WEBHOOK_SECRET || !INTERNAL_SECRET) {
    return Response.json({ error: "required_secret_missing" }, { status: 503 });
  }

  const webhookUrl = `${SUPABASE_URL}/functions/v1/telegram-webhook`;
  const secretToken = await telegramHeaderSecret(TELEGRAM_WEBHOOK_SECRET);
  const webhook = await telegramApi("setWebhook", {
    url: webhookUrl,
    secret_token: secretToken,
    allowed_updates: [...ALLOWED_UPDATES],
    drop_pending_updates: false,
  });
  if (!webhook.response.ok || !webhook.result?.ok) {
    return Response.json(
      { ok: false, telegram_error: webhook.result?.description ?? "setWebhook_failed" },
      { status: 502 },
    );
  }

  const commandsFa = await telegramApi("setMyCommands", { commands: [...COMMANDS_FA] });
  const commandsEn = await telegramApi("setMyCommands", {
    commands: [...COMMANDS_EN],
    language_code: "en",
  });
  const commandsConfigured = Boolean(
    commandsFa.response.ok && commandsFa.result?.ok &&
      commandsEn.response.ok && commandsEn.result?.ok,
  );

  const info = await telegramApi("getWebhookInfo", {});
  const webhookInfo = info.result?.result ?? {};
  return Response.json({
    ok: true,
    webhook_configured: true,
    allowed_updates: webhookInfo.allowed_updates ?? [...ALLOWED_UPDATES],
    pending_update_count: webhookInfo.pending_update_count ?? null,
    commands_configured: commandsConfigured,
  });
});

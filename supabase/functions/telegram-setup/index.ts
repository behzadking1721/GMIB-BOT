// GMIB Telegram webhook setup endpoint
// Protected by GMIB_INTERNAL_SECRET. Never expose this secret to Telegram or clients.
const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const TELEGRAM_TOKEN = Deno.env.get("TELEGRAM_BOT_TOKEN") ?? "";
const TELEGRAM_WEBHOOK_SECRET = Deno.env.get("TELEGRAM_WEBHOOK_SECRET") ?? "";
const INTERNAL_SECRET = Deno.env.get("GMIB_INTERNAL_SECRET") ?? "";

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
  const response = await fetch(`https://api.telegram.org/bot${TELEGRAM_TOKEN}/setWebhook`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      url: webhookUrl,
      secret_token: secretToken,
      allowed_updates: ["message", "channel_post", "my_chat_member", "callback_query"],
      drop_pending_updates: false
    })
  });
  const result = await response.json();
  if (!response.ok || !result?.ok) {
    return Response.json({ ok: false, telegram_error: result?.description ?? "setWebhook_failed" }, { status: 502 });
  }

  return Response.json({
    ok: true,
    webhook_configured: true,
    allowed_updates: ["message", "channel_post", "my_chat_member", "callback_query"]
  });
});

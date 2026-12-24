// Pure Telegram-first onboarding logic shared by telegram-webhook,
// worker-tick, the dashboard, and unit tests. No Deno/Supabase imports.
//
// Product rules encoded here:
// - Priority choices are crypto, forex, gold, and oil. Gold/oil both use
//   the existing commodities report type, distinguished by asset prefs.
// - A new chat starts pending. Existing chats are legacy and are never
//   silently moved into onboarding or given new default schedules.
// - Title inference only auto-enables after the timeout when it is
//   confident; ambiguous titles stay pending for an admin decision.

// Keep this module import-free like chat-settings.ts so the Next.js
// dashboard can import it while Deno functions use the same file.
export type Market = "crypto" | "forex" | "stocks" | "iranian" | "economy" | "commodities";
const MARKET_ORDER: Market[] = ["crypto", "forex", "stocks", "iranian", "economy", "commodities"];
function normalizeEnabledMarkets(value: unknown): Market[] {
  if (!Array.isArray(value)) return [];
  const present = new Set(value.filter((item): item is Market =>
    typeof item === "string" && MARKET_ORDER.includes(item as Market)));
  return MARKET_ORDER.filter((market) => present.has(market));
}

export const ONBOARDING_CHOICES = ["crypto", "forex", "gold", "oil"] as const;
export type OnboardingChoice = (typeof ONBOARDING_CHOICES)[number];
export type CommodityAsset = "gold" | "oil";
export type OnboardingStatus = "legacy" | "pending" | "inferred" | "completed" | "disabled";
export type OnboardingEvent =
  | "finish"
  | "confirm-inference"
  | "infer-timeout"
  | "change"
  | "disable"
  | "ambiguous-timeout";

export const DEFAULT_REPORT_TIMES = ["08:00", "20:00"] as const;
export const ONBOARDING_TIMEOUT_MS = 24 * 60 * 60 * 1000;
export const DEFAULT_DASHBOARD_URL =
  "https://gmib-bot.behzad-mi63.workers.dev/dashboard/chats";

export const ONBOARDING_CHOICE_LABELS: Record<
  OnboardingChoice,
  { fa: string; en: string; square: string; icon: string }
> = {
  crypto: { fa: "کریپتو", en: "Crypto", square: "🟧", icon: "₿" },
  forex: { fa: "فارکس", en: "Forex", square: "🟦", icon: "💱" },
  gold: { fa: "طلا", en: "Gold", square: "🟨", icon: "🥇" },
  oil: { fa: "نفت", en: "Oil", square: "🟫", icon: "🛢️" },
};

export function isOnboardingChoice(value: unknown): value is OnboardingChoice {
  return typeof value === "string" &&
    (ONBOARDING_CHOICES as readonly string[]).includes(value);
}

export function normalizeCommodityAssets(value: unknown): CommodityAsset[] {
  const raw = value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>).commodities
    : value;
  if (!Array.isArray(raw)) return [];
  const present = new Set(raw.filter((v): v is CommodityAsset => v === "gold" || v === "oil"));
  return (["gold", "oil"] as CommodityAsset[]).filter((asset) => present.has(asset));
}

/**
 * Choices represented by stored chat settings. A legacy commodities chat
 * with no asset preference means the historical combined report, so both
 * gold and oil appear selected until an admin narrows it.
 */
export function choicesFromChat(
  enabledMarkets: unknown,
  assetPreferences: unknown,
): OnboardingChoice[] {
  const markets = normalizeEnabledMarkets(enabledMarkets);
  const assets = normalizeCommodityAssets(assetPreferences);
  const choices: OnboardingChoice[] = [];
  if (markets.includes("crypto")) choices.push("crypto");
  if (markets.includes("forex")) choices.push("forex");
  if (markets.includes("commodities")) {
    if (assets.length === 0 || assets.includes("gold")) choices.push("gold");
    if (assets.length === 0 || assets.includes("oil")) choices.push("oil");
  }
  return choices;
}

export interface ChoiceSettings {
  choices: OnboardingChoice[];
  enabledMarkets: Market[];
  assetPreferences: { commodities: CommodityAsset[] };
}

export function settingsFromChoices(input: readonly OnboardingChoice[]): ChoiceSettings {
  const choices = ONBOARDING_CHOICES.filter((choice) => input.includes(choice));
  const enabledMarkets: Market[] = [];
  if (choices.includes("crypto")) enabledMarkets.push("crypto");
  if (choices.includes("forex")) enabledMarkets.push("forex");
  const commodities = choices.filter(
    (choice): choice is CommodityAsset => choice === "gold" || choice === "oil",
  );
  if (commodities.length) enabledMarkets.push("commodities");
  return {
    choices,
    enabledMarkets,
    assetPreferences: { commodities },
  };
}

export function toggleOnboardingChoice(
  enabledMarkets: unknown,
  assetPreferences: unknown,
  choice: OnboardingChoice,
): ChoiceSettings {
  const current = choicesFromChat(enabledMarkets, assetPreferences);
  const next = current.includes(choice)
    ? current.filter((item) => item !== choice)
    : [...current, choice];
  // Preserve non-priority markets an admin may already have enabled in the
  // dashboard; onboarding only owns crypto/forex/commodities selection.
  const preserved = normalizeEnabledMarkets(enabledMarkets).filter(
    (market) => market !== "crypto" && market !== "forex" && market !== "commodities",
  );
  const settings = settingsFromChoices(next);
  return {
    ...settings,
    enabledMarkets: normalizeEnabledMarkets([...settings.enabledMarkets, ...preserved]),
  };
}

// ---- Title inference ----

const KEYWORDS: Record<OnboardingChoice, { strong: string[]; weak: string[] }> = {
  crypto: {
    strong: [
      "crypto", "cryptocurrency", "bitcoin", "btc", "ethereum", "eth", "binance",
      "کریپتو", "رمزارز", "ارز دیجیتال", "بیت کوین", "بیتکوین", "اتریوم", "بایننس",
    ],
    weak: ["coin", "token", "defi", "web3", "توکن", "کوین"],
  },
  forex: {
    strong: [
      "forex", "fx trading", "eurusd", "gbpusd", "usdjpy", "xauusd",
      "فارکس", "جفت ارز", "یورو دلار",
    ],
    weak: ["currency", "dollar index", "dxy", "ارز", "دلار"],
  },
  gold: {
    strong: ["gold", "xau", "طلا", "طلای جهانی", "انس طلا"],
    weak: ["precious metal", "فلزات گرانبها"],
  },
  oil: {
    strong: ["oil", "brent", "wti", "crude", "نفت", "برنت", "نفت خام"],
    weak: ["energy market", "انرژی"],
  },
};

function normalizeTitle(title: string): string {
  return title
    .toLowerCase()
    .replace(/[يى]/g, "ی")
    .replace(/ك/g, "ک")
    .replace(/‌/g, " ")
    .replace(/[_/|-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function containsKeyword(title: string, keyword: string): boolean {
  const normalized = normalizeTitle(keyword);
  if (/^[a-z0-9 ]+$/.test(normalized)) {
    return new RegExp(`(^|[^a-z0-9])${normalized.replace(/ /g, "\\s+")}([^a-z0-9]|$)`).test(title);
  }
  return title.includes(normalized);
}

export interface MarketInference {
  choices: OnboardingChoice[];
  scores: Record<OnboardingChoice, number>;
  confident: boolean;
  ambiguous: boolean;
}

export function inferOnboardingChoices(title: string): MarketInference {
  const normalized = normalizeTitle(title ?? "");
  const scores = Object.fromEntries(
    ONBOARDING_CHOICES.map((choice) => {
      let score = 0;
      for (const keyword of KEYWORDS[choice].strong) {
        if (containsKeyword(normalized, keyword)) score += 3;
      }
      for (const keyword of KEYWORDS[choice].weak) {
        if (containsKeyword(normalized, keyword)) score += 1;
      }
      return [choice, score];
    }),
  ) as Record<OnboardingChoice, number>;

  const selected = ONBOARDING_CHOICES.filter((choice) => scores[choice] >= 3);
  const unselectedBest = Math.max(
    0,
    ...ONBOARDING_CHOICES.filter((choice) => !selected.includes(choice)).map(
      (choice) => scores[choice],
    ),
  );
  // Multiple explicit markets in a title are a confident multi-select.
  // A close weak signal for another market makes a single choice ambiguous.
  const confident = selected.length > 0 && unselectedBest <= 1;
  return {
    choices: confident ? selected : [],
    scores,
    confident,
    ambiguous: !confident,
  };
}

// ---- State transitions ----

export function nextOnboardingStatus(
  current: OnboardingStatus,
  event: OnboardingEvent,
): OnboardingStatus {
  if (current === "legacy") return "legacy";
  if (event === "disable") return "disabled";
  if (current === "disabled") return event === "change" ? "pending" : "disabled";
  if (event === "finish" || event === "confirm-inference") return "completed";
  if (event === "infer-timeout") return current === "pending" ? "inferred" : current;
  if (event === "change") return "pending";
  return current;
}

export function shouldAutoEnableOnTimeout(input: {
  status: OnboardingStatus;
  chatType: string;
  startedAtMs: number | null;
  nowMs: number;
  inference: MarketInference;
}): boolean {
  return input.status === "pending" &&
    (input.chatType === "group" || input.chatType === "supergroup") &&
    input.startedAtMs !== null &&
    input.nowMs - input.startedAtMs >= ONBOARDING_TIMEOUT_MS &&
    input.inference.confident &&
    input.inference.choices.length > 0;
}

// ---- Default schedules ----

export interface ScheduleRowLike {
  chat_id: string;
  report_type: string;
  time_of_day: string;
  enabled: boolean;
}

export function buildDefaultScheduleRows(
  chatDbId: string,
  markets: readonly Market[],
): ScheduleRowLike[] {
  return normalizeEnabledMarkets([...markets]).flatMap((market) =>
    DEFAULT_REPORT_TIMES.map((time) => ({
      chat_id: chatDbId,
      report_type: market,
      time_of_day: time,
      enabled: true,
    }))
  );
}

/** Add missing 08:00/20:00 rows without overwriting an existing custom row. */
export function mergeDefaultSchedules<T extends ScheduleRowLike>(
  existing: readonly T[],
  defaults: readonly ScheduleRowLike[],
): Array<T | ScheduleRowLike> {
  const seen = new Set(existing.map((row) => `${row.chat_id}:${row.report_type}:${row.time_of_day}`));
  return [
    ...existing,
    ...defaults.filter((row) => !seen.has(`${row.chat_id}:${row.report_type}:${row.time_of_day}`)),
  ];
}

// ---- Callback parsing and authorization ----

export const ONBOARDING_CALLBACK_ACTIONS = [
  "menu", "market", "language", "breaking", "timezone", "finish",
  "confirm", "change", "disable", "test", "help",
] as const;
export type OnboardingCallbackAction = (typeof ONBOARDING_CALLBACK_ACTIONS)[number];

export interface OnboardingCallback {
  action: OnboardingCallbackAction;
  targetChatId: string;
  value?: string;
}

export function buildOnboardingCallback(
  action: OnboardingCallbackAction,
  targetChatId: number | string,
  value?: string,
): string {
  const data = ["ob", action, String(targetChatId), ...(value ? [value] : [])].join(":");
  if (data.length > 64) throw new Error("Telegram callback_data exceeds 64 bytes");
  return data;
}

export function parseOnboardingCallback(data: unknown): OnboardingCallback | null {
  if (typeof data !== "string" || data.length > 64) return null;
  const [prefix, action, targetChatId, value, extra] = data.split(":");
  if (prefix !== "ob" || extra !== undefined) return null;
  if (!(ONBOARDING_CALLBACK_ACTIONS as readonly string[]).includes(action)) return null;
  if (!/^-?\d+$/.test(targetChatId ?? "")) return null;
  if (action === "market" && !isOnboardingChoice(value)) return null;
  if (action === "language" && value !== "fa" && value !== "en") return null;
  if (action === "timezone" && !value) return null;
  return {
    action: action as OnboardingCallbackAction,
    targetChatId,
    ...(value ? { value } : {}),
  };
}

export function isTelegramAdminStatus(status: unknown): boolean {
  return status === "creator" || status === "administrator";
}

export function authorizeOnboardingCallback(input: {
  memberStatus: unknown;
  callbackChatId: number | string;
  callbackChatType: string;
  targetChatId: number | string;
}): { allowed: boolean; reason: "ok" | "not-admin" | "target-mismatch" } {
  if (!isTelegramAdminStatus(input.memberStatus)) {
    return { allowed: false, reason: "not-admin" };
  }
  // In a group, a setup message may only mutate that same group. In private
  // chat, the target is explicit (channel setup) and admin status above was
  // checked against the target, never against the private chat.
  if (
    input.callbackChatType !== "private" &&
    String(input.callbackChatId) !== String(input.targetChatId)
  ) {
    return { allowed: false, reason: "target-mismatch" };
  }
  return { allowed: true, reason: "ok" };
}

// ---- Channel claim ----

export interface ChannelClaimCommand {
  code: string;
  target: string;
}

export function parseChannelClaimCommand(text: string): ChannelClaimCommand | null {
  const match = /^\/claimchannel(?:@\w+)?\s+([A-Za-z0-9-]{6,20})\s+(@[A-Za-z0-9_]{5,32}|-\d+)$/i
    .exec(text.trim());
  if (!match) return null;
  return { code: match[1].toUpperCase(), target: match[2] };
}

export function canClaimChannel(input: {
  purpose: unknown;
  chatType: unknown;
  memberStatus: unknown;
  codeValid: boolean;
}): boolean {
  return input.purpose === "channel" &&
    input.chatType === "channel" &&
    isTelegramAdminStatus(input.memberStatus) &&
    input.codeValid;
}

// ---- Links and copy ----

export function normalizeBotUsername(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const username = value.trim().replace(/^@/, "");
  return /^[A-Za-z][A-Za-z0-9_]{4,31}$/.test(username) ? username : null;
}

export interface BotLinks {
  privateStart: string;
  addToGroup: string;
  addToChannel: string;
  share: string;
}

export function buildBotLinks(username: string, lang: "fa" | "en" = "fa"): BotLinks | null {
  const normalized = normalizeBotUsername(username);
  if (!normalized) return null;
  const botUrl = `https://t.me/${normalized}`;
  const shareText = lang === "fa"
    ? "GMIB | اخبار بازار — اخبار و قیمت کریپتو، فارکس، طلا و نفت برای گروه و کانال شما"
    : "GMIB | Market News — crypto, forex, gold, and oil updates for your group or channel";
  return {
    privateStart: `${botUrl}?start=menu`,
    addToGroup: `${botUrl}?startgroup=setup`,
    addToChannel: `${botUrl}?startchannel=setup`,
    share: `https://t.me/share/url?url=${encodeURIComponent(botUrl)}&text=${encodeURIComponent(shareText)}`,
  };
}

export function safeDashboardUrl(value: unknown): string {
  if (typeof value !== "string") return DEFAULT_DASHBOARD_URL;
  try {
    const url = new URL(value);
    return url.protocol === "https:" ? url.toString() : DEFAULT_DASHBOARD_URL;
  } catch {
    return DEFAULT_DASHBOARD_URL;
  }
}

export function escapeTelegramHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function onboardingWelcomeText(input: {
  lang: "fa" | "en";
  title: string;
  inference: MarketInference;
  isChannel?: boolean;
}): string {
  const title = escapeTelegramHtml(input.title || "GMIB");
  const inferred = input.inference.choices
    .map((choice) => `${ONBOARDING_CHOICE_LABELS[choice].square} ${ONBOARDING_CHOICE_LABELS[choice][input.lang]}`)
    .join(input.lang === "fa" ? "، " : ", ");
  if (input.lang === "en") {
    return [
      `<b>👋 GMIB | Market News</b>`,
      `Setting up <b>${title}</b> takes less than a minute.`,
      input.inference.confident
        ? `From the name, this looks like: <b>${inferred}</b>. Confirm it or choose below.`
        : "Choose one or more markets below.",
      "Default reports: <b>08:00 and 20:00</b> in the chat timezone. Only group/channel admins can change these settings.",
    ].join("\n\n");
  }
  return [
    `<b>👋 GMIB | اخبار بازار</b>`,
    `راه‌اندازی <b>${title}</b> کمتر از یک دقیقه طول می‌کشد.`,
    input.inference.confident
      ? `از روی نام، به نظر می‌رسد بازار مناسب این است: <b>${inferred}</b>. تأییدش کن یا پایین تغییرش بده.`
      : "یک یا چند بازار را پایین انتخاب کن.",
    "گزارش پیش‌فرض: <b>۰۸:۰۰ و ۲۰:۰۰</b> به وقت گروه/کانال. فقط مدیرها می‌توانند تنظیمات را تغییر دهند.",
  ].join("\n\n");
}

export function privateMenuText(lang: "fa" | "en" = "fa"): string {
  return lang === "en"
    ? "<b>👋 GMIB | Market News</b>\n\nAdd GMIB to a group or channel, choose crypto, forex, gold, or oil, and get short market updates automatically. Everything is free."
    : "<b>👋 GMIB | اخبار بازار</b>\n\nGMIB را به گروه یا کانالت اضافه کن، کریپتو، فارکس، طلا یا نفت را انتخاب کن و خبر و قیمت را خودکار بگیر. همه امکانات رایگان‌اند.";
}

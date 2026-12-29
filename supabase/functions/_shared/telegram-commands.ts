// Scoped Telegram command lists (UX Phase A).
//
// Telegram resolves the most specific scope first. GMIB therefore sets:
// - default: only start/help, so an old global list cannot leak everywhere;
// - all_private_chats: ordinary-user private commands;
// - all_group_chats: commands ordinary group members may use;
// - all_chat_administrators: group-admin commands.
//
// Commands omitted from a list (for example /markets, /language, /timezone,
// /paysupport, /terms, /claim, /setup, and /claimchannel) still work when
// typed or reached from buttons/help; they simply do not clutter the menu.

export interface TelegramBotCommand {
  command: string;
  description: string;
}

export type TelegramCommandScope =
  | { type: "default" }
  | { type: "all_private_chats" }
  | { type: "all_group_chats" }
  | { type: "all_chat_administrators" };

export interface TelegramCommandSet {
  scope: TelegramCommandScope;
  /** Undefined means Telegram's default language list; GMIB uses Persian. */
  languageCode?: "en";
  commands: TelegramBotCommand[];
}

const DEFAULT_FA: TelegramBotCommand[] = [
  { command: "start", description: "منوی اصلی GMIB" },
  { command: "help", description: "راهنما" },
];
const DEFAULT_EN: TelegramBotCommand[] = [
  { command: "start", description: "GMIB main menu" },
  { command: "help", description: "Help" },
];

const PRIVATE_FA: TelegramBotCommand[] = [
  { command: "start", description: "منوی اصلی" },
  { command: "report", description: "گزارش بازار" },
  { command: "ask", description: "از GMIB بپرس" },
  { command: "events", description: "رویدادهای مهم" },
  { command: "settings", description: "تنظیمات من" },
  { command: "support", description: "حمایت داوطلبانه" },
  { command: "help", description: "راهنما" },
];
const PRIVATE_EN: TelegramBotCommand[] = [
  { command: "start", description: "Main menu" },
  { command: "report", description: "Market report" },
  { command: "ask", description: "Ask GMIB" },
  { command: "events", description: "Key events" },
  { command: "settings", description: "My settings" },
  { command: "support", description: "Support GMIB" },
  { command: "help", description: "Help" },
];

const GROUP_FA: TelegramBotCommand[] = [
  { command: "ask", description: "پرسش از GMIB" },
  { command: "help", description: "راهنما" },
];
const GROUP_EN: TelegramBotCommand[] = [
  { command: "ask", description: "Ask GMIB" },
  { command: "help", description: "Help" },
];

const ADMIN_FA: TelegramBotCommand[] = [
  { command: "settings", description: "تنظیمات گروه" },
  { command: "report", description: "گزارش فوری" },
  { command: "ask", description: "پرسش از GMIB" },
  { command: "help", description: "راهنمای مدیر" },
];
const ADMIN_EN: TelegramBotCommand[] = [
  { command: "settings", description: "Group settings" },
  { command: "report", description: "Report now" },
  { command: "ask", description: "Ask GMIB" },
  { command: "help", description: "Admin help" },
];

export function telegramCommandSets(): TelegramCommandSet[] {
  return [
    { scope: { type: "default" }, commands: DEFAULT_FA },
    { scope: { type: "default" }, languageCode: "en", commands: DEFAULT_EN },
    { scope: { type: "all_private_chats" }, commands: PRIVATE_FA },
    { scope: { type: "all_private_chats" }, languageCode: "en", commands: PRIVATE_EN },
    { scope: { type: "all_group_chats" }, commands: GROUP_FA },
    { scope: { type: "all_group_chats" }, languageCode: "en", commands: GROUP_EN },
    { scope: { type: "all_chat_administrators" }, commands: ADMIN_FA },
    { scope: { type: "all_chat_administrators" }, languageCode: "en", commands: ADMIN_EN },
  ];
}

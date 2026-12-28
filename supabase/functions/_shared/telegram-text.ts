// Shared Telegram message direction/spacing rules.
//
// Telegram chooses a paragraph's direction from its first strong character.
// Emoji, numbers, Latin source names, and commands at the start of a Persian
// line can therefore flip the whole line. A right-to-left mark on every
// Persian line (and a left-to-right mark on every English line) keeps the
// intended alignment, while isolates keep embedded times, numbers, symbols,
// and Latin names from reordering the surrounding sentence.

export type TelegramLang = "fa" | "en";

export const RLM = "\u200F";
export const LRM = "\u200E";
const LRI = "\u2066";
const RLI = "\u2067";
const FSI = "\u2068";
const PDI = "\u2069";

/** Keep a Latin/number/time/source run in its own bidi island. */
export function isolateLtr(value: string | number): string {
  const text = String(value);
  return text ? `${LRI}${text}${PDI}` : "";
}

/** Keep a Persian run in its own bidi island inside English text. */
export function isolateRtl(value: string | number): string {
  const text = String(value);
  return text ? `${RLI}${text}${PDI}` : "";
}

/** Isolate a mixed date/time/label run; direction follows its first strong character. */
export function isolateAuto(value: string | number): string {
  const text = String(value);
  return text ? `${FSI}${text}${PDI}` : "";
}

export function isolateForLang(
  value: string | number,
  lang: TelegramLang,
): string {
  return lang === "fa" ? isolateLtr(value) : isolateRtl(value);
}

function visibleText(html: string): string {
  return html
    .replace(/<[^>]*>/g, " ")
    .replace(/&(?:amp|lt|gt|quot|#39);/g, " ");
}

export function inferTelegramLang(text: string): TelegramLang {
  // A formatter may already have marked the message. Respect that explicit
  // direction before counting letters: a Persian alert can legitimately
  // contain a long English headline/summary, and a second transport pass
  // must not flip the whole message to LTR.
  const firstMark = String(text ?? "").match(/^[\s<>/a-zA-Z="'-]*(\u200F|\u200E)/u)?.[1];
  if (firstMark === RLM) return "fa";
  if (firstMark === LRM) return "en";
  const visible = visibleText(text);
  const persian = (visible.match(/[\u0600-\u06FF]/g) ?? []).length;
  const latin = (visible.match(/[A-Za-z]/g) ?? []).length;
  return persian >= latin ? "fa" : "en";
}

/**
 * Normalize every user-visible Telegram message at the transport boundary:
 * no italics, no ragged indentation, at most two blank lines between major sections, and one stable
 * direction mark per line. HTML structure and links are preserved.
 */
export function normalizeTelegramMessage(
  text: string,
  lang: TelegramLang = inferTelegramLang(text),
): string {
  const mark = lang === "fa" ? RLM : LRM;
  const cleaned = String(text ?? "")
    .replace(/\r\n?/g, "\n")
    .replace(/<\/?(?:i|em)(?:\s[^>]*)?>/gi, "")
    .split("\n")
    .map((line) => line.replace(/^[ \t]+/, "").replace(/[ \t]+$/, ""))
    .join("\n")
    .replace(/\n{4,}/g, "\n\n\n")
    .trim();

  if (!cleaned) return cleaned;

  return cleaned.split("\n").map((line) => {
    if (!line || line.startsWith(RLM) || line.startsWith(LRM)) return line;
    // A line that only closes a blockquote/tag has no paragraph of its own.
    if (/^<\/[^>]+>$/.test(line)) return line;
    // Put the mark inside a blockquote as well as before it: the quoted
    // paragraph is what Telegram aligns.
    const quoted = line.replace(
      /(<blockquote(?:\s[^>]*)?>)(?!\u200F|\u200E)/gi,
      `$1${mark}`,
    );
    return `${mark}${quoted}`;
  }).join("\n");
}

/** Normalize plain callback/invoice-adjacent text without adding HTML. */
export function normalizeTelegramPlainText(
  text: string,
  lang: TelegramLang = inferTelegramLang(text),
): string {
  return normalizeTelegramMessage(text, lang);
}

export interface TelegramUrlButton {
  text: string;
  url: string;
}

export function validBotUsername(value: string | null | undefined): string | null {
  const username = value?.replace(/^@/, "").trim() ?? "";
  return /^[A-Za-z0-9_]{5,32}$/.test(username) ? username : null;
}

/**
 * The only ordinary-facing buttons under channel reports/alerts (and the
 * report buttons in groups): share GMIB, plus voluntary support in private
 * chat. Source attribution stays as a linked source name in the text, not
 * as a separate button.
 */
export function buildShareSupportButtons(args: {
  lang: TelegramLang;
  botUsername?: string | null;
  supportAvailable?: boolean;
}): TelegramUrlButton[][] {
  const username = validBotUsername(args.botUsername);
  if (!username) return [];
  const fa = args.lang === "fa";
  const shareText = fa
    ? "GMIB اخبار کریپتو، فارکس، طلا و نفت را رایگان به گروه یا کانالت می‌فرستد."
    : "GMIB sends free crypto, forex, gold, and oil updates to your group or channel.";
  const row: TelegramUrlButton[] = [{
    text: fa ? "↗️ اشتراک‌گذاری" : "↗️ Share",
    url: `https://t.me/share/url?url=${encodeURIComponent(`https://t.me/${username}`)}&text=${encodeURIComponent(shareText)}`,
  }];
  if (args.supportAvailable !== false) {
    row.push({
      text: fa ? "⭐ حمایت" : "⭐ Support",
      url: `https://t.me/${username}?start=support`,
    });
  }
  return [row];
}

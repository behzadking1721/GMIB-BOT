// Official free economic-calendar sources (slice 6.1).
// Canonical events are built only from agency/central-bank schedules.
// Impact is GMIB's own taxonomy. No consensus forecast is copied or shown.
// Previous/actual values are attached only from the publishing agency;
// when an agency path is unverified or a required free key is absent, the
// event remains warning-only and resultStatus explains why.

import type { EconomicEvent } from "./economic-calendar.ts";
import { persianEventTitle } from "./economic-calendar.ts";

export type OfficialSourceId = "federal-reserve" | "bls" | "bea" | "ecb" | "census" | "eia";
export interface OfficialSourceStatus {
  source: OfficialSourceId;
  name: string;
  schedule: "active" | "unavailable";
  result: "active" | "delayed" | "key-required" | "unverified" | "unavailable";
  detail: string;
  url: string;
}
export interface OfficialCalendarResult {
  events: EconomicEvent[];
  sources: OfficialSourceStatus[];
  notices: string[];
}

export const OFFICIAL_CALENDAR_NOTICES = [
  "Official agency/central-bank calendar; GMIB assigns impact. No consensus forecast is shown.",
  "BLS result values come from the BLS Public Data API, which BLS states lags publication by one day; result alerts therefore wait for the API value.",
  "This product uses the Bureau of Economic Analysis (BEA) Data API but is not endorsed or certified by BEA.",
  "This product uses the Census Bureau Data API but is not endorsed or certified by the Census Bureau.",
  "Sources: Federal Reserve, BLS, BEA, ECB, Census Bureau and EIA. ECB information is reproduced with citation; translations/classifications are GMIB's.",
];

const URLS = {
  blsIcs: "https://www.bls.gov/schedule/news_release/bls.ics",
  blsApi: "https://api.bls.gov/publicAPI/v2/timeseries/data/",
  beaSchedule: "https://bea.gov/news/schedule/full",
  beaNext: "https://bea.gov/news/schedule/next-year",
  fedCalendar: "https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm",
  fedRss: "https://www.federalreserve.gov/feeds/press_monetary.xml",
  ecbCalendar: "https://www.ecb.europa.eu/press/calendars/mgcgc/html/index.en.html",
  ecbRss: "https://www.ecb.europa.eu/rss/press.html",
  censusSchedule: "https://www.census.gov/economic-indicators/calendar-listview.html",
  eiaSchedule: "https://www.eia.gov/petroleum/supply/weekly/schedule.php",
};

const MONTHS: Record<string, number> = {
  january: 1, february: 2, march: 3, april: 4, may: 5, june: 6,
  july: 7, august: 8, september: 9, october: 10, november: 11, december: 12,
  jan: 1, feb: 2, mar: 3, apr: 4, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12,
};
const MONTH_NAMES = ["", "January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

export function stripHtml(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|tr|li|h\d|td|th)>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ").replace(/&amp;/gi, "&").replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">").replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'")
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s*\n+/g, "\n")
    .trim();
}

function decodeXml(text: string): string {
  return stripHtml(text.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1"));
}

/** Convert a wall-clock time in an IANA zone to a UTC instant. */
export function zonedTimeToUtc(
  year: number, month: number, day: number, hour: number, minute: number, timeZone: string,
): Date {
  let utc = Date.UTC(year, month - 1, day, hour, minute);
  for (let i = 0; i < 3; i++) {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone, year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", hourCycle: "h23",
    }).formatToParts(new Date(utc));
    const get = (type: string) => Number(parts.find((p) => p.type === type)?.value);
    const represented = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"));
    const wanted = Date.UTC(year, month - 1, day, hour, minute);
    const next = utc + (wanted - represented);
    if (next === utc) break;
    utc = next;
  }
  return new Date(utc);
}

function event(args: Partial<EconomicEvent> & Pick<EconomicEvent, "title" | "currency" | "impact" | "startsAt" | "sourceName">): EconomicEvent {
  return {
    ...args,
    titleFa: args.titleFa ?? persianEventTitle(args.title),
    forecast: undefined, // official provider never carries consensus
  };
}
function referenceBefore(release: Date, monthsBack: number): string {
  const d = new Date(Date.UTC(release.getUTCFullYear(), release.getUTCMonth() - monthsBack, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}
function referenceFromText(text: string): string | undefined {
  const m = text.match(/\b(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{4})\b/i);
  if (m) return `${m[2]}-${String(MONTHS[m[1].toLowerCase()]).padStart(2, "0")}`;
  const q = text.match(/\b([1-4])(?:st|nd|rd|th)?\s+Quarter(?:\s+and\s+Year)?\s+(\d{4})\b/i);
  return q ? `${q[2]}Q${q[1]}` : undefined;
}

// ---------------- BLS ----------------

const BLS_EVENTS: Record<string, { id: string; title: string; impact: "high" | "medium"; veryImportant: boolean; monthsBack: number; url: string }> = {
  "Employment Situation": { id: "bls-employment-situation", title: "Non-Farm Payrolls and Unemployment Rate", impact: "high", veryImportant: true, monthsBack: 1, url: "https://www.bls.gov/news.release/empsit.htm" },
  "Consumer Price Index": { id: "bls-cpi", title: "Consumer Price Index (CPI)", impact: "high", veryImportant: true, monthsBack: 1, url: "https://www.bls.gov/news.release/cpi.htm" },
  "Producer Price Index": { id: "bls-ppi", title: "Producer Price Index (PPI)", impact: "high", veryImportant: false, monthsBack: 1, url: "https://www.bls.gov/news.release/ppi.htm" },
  "Job Openings and Labor Turnover Survey": { id: "bls-jolts", title: "Job Openings and Labor Turnover Survey (JOLTS)", impact: "medium", veryImportant: false, monthsBack: 2, url: "https://www.bls.gov/news.release/jolts.htm" },
};

export function parseBlsIcs(ics: string): EconomicEvent[] {
  const unfolded = ics.replace(/\r?\n[ \t]/g, "");
  const events: EconomicEvent[] = [];
  for (const block of unfolded.split("BEGIN:VEVENT").slice(1)) {
    const summary = block.match(/^SUMMARY:(.+)$/m)?.[1]?.trim().replace(/\\,/g, ",");
    const meta = summary ? BLS_EVENTS[summary] : undefined;
    const start = block.match(/^DTSTART(?:;TZID=([^:]+))?:(\d{8}T\d{6}Z?)$/m);
    if (!summary || !meta || !start) continue;
    const raw = start[2];
    const y = Number(raw.slice(0, 4)), mo = Number(raw.slice(4, 6)), d = Number(raw.slice(6, 8));
    const h = Number(raw.slice(9, 11)), mi = Number(raw.slice(11, 13));
    const starts = raw.endsWith("Z")
      ? new Date(Date.UTC(y, mo - 1, d, h, mi))
      : zonedTimeToUtc(y, mo, d, h, mi, start[1] === "US-Eastern" ? "America/New_York" : (start[1] ?? "America/New_York"));
    events.push(event({
      id: `${meta.id}:${starts.toISOString()}`,
      provider: "official", sourceId: "bls",
      title: meta.title, currency: "USD", impact: meta.impact,
      startsAt: starts.toISOString(), url: meta.url, sourceName: "BLS",
      referencePeriod: referenceBefore(starts, meta.monthsBack),
      veryImportant: meta.veryImportant,
      resultStatus: "pending-official-api",
      resultNote: "BLS API values lag publication by one day.",
    }));
  }
  return dedupeEvents(events);
}

export interface BlsSeriesPoint { year: number; period: string; value: number }
export function parseBlsApi(payload: unknown): Record<string, BlsSeriesPoint[]> {
  const root = payload as any;
  const out: Record<string, BlsSeriesPoint[]> = {};
  for (const series of root?.Results?.series ?? []) {
    const rows = (series.data ?? []).map((r: any) => ({
      year: Number(r.year), period: String(r.period), value: Number(r.value),
    })).filter((r: BlsSeriesPoint) => Number.isFinite(r.value) && /^M(0[1-9]|1[0-2])$/.test(r.period));
    rows.sort((a: BlsSeriesPoint, b: BlsSeriesPoint) =>
      `${a.year}${a.period}`.localeCompare(`${b.year}${b.period}`));
    out[String(series.seriesID)] = rows;
  }
  return out;
}
function blsAt(rows: BlsSeriesPoint[] | undefined, ref: string): { actual?: number; previous?: number; latestRef?: string } {
  if (!rows?.length) return {};
  const key = (r: BlsSeriesPoint) => `${r.year}-${r.period.slice(1)}`;
  const idx = rows.findIndex((r) => key(r) === ref);
  const latest = rows.at(-1)!;
  if (idx < 0) return { previous: latest.value, latestRef: key(latest) };
  return { actual: rows[idx].value, previous: rows[idx - 1]?.value, latestRef: key(latest) };
}
const signed = (n: number, digits = 0) => `${n > 0 ? "+" : ""}${n.toFixed(digits)}`;

export function enrichBlsEvents(events: EconomicEvent[], payload: unknown, now = new Date()): EconomicEvent[] {
  const data = parseBlsApi(payload);
  return events.map((ev) => {
    if (ev.sourceId !== "bls" || !ev.referencePeriod) return ev;
    const ref = ev.referencePeriod;
    const released = new Date(ev.startsAt).getTime() <= now.getTime();
    let actual: string | undefined;
    let previous: string | undefined;
    if (ev.id?.startsWith("bls-employment")) {
      const jobs = blsAt(data.CES0000000001, ref);
      const unemp = blsAt(data.LNS14000000, ref);
      const jobsRows = data.CES0000000001 ?? [];
      const idx = jobsRows.findIndex((r) => `${r.year}-${r.period.slice(1)}` === ref);
      if (idx > 0 && jobs.actual !== undefined) {
        actual = `NFP ${signed(jobs.actual - jobsRows[idx - 1].value)}K`;
        if (unemp.actual !== undefined) actual += ` · unemployment ${unemp.actual.toFixed(1)}%`;
      }
      if (idx > 1) previous = `NFP ${signed(jobsRows[idx - 1].value - jobsRows[idx - 2].value)}K`;
      else if (!released && jobsRows.length > 1) {
        previous = `NFP ${signed(jobsRows.at(-1)!.value - jobsRows.at(-2)!.value)}K`;
      }
    } else if (ev.id?.startsWith("bls-cpi")) {
      const rows = data.CUSR0000SA0 ?? [];
      const idx = rows.findIndex((r) => `${r.year}-${r.period.slice(1)}` === ref);
      const pct = (i: number) => i > 0 ? ((rows[i].value / rows[i - 1].value) - 1) * 100 : undefined;
      if (idx > 0) actual = `CPI ${signed(pct(idx)!, 2)}% m/m`;
      if (idx > 1) previous = `CPI ${signed(pct(idx - 1)!, 2)}% m/m`;
      else if (!released && rows.length > 1) previous = `CPI ${signed(pct(rows.length - 1)!, 2)}% m/m`;
    } else if (ev.id?.startsWith("bls-jolts")) {
      const rows = data.JTSJOL ?? [];
      const idx = rows.findIndex((r) => `${r.year}-${r.period.slice(1)}` === ref);
      if (idx >= 0) actual = `Job openings ${(rows[idx].value / 1000).toFixed(2)}M`;
      if (idx > 0) previous = `Job openings ${(rows[idx - 1].value / 1000).toFixed(2)}M`;
      else if (!released && rows.length) previous = `Job openings ${(rows.at(-1)!.value / 1000).toFixed(2)}M`;
    } else {
      // PPI series/path not verified in this slice: warning only, no result.
      return { ...ev, resultStatus: "unverified", resultNote: "PPI result path not verified; warning only." };
    }
    return {
      ...ev,
      ...(actual ? { actual } : {}),
      ...(previous ? { previous } : {}),
      resultStatus: actual ? "official" : released ? "delayed-official-api" : "pending-official-api",
    };
  });
}

// ---------------- BEA ----------------

export function parseBeaSchedule(html: string, year: number): EconomicEvent[] {
  const text = stripHtml(html);
  const events: EconomicEvent[] = [];
  const re = /\b(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{1,2})\s+(\d{1,2}):(\d{2})\s*(AM|PM)\b[^\n]*(?:\n[^\n]*){0,2}?\n([^\n]*(?:GDP|Gross Domestic Product|Personal Income and Outlays)[^\n]*)/gi;
  for (const m of Array.from(text.matchAll(re))) {
    const titleRaw = m[6].trim();
    const isGdp = /\bGDP\b|Gross Domestic Product/i.test(titleRaw) && !/by (State|County|Industry)/i.test(titleRaw);
    const isPce = /Personal Income and Outlays/i.test(titleRaw);
    if (!isGdp && !isPce) continue;
    let hour = Number(m[3]) % 12;
    if (m[5].toUpperCase() === "PM") hour += 12;
    const starts = zonedTimeToUtc(year, MONTHS[m[1].toLowerCase()], Number(m[2]), hour, Number(m[4]), "America/New_York");
    const advance = /Advance Estimate/i.test(titleRaw);
    events.push(event({
      id: `${isGdp ? "bea-gdp" : "bea-pce"}:${starts.toISOString()}`,
      provider: "official", sourceId: "bea",
      title: isGdp ? `Gross Domestic Product (GDP)${advance ? " — Advance Estimate" : ""}` : "PCE Price Index (Personal Income and Outlays)",
      titleFa: isGdp ? (advance ? "برآورد اولیهٔ تولید ناخالص داخلی آمریکا (GDP)" : "تولید ناخالص داخلی آمریکا (GDP)") : "شاخص قیمت مخارج مصرف شخصی آمریکا (PCE)",
      currency: "USD", impact: "high", startsAt: starts.toISOString(),
      url: URLS.beaSchedule, sourceName: "BEA",
      referencePeriod: referenceFromText(titleRaw),
      veryImportant: advance || isPce,
      resultStatus: "key-required",
      resultNote: "BEA result values require a free BEA API UserID.",
    }));
  }
  return dedupeEvents(events);
}

export function parseBeaApi(payload: unknown): Array<{ period: string; value: number; line: string }> {
  const rows = (payload as any)?.BEAAPI?.Results?.Data ?? [];
  return rows.map((r: any) => ({
    period: String(r.TimePeriod ?? "").replace(/^(\d{4})M(\d{2})$/, "$1-$2"),
    value: Number(String(r.DataValue ?? "").replace(/,/g, "")),
    line: String(r.LineDescription ?? ""),
  })).filter((r: any) => r.period && Number.isFinite(r.value));
}
export function enrichBeaEvents(
  events: EconomicEvent[], gdpPayload: unknown, pcePayload: unknown,
): EconomicEvent[] {
  const gdp = parseBeaApi(gdpPayload).filter((r) => /gross domestic product/i.test(r.line));
  const pce = parseBeaApi(pcePayload).filter((r) => /pce price index|personal consumption expenditures.*price/i.test(r.line) && !/excluding/i.test(r.line));
  const attach = (ev: EconomicEvent, rows: typeof gdp, label: string) => {
    const sorted = [...rows].sort((a, b) => a.period.localeCompare(b.period));
    const idx = sorted.findIndex((r) => r.period === ev.referencePeriod);
    if (idx < 0) {
      const latest = sorted.at(-1);
      return { ...ev, ...(latest ? { previous: `${label} ${signed(latest.value, 1)}%` } : {}),
        resultStatus: "pending-official-api" as const };
    }
    return { ...ev, actual: `${label} ${signed(sorted[idx].value, 1)}%`,
      ...(sorted[idx - 1] ? { previous: `${label} ${signed(sorted[idx - 1].value, 1)}%` } : {}),
      resultStatus: "official" as const, resultNote: undefined };
  };
  return events.map((ev) => ev.sourceId !== "bea" ? ev
    : ev.id?.startsWith("bea-gdp") ? attach(ev, gdp, "Real GDP")
    : attach(ev, pce, "PCE price index"));
}

// ---------------- Federal Reserve / ECB ----------------

export function parseFomcCalendar(html: string): EconomicEvent[] {
  const text = stripHtml(html);
  const events: EconomicEvent[] = [];
  for (const section of text.split(/\b(\d{4}) FOMC Meetings\b/).slice(1)) {
    // split() with capture gives [year, body, year, body...] handled below.
    void section;
  }
  const parts = text.split(/\b(\d{4}) FOMC Meetings\b/);
  for (let i = 1; i < parts.length; i += 2) {
    const year = Number(parts[i]);
    // The page ends a year section with a note naming the first meeting of
    // the next year (e.g. "January 25-26, 2028" inside the 2027 section).
    // That note is not a meeting in this section; parsing it created a
    // phantom decision on the first day of the real January meeting.
    const body = (parts[i + 1] ?? "").split(/\bNote\s*:/i)[0];
    const re = /\b(January|February|March|April|May|June|July|August|September|October|November|December)\b[,\s]+(\d{1,2})-(\d{1,2})\*?/gi;
    for (const m of Array.from(body.matchAll(re))) {
      const after = body.slice(m.index ?? 0, (m.index ?? 0) + 160);
      const explicitYear = after.slice(m[0].length).match(/^\s*,\s*(\d{4})\b/);
      if (explicitYear && Number(explicitYear[1]) !== year) continue;
      if (year === 2027 && m[1] === "October") continue; // strategy meeting, no decision
      if (/^[^A-Za-z]*Monetary Policy Strategy Meeting/i.test(after.slice(m[0].length))) continue;
      const starts = zonedTimeToUtc(year, MONTHS[m[1].toLowerCase()], Number(m[3]), 14, 0, "America/New_York");
      events.push(event({
        id: `fed-fomc:${starts.toISOString()}`, provider: "official", sourceId: "federal-reserve",
        title: "FOMC Interest Rate Decision", titleFa: "تصمیم نرخ بهره فدرال رزرو (FOMC)",
        currency: "USD", impact: "high", startsAt: starts.toISOString(),
        url: URLS.fedCalendar, sourceName: "Federal Reserve",
        veryImportant: true, resultStatus: "pending-official-release",
      }));
    }
  }
  return dedupeEvents(events);
}

export function parseEcbCalendar(html: string): EconomicEvent[] {
  const text = stripHtml(html);
  const events: EconomicEvent[] = [];
  const re = /\b(\d{2})\/(\d{2})\/(\d{4})\s*\n[^\n]*monetary policy meeting[^\n]*\(Day 2\)[^\n]*/gi;
  for (const m of Array.from(text.matchAll(re))) {
    const starts = zonedTimeToUtc(Number(m[3]), Number(m[2]), Number(m[1]), 14, 15, "Europe/Berlin");
    events.push(event({
      id: `ecb-decision:${starts.toISOString()}`, provider: "official", sourceId: "ecb",
      title: "ECB Interest Rate Decision", titleFa: "تصمیم نرخ بهره بانک مرکزی اروپا (ECB)",
      currency: "EUR", impact: "high", startsAt: starts.toISOString(),
      url: URLS.ecbCalendar, sourceName: "ECB",
      veryImportant: true, resultStatus: "pending-official-release",
    }));
  }
  return dedupeEvents(events);
}

export interface RssItem { title: string; link: string; publishedAt?: string; description: string }
export function parseRss(xml: string): RssItem[] {
  const items: RssItem[] = [];
  for (const block of xml.split(/<item[\s>]/i).slice(1)) {
    const pick = (tag: string) => {
      const m = block.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`, "i"));
      return m ? decodeXml(m[1]).trim() : "";
    };
    const title = pick("title"), link = pick("link");
    if (!title || !link) continue;
    const pub = pick("pubDate") || pick("dc:date");
    const at = pub ? new Date(pub) : null;
    items.push({ title, link, description: pick("description"),
      ...(at && !Number.isNaN(at.getTime()) ? { publishedAt: at.toISOString() } : {}) });
  }
  return items;
}

export function enrichFedEvents(events: EconomicEvent[], rssXml: string, statementHtmlByUrl: Record<string, string> = {}): EconomicEvent[] {
  const items = parseRss(rssXml)
    .filter((i) => /federal open market committee|fomc statement/i.test(`${i.title} ${i.description}`) || /monetary\d{8}a\.htm/.test(i.link))
    .sort((a, b) => (a.publishedAt ?? "").localeCompare(b.publishedAt ?? ""));
  const ranges = items.map((item) => {
    const text = decodeXml(statementHtmlByUrl[item.link] ?? `${item.title} ${item.description}`);
    const m = text.match(/target range for the federal funds rate[^.]*?(\d+(?:\.\d+)?)\s*(?:to|–|-)\s*(\d+(?:\.\d+)?)\s*percent/i)
      ?? text.match(/federal funds rate[^.]*?(\d+(?:\.\d+)?)\s*(?:to|–|-)\s*(\d+(?:\.\d+)?)\s*percent/i);
    return { item, range: m ? `${m[1]}–${m[2]}%` : undefined };
  }).filter((r) => r.range);
  return events.map((ev) => {
    if (ev.sourceId !== "federal-reserve") return ev;
    const start = new Date(ev.startsAt).getTime();
    const idx = ranges.findIndex((r) => r.item.publishedAt &&
      Math.abs(new Date(r.item.publishedAt).getTime() - start) <= 12 * 3600_000);
    const prior = [...ranges].reverse().find((r) => r.item.publishedAt &&
      new Date(r.item.publishedAt).getTime() < start - 12 * 3600_000);
    if (idx < 0) return { ...ev, ...(prior ? { previous: `Fed funds target ${prior.range}` } : {}) };
    return { ...ev, actual: `Fed funds target ${ranges[idx].range}`,
      ...(prior ? { previous: `Fed funds target ${prior.range}` } : {}),
      url: ranges[idx].item.link, resultStatus: "official" as const };
  });
}

export function enrichEcbEvents(events: EconomicEvent[], rssXml: string, releaseHtmlByUrl: Record<string, string> = {}): EconomicEvent[] {
  const items = parseRss(rssXml)
    .filter((i) => /monetary policy decisions/i.test(i.title))
    .sort((a, b) => (a.publishedAt ?? "").localeCompare(b.publishedAt ?? ""));
  const rates = items.map((item) => {
    const text = decodeXml(releaseHtmlByUrl[item.link] ?? `${item.title} ${item.description}`);
    const m = text.match(/deposit facility[^.]*?(?:to|at)\s*(\d+(?:\.\d+)?)%/i)
      ?? text.match(/deposit facility[^.]*?(\d+(?:\.\d+)?)%/i);
    return { item, rate: m ? `${m[1]}%` : undefined };
  }).filter((r) => r.rate);
  return events.map((ev) => {
    if (ev.sourceId !== "ecb") return ev;
    const start = new Date(ev.startsAt).getTime();
    const current = rates.find((r) => r.item.publishedAt &&
      Math.abs(new Date(r.item.publishedAt).getTime() - start) <= 12 * 3600_000);
    const prior = [...rates].reverse().find((r) => r.item.publishedAt &&
      new Date(r.item.publishedAt).getTime() < start - 12 * 3600_000);
    if (!current) return { ...ev, ...(prior ? { previous: `Deposit facility ${prior.rate}` } : {}) };
    return { ...ev, actual: `Deposit facility ${current.rate}`,
      ...(prior ? { previous: `Deposit facility ${prior.rate}` } : {}),
      url: current.item.link, resultStatus: "official" as const };
  });
}

// ---------------- Census / EIA ----------------

export function parseCensusSchedule(html: string, fallbackYear: number): EconomicEvent[] {
  const text = stripHtml(html);
  const events: EconomicEvent[] = [];
  const re = /\b(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{1,2})(?:,\s*(\d{4}))?[^\n]{0,40}?(\d{1,2}):(\d{2})\s*(a\.m\.|p\.m\.|AM|PM)[^\n]*\n?([^\n]*(?:Advance Monthly Sales|Retail Trade|New Residential Construction|Housing Starts)[^\n]*)/gi;
  for (const m of Array.from(text.matchAll(re))) {
    let hour = Number(m[4]) % 12;
    if (/p/i.test(m[6])) hour += 12;
    const starts = zonedTimeToUtc(Number(m[3] ?? fallbackYear), MONTHS[m[1].toLowerCase()], Number(m[2]), hour, Number(m[5]), "America/New_York");
    const housing = /Residential|Housing/i.test(m[7]);
    events.push(event({
      id: `${housing ? "census-housing" : "census-retail"}:${starts.toISOString()}`,
      provider: "official", sourceId: "census",
      title: housing ? "Housing Starts" : "Retail Sales",
      titleFa: housing ? "شروع ساخت مسکن آمریکا" : "خرده‌فروشی آمریکا",
      currency: "USD", impact: "high", startsAt: starts.toISOString(),
      url: URLS.censusSchedule, sourceName: "Census Bureau",
      referencePeriod: referenceFromText(m[7]) ?? referenceBefore(starts, 1),
      veryImportant: false, resultStatus: "unverified",
      resultNote: "Census result API path not verified in this slice; warning only.",
    }));
  }
  return dedupeEvents(events);
}

export function parseEiaExceptions(html: string): Map<string, Date> {
  const text = stripHtml(html);
  const out = new Map<string, Date>();
  const re = /\b(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{1,2}),\s*(\d{4})\s*\|\s*(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{1,2}),\s*(\d{4})\s*\|\s*[A-Za-z]+\s*\|\s*(\d{1,2}):(\d{2})\s*(a\.m\.|p\.m\.)/gi;
  for (const m of Array.from(text.matchAll(re))) {
    let hour = Number(m[8]) % 12;
    if (/p/i.test(m[10])) hour += 12;
    const weekEnding = `${m[3]}-${String(MONTHS[m[1].toLowerCase()]).padStart(2, "0")}-${String(Number(m[2])).padStart(2, "0")}`;
    out.set(weekEnding, zonedTimeToUtc(Number(m[6]), MONTHS[m[4].toLowerCase()], Number(m[5]), hour, Number(m[9]), "America/New_York"));
  }
  return out;
}

export function generateEiaEvents(now: Date, exceptions = new Map<string, Date>(), weeks = 10): EconomicEvent[] {
  const events: EconomicEvent[] = [];
  // Week ending Friday; standard release following Wednesday 10:30 ET.
  const cursor = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  while (cursor.getUTCDay() !== 5) cursor.setUTCDate(cursor.getUTCDate() + 1);
  for (let i = -1; i < weeks; i++) {
    const friday = new Date(cursor.getTime() + i * 7 * 86400_000);
    const key = friday.toISOString().slice(0, 10);
    const wednesday = new Date(friday.getTime() + 5 * 86400_000);
    const starts = exceptions.get(key) ?? zonedTimeToUtc(
      wednesday.getUTCFullYear(), wednesday.getUTCMonth() + 1, wednesday.getUTCDate(),
      10, 30, "America/New_York");
    events.push(event({
      id: `eia-crude-inventories:${starts.toISOString()}`,
      provider: "official", sourceId: "eia",
      title: "Crude Oil Inventories", titleFa: "موجودی نفت خام آمریکا",
      currency: "USD", impact: "high", startsAt: starts.toISOString(),
      url: URLS.eiaSchedule, sourceName: "EIA",
      referencePeriod: key, veryImportant: false,
      resultStatus: "key-required",
      resultNote: "EIA result values require a free EIA API key.",
    }));
  }
  return events;
}

export function parseEiaApi(payload: unknown): Array<{ period: string; value: number }> {
  const rows = (payload as any)?.response?.data ?? [];
  return rows.map((r: any) => ({ period: String(r.period ?? ""), value: Number(r.value) }))
    .filter((r: any) => r.period && Number.isFinite(r.value))
    .sort((a: any, b: any) => a.period.localeCompare(b.period));
}
export function enrichEiaEvents(events: EconomicEvent[], payload: unknown): EconomicEvent[] {
  const rows = parseEiaApi(payload); // thousand barrels
  return events.map((ev) => {
    if (ev.sourceId !== "eia") return ev;
    const idx = rows.findIndex((r) => r.period === ev.referencePeriod);
    if (idx < 0) {
      const latest = rows.at(-1), prior = rows.at(-2);
      return { ...ev, ...(latest && prior
        ? { previous: `Crude stocks ${signed((latest.value - prior.value) / 1000, 1)}M bbl` } : {}),
        resultStatus: "pending-official-api" as const };
    }
    const change = idx > 0 ? (rows[idx].value - rows[idx - 1].value) / 1000 : undefined;
    const priorChange = idx > 1 ? (rows[idx - 1].value - rows[idx - 2].value) / 1000 : undefined;
    return { ...ev,
      ...(change !== undefined ? { actual: `Crude stocks ${signed(change, 1)}M bbl` } : {}),
      ...(priorChange !== undefined ? { previous: `Crude stocks ${signed(priorChange, 1)}M bbl` } : {}),
      resultStatus: change !== undefined ? "official" as const : "pending-official-api" as const };
  });
}

export function dedupeEvents(events: EconomicEvent[]): EconomicEvent[] {
  const byId = new Map<string, EconomicEvent>();
  for (const ev of events) byId.set(ev.id ?? `${ev.title}:${ev.startsAt}`, ev);
  return Array.from(byId.values()).sort((a, b) => a.startsAt.localeCompare(b.startsAt));
}

// ---------------- Fetch orchestration ----------------

type FetchFn = (url: string, init?: RequestInit) => Promise<Response>;
async function fetchText(fetchFn: FetchFn, url: string, init?: RequestInit): Promise<string> {
  const res = await fetchFn(url, {
    ...init,
    headers: { "User-Agent": "GMIB/1.0 (official economic calendar)", ...(init?.headers ?? {}) },
    signal: AbortSignal.timeout(12_000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return await res.text();
}

export async function fetchOfficialCalendar(
  env: Record<string, string | undefined>,
  now = new Date(),
  fetchFn: FetchFn = fetch,
): Promise<OfficialCalendarResult> {
  const sources: OfficialSourceStatus[] = [];
  let events: EconomicEvent[] = [];
  const year = now.getUTCFullYear();
  const status = (s: OfficialSourceStatus) => sources.push(s);

  // BLS schedule + API (key optional; keyless quota is small, cache upstream).
  try {
    let bls = parseBlsIcs(await fetchText(fetchFn, URLS.blsIcs));
    try {
      const body: Record<string, unknown> = {
        seriesid: ["CES0000000001", "LNS14000000", "CUSR0000SA0", "JTSJOL"],
        startyear: String(year - 1), endyear: String(year + 1),
      };
      if (env.BLS_API_KEY) body.registrationkey = env.BLS_API_KEY;
      const payload = JSON.parse(await fetchText(fetchFn, URLS.blsApi, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
      }));
      bls = enrichBlsEvents(bls, payload, now);
      status({ source: "bls", name: "BLS", schedule: "active", result: "delayed",
        detail: env.BLS_API_KEY ? "Schedule + API active; API lags publication by one day. PPI result unverified."
          : "Schedule + keyless API active (small quota); API lags publication by one day. PPI result unverified.",
        url: URLS.blsIcs });
    } catch {
      status({ source: "bls", name: "BLS", schedule: "active", result: "unavailable",
        detail: "Schedule active; BLS API unavailable this cycle, warnings only.", url: URLS.blsIcs });
    }
    events.push(...bls);
  } catch {
    status({ source: "bls", name: "BLS", schedule: "unavailable", result: "unavailable",
      detail: "BLS ICS schedule unavailable this cycle.", url: URLS.blsIcs });
  }

  // BEA schedule; results only with free UserID.
  try {
    const [current, next] = await Promise.all([
      fetchText(fetchFn, URLS.beaSchedule),
      fetchText(fetchFn, URLS.beaNext).catch(() => ""),
    ]);
    let bea = dedupeEvents([...parseBeaSchedule(current, year), ...parseBeaSchedule(next, year + 1)]);
    if (env.BEA_API_KEY) {
      try {
        const api = (table: string, freq: string) =>
          `https://apps.bea.gov/api/data/?UserID=${encodeURIComponent(env.BEA_API_KEY!)}&method=GetData&datasetname=NIPA&TableName=${table}&Frequency=${freq}&Year=${year - 1},${year},${year + 1}&ResultFormat=JSON`;
        const [gdp, pce] = await Promise.all([
          fetchText(fetchFn, api("T10101", "Q")).then(JSON.parse),
          fetchText(fetchFn, api("T20804", "M")).then(JSON.parse),
        ]);
        bea = enrichBeaEvents(bea, gdp, pce);
        status({ source: "bea", name: "BEA", schedule: "active", result: "active",
          detail: "Schedule + API active. " + OFFICIAL_CALENDAR_NOTICES[2], url: URLS.beaSchedule });
      } catch {
        status({ source: "bea", name: "BEA", schedule: "active", result: "unavailable",
          detail: "Schedule active; BEA API unavailable this cycle.", url: URLS.beaSchedule });
      }
    } else {
      status({ source: "bea", name: "BEA", schedule: "active", result: "key-required",
        detail: "Warnings active; GDP/PCE results need a free BEA API UserID (BEA_API_KEY).", url: URLS.beaSchedule });
    }
    events.push(...bea);
  } catch {
    status({ source: "bea", name: "BEA", schedule: "unavailable", result: "unavailable",
      detail: "BEA schedule unavailable this cycle.", url: URLS.beaSchedule });
  }

  // Federal Reserve.
  try {
    let fed = parseFomcCalendar(await fetchText(fetchFn, URLS.fedCalendar));
    try {
      const rss = await fetchText(fetchFn, URLS.fedRss);
      const html: Record<string, string> = {};
      for (const item of parseRss(rss).filter((i) => /monetary\d{8}a\.htm/.test(i.link)).slice(0, 4)) {
        html[item.link] = await fetchText(fetchFn, item.link).catch(() => "");
      }
      fed = enrichFedEvents(fed, rss, html);
      status({ source: "federal-reserve", name: "Federal Reserve", schedule: "active", result: "active",
        detail: "FOMC schedule + official statement RSS active; no key needed.", url: URLS.fedCalendar });
    } catch {
      status({ source: "federal-reserve", name: "Federal Reserve", schedule: "active", result: "unavailable",
        detail: "FOMC schedule active; statement feed unavailable this cycle.", url: URLS.fedCalendar });
    }
    events.push(...fed);
  } catch {
    status({ source: "federal-reserve", name: "Federal Reserve", schedule: "unavailable", result: "unavailable",
      detail: "FOMC calendar unavailable this cycle.", url: URLS.fedCalendar });
  }

  // ECB.
  try {
    let ecb = parseEcbCalendar(await fetchText(fetchFn, URLS.ecbCalendar));
    try {
      const rss = await fetchText(fetchFn, URLS.ecbRss);
      const html: Record<string, string> = {};
      for (const item of parseRss(rss).filter((i) => /monetary policy decisions/i.test(i.title)).slice(0, 3)) {
        html[item.link] = await fetchText(fetchFn, item.link).catch(() => "");
      }
      ecb = enrichEcbEvents(ecb, rss, html);
      status({ source: "ecb", name: "ECB", schedule: "active", result: "active",
        detail: "Governing Council schedule + official press RSS active; no key needed.", url: URLS.ecbCalendar });
    } catch {
      status({ source: "ecb", name: "ECB", schedule: "active", result: "unavailable",
        detail: "ECB schedule active; press feed unavailable this cycle.", url: URLS.ecbCalendar });
    }
    events.push(...ecb);
  } catch {
    status({ source: "ecb", name: "ECB", schedule: "unavailable", result: "unavailable",
      detail: "ECB calendar unavailable this cycle.", url: URLS.ecbCalendar });
  }

  // Census: schedule warnings only until result path is verified.
  try {
    const census = parseCensusSchedule(await fetchText(fetchFn, URLS.censusSchedule), year);
    events.push(...census);
    status({ source: "census", name: "Census Bureau",
      schedule: census.length ? "active" : "unavailable", result: "unverified",
      detail: census.length
        ? "Retail/housing warnings active; result API path unverified, so no Census result alerts. " + OFFICIAL_CALENDAR_NOTICES[3]
        : "Census schedule page yielded no retail/housing events this cycle.",
      url: URLS.censusSchedule });
  } catch {
    status({ source: "census", name: "Census Bureau", schedule: "unavailable", result: "unverified",
      detail: "Census schedule unavailable this cycle.", url: URLS.censusSchedule });
  }

  // EIA weekly petroleum: generated standard schedule + official exceptions.
  try {
    const exceptions = parseEiaExceptions(await fetchText(fetchFn, URLS.eiaSchedule).catch(() => ""));
    let eia = generateEiaEvents(now, exceptions);
    if (env.EIA_API_KEY) {
      try {
        const url = "https://api.eia.gov/v2/petroleum/stoc/wstk/data/?frequency=weekly&data[0]=value" +
          "&facets[series][]=WCESTUS1&sort[0][column]=period&sort[0][direction]=desc&offset=0&length=12";
        const payload = JSON.parse(await fetchText(fetchFn, url, {
          headers: { "X-Api-Key": env.EIA_API_KEY },
        }));
        eia = enrichEiaEvents(eia, payload);
        status({ source: "eia", name: "EIA", schedule: "active", result: "active",
          detail: "Weekly Petroleum Status schedule + API active.", url: URLS.eiaSchedule });
      } catch {
        status({ source: "eia", name: "EIA", schedule: "active", result: "unavailable",
          detail: "Schedule active; EIA API unavailable this cycle.", url: URLS.eiaSchedule });
      }
    } else {
      status({ source: "eia", name: "EIA", schedule: "active", result: "key-required",
        detail: "Warnings active; crude-stock results need a free EIA API key (EIA_API_KEY).", url: URLS.eiaSchedule });
    }
    events.push(...eia);
  } catch {
    status({ source: "eia", name: "EIA", schedule: "unavailable", result: "unavailable",
      detail: "EIA schedule unavailable this cycle.", url: URLS.eiaSchedule });
  }

  const from = now.getTime() - 4 * 86400_000;
  const to = now.getTime() + 45 * 86400_000;
  events = dedupeEvents(events)
    .filter((ev) => {
      const at = new Date(ev.startsAt).getTime();
      return at >= from && at <= to;
    })
    .map((ev) => ({ ...ev, forecast: undefined }));
  return { events, sources, notices: OFFICIAL_CALENDAR_NOTICES };
}

export { MONTH_NAMES };

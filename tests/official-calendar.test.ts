import { describe, expect, it } from "vitest";
import {
  enrichBeaEvents, enrichBlsEvents, enrichEcbEvents, enrichEiaEvents,
  enrichFedEvents, fetchOfficialCalendar, generateEiaEvents,
  parseBeaSchedule, parseBlsIcs, parseCensusSchedule, parseEcbCalendar,
  parseFomcCalendar, zonedTimeToUtc,
} from "../supabase/functions/_shared/official-calendar";
import { calendarAlertPhase, calendarEventKey } from "../supabase/functions/_shared/economic-calendar";
import { formatCalendarAlert } from "../supabase/functions/_shared/alerts";

const BLS_ICS = `BEGIN:VCALENDAR
BEGIN:VEVENT
DTSTART;TZID=US-Eastern:20270108T083000
SUMMARY:Employment Situation
END:VEVENT
BEGIN:VEVENT
DTSTART;TZID=US-Eastern:20270113T083000
SUMMARY:Consumer Price Index
END:VEVENT
BEGIN:VEVENT
DTSTART;TZID=US-Eastern:20270114T083000
SUMMARY:Producer Price Index
END:VEVENT
BEGIN:VEVENT
DTSTART;TZID=US-Eastern:20270105T100000
SUMMARY:Job Openings and Labor Turnover Survey
END:VEVENT
END:VCALENDAR`;

describe("official calendar parsers", () => {
  it("converts agency wall-clock times across DST zones", () => {
    expect(zonedTimeToUtc(2027, 1, 8, 8, 30, "America/New_York").toISOString())
      .toBe("2027-01-08T13:30:00.000Z");
    expect(zonedTimeToUtc(2027, 7, 8, 8, 30, "America/New_York").toISOString())
      .toBe("2027-07-08T12:30:00.000Z");
    expect(zonedTimeToUtc(2027, 2, 4, 14, 15, "Europe/Berlin").toISOString())
      .toBe("2027-02-04T13:15:00.000Z");
  });

  it("parses BLS ICS canonical events with GMIB impact and no forecast", () => {
    const events = parseBlsIcs(BLS_ICS);
    expect(events).toHaveLength(4);
    expect(events.find((e) => e.id?.startsWith("bls-employment"))).toMatchObject({
      currency: "USD", impact: "high", veryImportant: true,
      referencePeriod: "2026-12", sourceName: "BLS",
    });
    expect(events.every((e) => e.forecast === undefined)).toBe(true);
    expect(calendarEventKey(events[0])).toContain("calendar:bls-");
  });

  it("BLS result waits for API period and PPI stays warning-only", () => {
    const events = parseBlsIcs(BLS_ICS);
    const payload = { Results: { series: [
      { seriesID: "CES0000000001", data: [
        { year: "2026", period: "M12", value: "159300" },
        { year: "2026", period: "M11", value: "159100" },
        { year: "2026", period: "M10", value: "158950" },
      ] },
      { seriesID: "LNS14000000", data: [
        { year: "2026", period: "M12", value: "4.1" },
        { year: "2026", period: "M11", value: "4.2" },
      ] },
      { seriesID: "CUSR0000SA0", data: [
        { year: "2026", period: "M12", value: "320.6" },
        { year: "2026", period: "M11", value: "319.7" },
        { year: "2026", period: "M10", value: "318.9" },
      ] },
      { seriesID: "JTSJOL", data: [
        { year: "2026", period: "M11", value: "7600" },
        { year: "2026", period: "M10", value: "7500" },
      ] },
    ] } };
    const enriched = enrichBlsEvents(events, payload, new Date("2027-01-09T15:00:00Z"));
    expect(enriched.find((e) => e.id?.startsWith("bls-employment"))?.actual)
      .toContain("NFP +200K");
    expect(enriched.find((e) => e.id?.startsWith("bls-cpi"))?.actual).toContain("CPI +0.28%");
    expect(enriched.find((e) => e.id?.startsWith("bls-ppi"))).toMatchObject({
      resultStatus: "unverified",
    });
    const delayed = enrichBlsEvents(events, { Results: { series: [] } },
      new Date("2027-01-08T15:00:00Z"));
    expect(delayed.find((e) => e.id?.startsWith("bls-employment"))?.resultStatus)
      .toBe("delayed-official-api");
    // Result phase remains available next day for the BLS API lag.
    const nfp = enriched.find((e) => e.id?.startsWith("bls-employment"))!;
    expect(calendarAlertPhase(nfp, new Date("2027-01-09T15:00:00Z"))).toBe("result");
  });

  it("parses BEA GDP/PCE and attaches only API actual/previous", () => {
    const html = `<table>
      <tr><td>January 28 8:30 AM</td><td>News</td><td>GDP (Advance Estimate), 4th Quarter and Year 2026</td></tr>
      <tr><td>January 28 8:30 AM</td><td>News</td><td>Personal Income and Outlays, December 2026</td></tr>
      <tr><td>February 4 8:30 AM</td><td>News</td><td>U.S. International Trade in Goods and Services, December 2026</td></tr>
    </table>`;
    const events = parseBeaSchedule(html, 2027);
    expect(events).toHaveLength(2);
    expect(events[0].resultStatus).toBe("key-required");
    const enriched = enrichBeaEvents(events,
      { BEAAPI: { Results: { Data: [
        { TimePeriod: "2026Q4", DataValue: "2.4", LineDescription: "Gross domestic product" },
        { TimePeriod: "2026Q3", DataValue: "2.1", LineDescription: "Gross domestic product" },
      ] } } },
      { BEAAPI: { Results: { Data: [
        { TimePeriod: "2026M12", DataValue: "0.3", LineDescription: "PCE price index" },
        { TimePeriod: "2026M11", DataValue: "0.2", LineDescription: "PCE price index" },
      ] } } });
    expect(enriched.map((e) => e.actual)).toEqual(["Real GDP +2.4%", "PCE price index +0.3%"]);
  });

  it("parses FOMC (excluding 2027 strategy meeting) and ECB Day 2", () => {
    const fed = parseFomcCalendar(`
      <h4>2027 FOMC Meetings</h4>
      <p><strong>January</strong>, 26-27, <strong>March</strong>, 16-17*,
      <strong>October</strong>, 26-27 Monetary Policy Strategy Meeting
      <strong>November</strong> 16-17*</p>
      <p>Note: A two-day meeting is scheduled for January 25-26, 2028.</p>`);
    // One decision per meeting, on day 2 at 14:00 ET. The trailing note
    // about January 2028 must not create a phantom 2027-01-26 decision.
    expect(fed.map((e) => e.startsAt)).toEqual([
      "2027-01-27T19:00:00.000Z", "2027-03-17T18:00:00.000Z",
      "2027-11-17T19:00:00.000Z",
    ]);
    const ecb = parseEcbCalendar(`
      <p>03/02/2027</p><p>Governing Council: monetary policy meeting (Day 1)</p>
      <p>04/02/2027</p><p>Governing Council: monetary policy meeting (Day 2), followed by press conference</p>`);
    expect(ecb).toHaveLength(1);
    expect(ecb[0].startsAt).toBe("2027-02-04T13:15:00.000Z");
  });

  it("attaches Fed/ECB official statement rates as actual/previous", () => {
    const fedEvent = parseFomcCalendar("<h4>2027 FOMC Meetings</h4><p>January, 26-27</p>");
    const fedRss = `<rss><channel>
      <item><title>Federal Open Market Committee statement</title>
      <link>https://www.federalreserve.gov/newsevents/pressreleases/monetary20270127a.htm</link>
      <pubDate>Wed, 27 Jan 2027 19:00:00 GMT</pubDate><description>statement</description></item>
      <item><title>Federal Open Market Committee statement</title>
      <link>https://www.federalreserve.gov/newsevents/pressreleases/monetary20261209a.htm</link>
      <pubDate>Wed, 09 Dec 2026 19:00:00 GMT</pubDate><description>statement</description></item>
    </channel></rss>`;
    const fed = enrichFedEvents(fedEvent, fedRss, {
      "https://www.federalreserve.gov/newsevents/pressreleases/monetary20270127a.htm":
        "maintain the target range for the federal funds rate at 4.00 to 4.25 percent",
      "https://www.federalreserve.gov/newsevents/pressreleases/monetary20261209a.htm":
        "target range for the federal funds rate at 4.25 to 4.50 percent",
    });
    expect(fed[0]).toMatchObject({ actual: "Fed funds target 4.00–4.25%", previous: "Fed funds target 4.25–4.50%" });

    const ecbEvent = parseEcbCalendar("04/02/2027\nGoverning Council: monetary policy meeting (Day 2)");
    const ecbRss = `<rss><channel>
      <item><title>Monetary policy decisions</title><link>https://www.ecb.europa.eu/a</link>
      <pubDate>Thu, 04 Feb 2027 13:15:00 GMT</pubDate><description>x</description></item>
      <item><title>Monetary policy decisions</title><link>https://www.ecb.europa.eu/b</link>
      <pubDate>Thu, 17 Dec 2026 13:15:00 GMT</pubDate><description>x</description></item>
    </channel></rss>`;
    const ecb = enrichEcbEvents(ecbEvent, ecbRss, {
      "https://www.ecb.europa.eu/a": "deposit facility will be increased to 2.75%",
      "https://www.ecb.europa.eu/b": "deposit facility will be increased to 2.50%",
    });
    expect(ecb[0]).toMatchObject({ actual: "Deposit facility 2.75%", previous: "Deposit facility 2.50%" });
  });

  it("Census is warning-only and EIA result needs key/API value", () => {
    const census = parseCensusSchedule(
      "January 15, 2027 8:30 a.m.\nAdvance Monthly Sales for Retail and Food Services, December 2026",
      2027);
    expect(census[0]).toMatchObject({ title: "Retail Sales", resultStatus: "unverified" });

    const eia = generateEiaEvents(new Date("2026-12-24T12:00:00Z"), new Map(), 2);
    expect(eia[0].resultStatus).toBe("key-required");
    const enriched = enrichEiaEvents(eia, { response: { data: [
      { period: eia[1].referencePeriod, value: 420000 },
      { period: eia[0].referencePeriod, value: 425000 },
      { period: "2026-12-11", value: 423000 },
    ] } });
    expect(enriched[1].actual).toContain("Crude stocks -5.0M bbl");
  });

  it("official alert format: textbox, source hyperlink, hashtags, no forecast/RSS", () => {
    const text = formatCalendarAlert({
      lang: "fa", kind: "warning30", title: "Non-Farm Payrolls",
      titleFa: "اشتغال بخش غیرکشاورزی آمریکا (NFP)", currency: "USD",
      timeText: "جمعه ۱۷:۰۰", forecast: "180K", previous: "NFP +150K",
      sourceName: "BLS RSS", url: "https://www.bls.gov/news.release/empsit.htm",
      market: "economy", official: true, impact: "🔴 بالا",
    });
    expect(text).toContain("<blockquote>");
    expect(text).toContain('<a href="https://www.bls.gov/news.release/empsit.htm">\u2066BLS\u2069</a>');
    expect(text).not.toContain("180K");
    expect(text).not.toContain("RSS");
    expect(text).toContain("#اقتصاد #تقویم_اقتصادی #اخبار_بازار #GMIB");
  });

  it("fetch orchestration partial-fails safely and reports key states", async () => {
    const fakeFetch = async (url: string) => {
      const ok = (body: string) => new Response(body, { status: 200 });
      if (url.includes("bls.ics")) return ok(BLS_ICS);
      if (url.includes("api.bls.gov")) return ok(JSON.stringify({ Results: { series: [] } }));
      if (url.includes("bea.gov/news/schedule/full")) return ok(
        "January 28 8:30 AM\nGDP (Advance Estimate), 4th Quarter 2026");
      if (url.includes("bea.gov/news/schedule/next-year")) return ok("");
      if (url.includes("fomccalendars")) return ok("<h4>2027 FOMC Meetings</h4><p>January, 26-27</p>");
      if (url.includes("press_monetary")) return ok("<rss><channel></channel></rss>");
      if (url.includes("mgcgc")) return ok("04/02/2027\nGoverning Council: monetary policy meeting (Day 2)");
      if (url.includes("ecb.europa.eu/rss")) return ok("<rss><channel></channel></rss>");
      if (url.includes("census.gov")) return new Response("no", { status: 503 });
      if (url.includes("eia.gov")) return ok("");
      return new Response("no", { status: 404 });
    };
    const result = await fetchOfficialCalendar({}, new Date("2026-12-24T12:00:00Z"), fakeFetch as any);
    expect(result.events.length).toBeGreaterThan(5);
    expect(result.events.every((e) => e.forecast === undefined)).toBe(true);
    expect(result.sources.find((s) => s.source === "bea")?.result).toBe("key-required");
    expect(result.sources.find((s) => s.source === "eia")?.result).toBe("key-required");
    expect(result.sources.find((s) => s.source === "census")?.schedule).toBe("unavailable");
    expect(result.notices.join(" ")).toContain("Bureau of Economic Analysis");
  });
});

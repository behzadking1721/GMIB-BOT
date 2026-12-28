import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { normalizeAlertSettings } from "../supabase/functions/_shared/alerts.ts";
import { selectCalendarPinEvent } from "../supabase/functions/_shared/calendar-pin.ts";

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

describe("alert settings end-to-end wiring", () => {
  it("uses chats.breaking_news_enabled over stale alert_settings JSON", () => {
    expect(normalizeAlertSettings({ breaking_enabled: false }, true).breakingEnabled).toBe(true);
    expect(normalizeAlertSettings({ breaking_enabled: true }, false).breakingEnabled).toBe(false);
  });
  it("red pin selection is not silently limited to forex chats", () => {
    const event:any={id:"cpi",provider:"official",title:"CPI",currency:"USD",impact:"high",startsAt:"2026-12-29T02:30:00Z",sourceName:"BLS"};
    expect(selectCalendarPinEvent([event],["crypto"],[],new Date("2026-12-29T02:00:00Z"))?.event.id).toBe("cpi");
    expect(read("supabase/functions/worker-tick/index.ts")).not.toContain('settings.calendarEnabled &&\n      enabledMarkets.includes("forex")');
  });
  it("enabling red pin also enables calendar in Telegram and dashboard", () => {
    expect(read("supabase/functions/telegram-webhook/index.ts")).toContain("if (cfg.pinRedCalendarEvents) cfg.calendarEnabled = true");
    expect(read("app/dashboard/chats/page.tsx")).toContain("patch.pin_red_calendar_events === true ? { calendar_enabled: true }");
  });
  it("all five Telegram alert buttons have webhook handlers", () => {
    const settings=read("supabase/functions/_shared/telegram-settings.ts");
    const webhook=read("supabase/functions/telegram-webhook/index.ts");
    for (const callback of ["togglebreaking","togglecalendar","togglesharp","togglecalpin","togglepin"]) {
      expect(settings).toContain(`gmib:${callback}`);
      expect(webhook).toContain(callback);
    }
  });
});

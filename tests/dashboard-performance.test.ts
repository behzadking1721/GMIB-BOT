import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import {
  clearDashboardCache, readDashboardCache, writeDashboardCache,
} from "@/lib/dashboard-cache";

describe("dashboard readability and performance", () => {
  it("caches tab data only in memory for quick revisits", () => {
    clearDashboardCache();
    writeDashboardCache("schedules", { chats: [1] });
    expect(readDashboardCache("schedules")).toEqual({ chats: [1] });
    clearDashboardCache("schedules");
    expect(readDashboardCache("schedules")).toBeNull();
  });

  it("uses larger Persian text and brighter secondary colors", () => {
    const css = readFileSync("app/globals.css", "utf8");
    const tailwind = readFileSync("tailwind.config.ts", "utf8");
    expect(css).toContain("font-size: 17px");
    expect(css).toContain(".text-purple-400 { color: #d8ccff; }");
    expect(tailwind).toContain("xs: ['0.8125rem'");
    expect(tailwind).toContain("sm: ['0.9375rem'");
  });

  it("does not block slow tabs on a plain loading line", () => {
    for (const page of ["donations", "ai", "settings"]) {
      const source = readFileSync(`app/dashboard/${page}/page.tsx`, "utf8");
      expect(source).toContain("DashboardLoading");
      expect(source).toContain("readDashboardCache");
    }
  });
});

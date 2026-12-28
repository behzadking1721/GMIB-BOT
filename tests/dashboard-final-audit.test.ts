import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
const read = (p: string) => readFileSync(p, "utf8");
describe("final dashboard audit", () => {
  it("uses Persian shell, login and mobile labels", () => {
    const layout = read("app/dashboard/layout.tsx");
    expect(read("app/layout.tsx")).toContain('<html lang="fa">');
    expect(layout).toContain('short: "بازارها"');
    expect(layout).not.toContain("Loading your dashboard");
    expect(layout).not.toContain("Main Admin");
    expect(read("app/login/page.tsx")).toContain("حداقل ۸ نویسه");
    expect(read("app/not-found.tsx")).toContain("این صفحه پیدا نشد");
  });
  it("keeps admin-only tabs hidden from group admins", () => {
    const layout = read("app/dashboard/layout.tsx");
    for (const href of ["/dashboard/logs", "/dashboard/donations", "/dashboard/ai", "/dashboard/settings"])
      expect(layout).toContain(href);
    expect(layout).toContain('role === "main_admin"');
  });
});

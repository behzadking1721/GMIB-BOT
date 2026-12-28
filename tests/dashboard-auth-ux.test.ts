import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const layout = readFileSync("app/dashboard/layout.tsx", "utf8");
const login = readFileSync("app/login/page.tsx", "utf8");
const auth = readFileSync("lib/auth.tsx", "utf8");

describe("dashboard auth UX", () => {
  it("shows the current account and sign-out control on mobile", () => {
    expect(layout).toContain("md:hidden border-b");
    expect(layout).toContain("حساب فعلی");
    expect(layout).toContain("خروج / تعویض حساب");
    expect(layout).toContain("session.user?.email");
  });

  it("lets an already signed-in user switch accounts from login", () => {
    expect(login).toContain("الان با این حساب وارد هستی");
    expect(login).toContain("خروج و ورود با حساب دیگر");
    expect(login).toContain("ورود · Sign in");
    expect(login).toContain("ساخت حساب · Sign up");
  });

  it("distinguishes email-confirmation signup from an active session", () => {
    expect(auth).toContain("needsEmailConfirmation: !error && !data.session");
    expect(login).toContain("ایمیل تأیید را باز کن");
  });
});

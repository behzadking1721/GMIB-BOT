import { describe, expect, it } from "vitest";
import {
  authorizeOnboardingCallback,
  buildBotLinks,
  buildDefaultScheduleRows,
  buildOnboardingCallback,
  canClaimChannel,
  choicesFromChat,
  escapeTelegramHtml,
  inferOnboardingChoices,
  mergeDefaultSchedules,
  nextOnboardingStatus,
  onboardingWelcomeText,
  parseChannelClaimCommand,
  parseOnboardingCallback,
  safeDashboardUrl,
  settingsFromChoices,
  shouldAutoEnableOnTimeout,
  toggleOnboardingChoice,
} from "../supabase/functions/_shared/onboarding";

describe("onboarding choices", () => {
  it("maps gold and oil to commodities asset preferences", () => {
    expect(settingsFromChoices(["gold"])).toEqual({
      choices: ["gold"],
      enabledMarkets: ["commodities"],
      assetPreferences: { commodities: ["gold"] },
    });
    expect(settingsFromChoices(["crypto", "oil", "gold"]).enabledMarkets)
      .toEqual(["crypto", "commodities"]);
  });

  it("treats legacy commodities without prefs as gold and oil", () => {
    expect(choicesFromChat(["commodities"], {})).toEqual(["gold", "oil"]);
    expect(toggleOnboardingChoice(["commodities", "stocks"], {}, "gold")).toEqual({
      choices: ["oil"],
      enabledMarkets: ["stocks", "commodities"],
      assetPreferences: { commodities: ["oil"] },
    });
  });
});

describe("title inference", () => {
  it("infers Persian and English market titles", () => {
    expect(inferOnboardingChoices("سیگنال کریپتو و بیت کوین")).toMatchObject({
      choices: ["crypto"], confident: true,
    });
    expect(inferOnboardingChoices("Forex EURUSD Daily")).toMatchObject({
      choices: ["forex"], confident: true,
    });
    expect(inferOnboardingChoices("طلا و نفت امروز")).toMatchObject({
      choices: ["gold", "oil"], confident: true,
    });
  });

  it("does not guess from ambiguous or generic titles", () => {
    expect(inferOnboardingChoices("Trading Friends")).toMatchObject({
      choices: [], confident: false, ambiguous: true,
    });
    expect(inferOnboardingChoices("Dollar and coin club").confident).toBe(false);
  });
});

describe("state and schedules", () => {
  it("keeps legacy chats out of onboarding", () => {
    expect(nextOnboardingStatus("legacy", "finish")).toBe("legacy");
    expect(nextOnboardingStatus("pending", "infer-timeout")).toBe("inferred");
    expect(nextOnboardingStatus("inferred", "change")).toBe("pending");
    expect(nextOnboardingStatus("inferred", "confirm-inference")).toBe("completed");
    expect(nextOnboardingStatus("completed", "disable")).toBe("disabled");
  });

  it("auto-enables only confident group inference after 24 hours", () => {
    const inference = inferOnboardingChoices("Crypto Signals");
    const base = { status: "pending" as const, startedAtMs: 0, inference };
    expect(shouldAutoEnableOnTimeout({ ...base, chatType: "supergroup", nowMs: 24 * 3600_000 })).toBe(true);
    expect(shouldAutoEnableOnTimeout({ ...base, chatType: "channel", nowMs: 48 * 3600_000 })).toBe(false);
    expect(shouldAutoEnableOnTimeout({ ...base, chatType: "group", nowMs: 3600_000 })).toBe(false);
  });

  it("builds idempotent 08:00 and 20:00 defaults without overwriting customs", () => {
    const defaults = buildDefaultScheduleRows("chat-1", ["crypto", "commodities"]);
    expect(defaults).toHaveLength(4);
    const existing = [{
      chat_id: "chat-1", report_type: "crypto", time_of_day: "08:00", enabled: false,
    }];
    const merged = mergeDefaultSchedules(existing, defaults);
    expect(merged).toHaveLength(4);
    expect(merged[0].enabled).toBe(false);
    expect(mergeDefaultSchedules(merged, defaults)).toHaveLength(4);
  });
});

describe("callbacks and channel security", () => {
  it("round-trips bounded callback data and rejects malformed values", () => {
    const data = buildOnboardingCallback("market", -1001234567890, "gold");
    expect(data.length).toBeLessThanOrEqual(64);
    expect(parseOnboardingCallback(data)).toEqual({
      action: "market", targetChatId: "-1001234567890", value: "gold",
    });
    expect(parseOnboardingCallback("ob:market:-100:stocks")).toBeNull();
    expect(parseOnboardingCallback("ob:finish:not-a-chat")).toBeNull();
  });

  it("allows only target admins and prevents cross-group mutation", () => {
    expect(authorizeOnboardingCallback({
      memberStatus: "member", callbackChatId: -100, callbackChatType: "supergroup", targetChatId: -100,
    }).allowed).toBe(false);
    expect(authorizeOnboardingCallback({
      memberStatus: "administrator", callbackChatId: -100, callbackChatType: "supergroup", targetChatId: -200,
    })).toEqual({ allowed: false, reason: "target-mismatch" });
    expect(authorizeOnboardingCallback({
      memberStatus: "creator", callbackChatId: 42, callbackChatType: "private", targetChatId: -200,
    }).allowed).toBe(true);
  });

  it("parses and authorizes channel claims only for verified channel admins", () => {
    expect(parseChannelClaimCommand("/claimchannel ABC123 @gmib_channel")).toEqual({
      code: "ABC123", target: "@gmib_channel",
    });
    expect(parseChannelClaimCommand("/claimchannel ABC123 not-a-channel")).toBeNull();
    expect(canClaimChannel({
      purpose: "channel", chatType: "channel", memberStatus: "administrator", codeValid: true,
    })).toBe(true);
    expect(canClaimChannel({
      purpose: "group", chatType: "channel", memberStatus: "administrator", codeValid: true,
    })).toBe(false);
    expect(canClaimChannel({
      purpose: "channel", chatType: "channel", memberStatus: "member", codeValid: true,
    })).toBe(false);
  });
});

describe("links and copy", () => {
  it("builds add/share links from a validated username", () => {
    const links = buildBotLinks("@GMIBBot", "fa");
    expect(links?.addToGroup).toBe("https://t.me/GMIBBot?startgroup=setup");
    expect(links?.addToChannel).toBe("https://t.me/GMIBBot?startchannel=setup");
    expect(links?.share).toContain("https://t.me/share/url?");
    expect(buildBotLinks("bad username")).toBeNull();
    expect(safeDashboardUrl("javascript:alert(1)")).toContain("https://");
  });

  it("escapes chat titles in HTML copy", () => {
    expect(escapeTelegramHtml('<Crypto & "Gold">')).toBe(
      "&lt;Crypto &amp; &quot;Gold&quot;&gt;",
    );
    const text = onboardingWelcomeText({
      lang: "en",
      title: "<Crypto>",
      inference: inferOnboardingChoices("Crypto"),
    });
    expect(text).toContain("&lt;Crypto&gt;");
    expect(text).not.toContain("<Crypto>");
  });
});

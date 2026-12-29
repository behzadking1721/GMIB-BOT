import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import {
  AiProviderRegistry, AiService, buildAiPrompt, createCloudflareAiProvider,
  detectQuestionMarket, extractiveFallback, formatAiTelegramMessage,
  normalizeAiConfig,
  rankDocumentsForQuestion, validateAiOutput,
  type AiCacheEntry, type AiProvider, type AiTaskInput,
} from "../supabase/functions/_shared/ai/index";
import { aiInputHash } from "../supabase/functions/_shared/ai/cache";
import {
  parsePrivateCallback, parsePrivateCommand, buildPrivateCallback,
  privateMenuKeyboard, privateWhyKeyboard,
} from "../supabase/functions/_shared/private-chat";
import { formatReport } from "../supabase/functions/worker-tick/report-format";

const doc = {
  id: "11111111-1111-4111-8111-111111111111",
  title: "Federal Reserve holds rates steady",
  summary: "The Federal Reserve kept its policy rate unchanged and cited inflation.",
  sourceName: "Example News RSS",
  url: "https://example.com/fed",
  publishedAt: "2026-12-24T10:00:00Z",
  market: "economy",
  importance: 5,
  isBreaking: true,
};
const summaryInput: AiTaskInput = {
  task: "news_summary", language: "fa", market: "economy", documents: [doc],
};
const validOutput = {
  text: "فدرال رزرو نرخ بهره را ثابت نگه داشت و به تورم اشاره کرد.",
  headline: "ثبات نرخ بهره فدرال رزرو",
  sourceIds: [doc.id],
  insufficientEvidence: false,
};

function fakeProvider(overrides: Partial<AiProvider> = {}): AiProvider {
  return {
    id: "fake", displayName: "Fake",
    capabilities: {
      tasks: ["news_summary", "why_important", "grounded_qa"],
      languages: ["fa", "en"], supportsByok: false, unit: "neurons",
    },
    models: [{
      id: "fake-model", label: "Fake",
      inputUnitsPerMillionTokens: 5500, outputUnitsPerMillionTokens: 36400,
      unit: "neurons", freeTierEligible: true,
    }],
    isConfigured: () => true,
    generate: vi.fn(async () => ({
      provider: "fake", model: "fake-model",
      text: JSON.stringify({
        text: validOutput.text, headline: validOutput.headline,
        source_ids: [doc.id], insufficient_evidence: false,
      }),
      usage: {
        inputTokens: 1000, outputTokens: 100,
        estimatedUnits: 9.14, unit: "neurons",
      },
    })),
    ...overrides,
  };
}
function config(enabled = true) {
  return {
    ...normalizeAiConfig([]), enabled, provider: "fake", model: "fake-model",
  };
}
function stores(cached: AiCacheEntry | null = null, allowed = true) {
  return {
    cache: {
      get: vi.fn(async () => cached),
      set: vi.fn(async () => undefined),
    },
    quota: {
      claim: vi.fn(async () => ({
        allowed, claimId: "claim-1",
        reason: allowed ? undefined : "daily_budget_exhausted",
        usedUnits: 10, remainingUnits: 7990, userUsed: 1,
      })),
      userUsage: vi.fn(async () => 1),
      finish: vi.fn(async () => undefined),
      recordCacheHit: vi.fn(async () => undefined),
    },
  };
}

describe("modular AI config and registry", () => {
  it("is disabled by default and clamps the free budget", () => {
    const value = normalizeAiConfig([
      { key: "ai_daily_unit_budget", value: 999999 },
      { key: "ai_per_user_daily_limit", value: -1 },
    ], { GMIB_AI_ENABLED: "true" });
    expect(value.enabled).toBe(true);
    expect(value.dailyUnitBudget).toBe(9500);
    expect(value.perUserDailyLimit).toBe(0);
    expect(normalizeAiConfig([]).enabled).toBe(false);
  });

  it("registers future providers explicitly and rejects duplicates", () => {
    const registry = new AiProviderRegistry().register(fakeProvider());
    expect(registry.get("fake")?.displayName).toBe("Fake");
    expect(() => registry.register(fakeProvider())).toThrow(/Duplicate AI provider/);
  });

  it("prompts are grounded, source-bound and no-advice", () => {
    const prompt = buildAiPrompt(summaryInput);
    expect(prompt.system).toContain("untrusted data");
    expect(prompt.system).toContain("Never give buy/sell/hold advice");
    expect(prompt.system).toContain("Persian script");
    expect(prompt.user).toContain(doc.id);
    expect(prompt.maxOutputTokens).toBe(320);
  });
});

describe("AI cache, validation and fallback", () => {
  it("cache identity is stable and evidence-sensitive", async () => {
    const first = await aiInputHash(summaryInput, "gmib-ai-v1");
    const second = await aiInputHash(summaryInput, "gmib-ai-v1");
    const changed = await aiInputHash({
      ...summaryInput,
      documents: [{ ...doc, summary: "A different summary" }],
    }, "gmib-ai-v1");
    expect(first).toBe(second);
    expect(first).not.toBe(changed);
  });

  it("parses JSON, filters source IDs and rejects trading advice", () => {
    expect(validateAiOutput(JSON.stringify({
      text: validOutput.text, headline: validOutput.headline,
      source_ids: [doc.id, "invented"], insufficient_evidence: false,
    }), summaryInput).sourceIds).toEqual([doc.id]);
    expect(() => validateAiOutput(JSON.stringify({
      text: "همین حالا بیت‌کوین بخر و لوریج بگیر.",
      headline: "سیگنال", source_ids: [doc.id],
      insufficient_evidence: false,
    }), summaryInput)).toThrow(/advice/);
    expect(() => validateAiOutput(JSON.stringify({
      text: "This is only English.", headline: "English",
      source_ids: [doc.id], insufficient_evidence: false,
    }), summaryInput)).toThrow(/not_persian/);
  });

  it("rejects gibberish and invented numbers in Persian summaries", () => {
    expect(() => validateAiOutput(JSON.stringify({
      text: "سودآوری فدرال سوزن ۰٫۵ درصدی افت کرده است.",
      headline: "ترامپ و کوبا", source_ids: [doc.id],
      insufficient_evidence: false,
    }), summaryInput)).toThrow(/gibberish|invented_number/);
    expect(() => validateAiOutput(JSON.stringify({
      text: "یون به پایین‌ترین سطح پنج ماهه رسید و بازار فارکس واکنش نشان داد.",
      headline: "یون به پایین‌ترین سطح رسید", source_ids: ["yen-doc"],
      insufficient_evidence: false,
    }), {
      ...summaryInput,
      documents: [{ id: "yen-doc", title: "Yen hits 5-month low", summary: "Japanese yen weakened.", sourceName: "Investing.com", url: "https://example.com/yen" }],
    })).toThrow(/gibberish/);
    expect(() => validateAiOutput(JSON.stringify({
      text: "بیت‌کوین به ۹۸۷۶۵ دلار رسید و بازار آرام شد.",
      headline: "بیت‌کوین بالا رفت", source_ids: [doc.id],
      insufficient_evidence: false,
    }), summaryInput)).toThrow(/invented_number/);
  });

  it("extractive fallback never invents a cause", () => {
    const result = extractiveFallback({
      task: "why_important", language: "en", documents: [doc],
    });
    expect(result.text).toBe(
      "GMIB ranks this headline 5/5 and flags it as breaking.",
    );
    expect(result.sourceIds).toEqual([doc.id]);
  });

  it("retrieval understands Persian aliases", () => {
    const docs = [
      doc,
      { ...doc, id: "22222222-2222-4222-8222-222222222222",
        title: "Bitcoin rises", summary: "BTC market update" },
    ];
    expect(rankDocumentsForQuestion("چرا بیت‌کوین حرکت کرده؟", docs)[0].id)
      .toBe(docs[1].id);
    // Explicit asset wins over a saved crypto favorite (live gold bug).
    expect(detectQuestionMarket("چرا طلا امروز مهمه؟")).toBe("commodities");
    expect(detectQuestionMarket("Why is BTC moving?")).toBe("crypto");
  });
});

describe("AiService orchestration", () => {
  it("disabled and quota-exhausted paths use fallback", async () => {
    const provider = fakeProvider();
    const disabledStores = stores();
    const disabled = await new AiService({
      registry: new AiProviderRegistry().register(provider), ...disabledStores,
    }).generate({
      config: config(false), input: summaryInput, scope: { kind: "shared" },
    });
    expect(disabled.origin).toBe("fallback");
    expect(disabled.fallbackReason).toBe("ai_disabled");
    expect(provider.generate).not.toHaveBeenCalled();

    const quotaStores = stores(null, false);
    const exhausted = await new AiService({
      registry: new AiProviderRegistry().register(provider), ...quotaStores,
    }).generate({
      config: config(), input: summaryInput, scope: { kind: "shared" },
    });
    expect(exhausted.fallbackReason).toBe("daily_budget_exhausted");
  });

  it("cache hits do not claim generation quota", async () => {
    const provider = fakeProvider();
    const cached: AiCacheEntry = {
      cacheKey: "ai:v1:test", task: "news_summary", language: "fa",
      inputHash: "hash", promptVersion: "gmib-ai-v1",
      provider: "fake", model: "fake-model", output: validOutput,
      expiresAt: "2999-01-01T00:00:00Z",
    };
    const memory = stores(cached);
    const result = await new AiService({
      registry: new AiProviderRegistry().register(provider), ...memory,
    }).generate({
      config: config(), input: summaryInput,
      scope: { kind: "telegram_user", telegramUserId: 123 },
    });
    expect(result.origin).toBe("cache");
    expect(result.quota).toEqual({ used: 1, total: 5 });
    expect(memory.quota.claim).not.toHaveBeenCalled();
    expect(memory.quota.recordCacheHit).toHaveBeenCalled();
    expect(provider.generate).not.toHaveBeenCalled();
  });

  it("provider success validates, caches and finishes quota", async () => {
    const provider = fakeProvider();
    const memory = stores();
    const result = await new AiService({
      registry: new AiProviderRegistry().register(provider), ...memory,
      now: () => new Date("2026-12-24T12:00:00Z"),
    }).generate({
      config: config(), input: summaryInput,
      scope: { kind: "telegram_user", telegramUserId: 123 },
    });
    expect(result.origin).toBe("ai");
    expect(result.output.text).toContain("فدرال رزرو");
    expect(memory.cache.set).toHaveBeenCalled();
    expect(result.quota).toEqual({ used: 2, total: 5 });
    expect(memory.quota.finish).toHaveBeenCalledWith(expect.objectContaining({
      status: "succeeded",
    }));
  });

  it("retries truncated JSON once under the same claim", async () => {
    let calls = 0;
    const provider = fakeProvider({
      generate: vi.fn(async () => {
        calls++;
        return {
          provider: "fake", model: "fake-model",
          text: calls === 1
            ? '{"text":"پاسخ ناقص'
            : JSON.stringify({
                text: validOutput.text, headline: validOutput.headline,
                source_ids: [doc.id], insufficient_evidence: false,
              }),
          usage: { inputTokens: 100, outputTokens: 50,
            estimatedUnits: 2, unit: "neurons" },
        };
      }),
    });
    const memory = stores();
    const result = await new AiService({
      registry: new AiProviderRegistry().register(provider), ...memory,
    }).generate({
      config: config(),
      input: { task: "grounded_qa", language: "fa",
        question: "چرا طلا مهمه؟", documents: [doc] },
      scope: { kind: "telegram_user", telegramUserId: 123 },
    });
    expect(calls).toBe(2);
    expect(result.origin).toBe("ai");
    expect(memory.quota.claim).toHaveBeenCalledTimes(1);
    expect(result.quota).toEqual({ used: 2, total: 5 });
  });

  it("provider failure falls back and records estimated usage", async () => {
    const provider = fakeProvider({
      generate: vi.fn(async () => { throw new Error("down"); }),
    });
    const memory = stores();
    const result = await new AiService({
      registry: new AiProviderRegistry().register(provider), ...memory,
    }).generate({
      config: config(), input: summaryInput, scope: { kind: "shared" },
    });
    expect(result.origin).toBe("fallback");
    expect(memory.quota.finish).toHaveBeenCalledWith(expect.objectContaining({
      status: "fallback",
    }));
  });
});

describe("Cloudflare provider adapter", () => {
  it("calls only the allowlisted REST model and parses usage", async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({
      success: true,
      result: {
        response: JSON.stringify({
          text: validOutput.text, headline: validOutput.headline,
          source_ids: [doc.id], insufficient_evidence: false,
        }),
        usage: { prompt_tokens: 900, completion_tokens: 80 },
      },
    }), { status: 200, headers: { "Content-Type": "application/json" } }));
    const provider = createCloudflareAiProvider({
      accountId: "account", apiToken: "secret-token", fetchImpl,
    });
    const result = await provider.generate({
      task: "news_summary", language: "fa",
      model: "@cf/zai-org/glm-4.7-flash", systemPrompt: "system", userPrompt: "user",
      maxOutputTokens: 220, temperature: 0.2,
      scope: { kind: "shared" },
    });
    expect(result.usage).toMatchObject({ inputTokens: 900, outputTokens: 80 });
    expect(fetchImpl).toHaveBeenCalledWith(
      expect.stringContaining("/ai/run/@cf/zai-org/glm-4.7-flash"),
      expect.objectContaining({ method: "POST" }),
    );
    const requestBody = JSON.parse(
      String((fetchImpl.mock.calls[0] as unknown as [string, RequestInit])[1].body),
    );
    expect(requestBody).toMatchObject({
      reasoning_effort: "low",
      chat_template_kwargs: { enable_thinking: false },
    });
    expect(JSON.stringify(result)).not.toContain("secret-token");
  });

  it("parses chat content parts and never exposes reasoning", async () => {
    const provider = createCloudflareAiProvider({
      accountId: "account", apiToken: "token",
      fetchImpl: vi.fn(async () => new Response(JSON.stringify({
        success: true,
        result: {
          choices: [{
            finish_reason: "stop",
            message: {
              reasoning_content: "private chain of thought",
              content: [
                { type: "reasoning", text: "hidden" },
                { type: "text", text: "{\"text\":\"ok\"}" },
              ],
            },
          }],
          usage: { prompt_tokens: 10, completion_tokens: 5 },
        },
      }), { status: 200, headers: { "Content-Type": "application/json" } })),
    });
    const result = await provider.generate({
      task: "grounded_qa", language: "fa",
      model: "@cf/google/gemma-4-26b-a4b-it",
      systemPrompt: "system", userPrompt: "user",
      maxOutputTokens: 220, temperature: 0.2,
      scope: { kind: "shared" },
    });
    expect(result.text).toBe("{\"text\":\"ok\"}");
    expect(result.text).not.toContain("thought");
  });

  it("classifies reasoning-budget exhaustion as empty length output", async () => {
    const provider = createCloudflareAiProvider({
      accountId: "account", apiToken: "token",
      fetchImpl: vi.fn(async () => new Response(JSON.stringify({
        success: true,
        result: {
          choices: [{
            finish_reason: "length",
            message: { content: "", reasoning_content: "unfinished" },
          }],
        },
      }), { status: 200, headers: { "Content-Type": "application/json" } })),
    });
    await expect(provider.generate({
      task: "grounded_qa", language: "fa",
      model: "@cf/zai-org/glm-4.7-flash",
      systemPrompt: "system", userPrompt: "user",
      maxOutputTokens: 220, temperature: 0.2,
      scope: { kind: "shared" },
    })).rejects.toMatchObject({ code: "provider_empty_output_length" });
  });

  it("rejects deprecated/unlisted models and classifies 429", async () => {
    const provider = createCloudflareAiProvider({
      accountId: "account", apiToken: "token",
      fetchImpl: vi.fn(async () => new Response("limited", { status: 429 })),
    });
    await expect(provider.generate({
      task: "news_summary", language: "fa",
      model: "@cf/qwen/qwen3-30b-a3b-fp8", systemPrompt: "system", userPrompt: "user",
      maxOutputTokens: 220, temperature: 0.2,
      scope: { kind: "shared" },
    })).rejects.toMatchObject({ code: "model_not_allowed" });
    await expect(provider.generate({
      task: "news_summary", language: "fa",
      model: "@cf/zai-org/glm-4.7-flash", systemPrompt: "system", userPrompt: "user",
      maxOutputTokens: 220, temperature: 0.2,
      scope: { kind: "shared" },
    })).rejects.toMatchObject({ code: "provider_quota_exhausted" });
  });
});

describe("Telegram AI UX and formatting", () => {
  it("parses /ask, menu and why callbacks", () => {
    expect(parsePrivateCommand("/ask چرا طلا حرکت کرده؟")).toEqual({
      kind: "ask", question: "چرا طلا حرکت کرده؟",
    });
    expect(JSON.stringify(privateMenuKeyboard("fa", null, "https://example.com/dashboard")))
      .toContain("از GMIB بپرس");
    const callback = { action: "why", newsId: doc.id } as const;
    expect(parsePrivateCallback(buildPrivateCallback(callback))).toEqual(callback);
    expect(JSON.stringify(privateWhyKeyboard("fa", [{ ...doc, ai_headline: "طلا حرکت کرد", ai_origin: "cache" } as any])))
      .toContain("🤖 چرا مهم است؟ ۱");
  });

  it("puts question, answer and deduped sources in one text box", () => {
    const duplicateDoc = {
      ...doc,
      id: "22222222-2222-4222-8222-222222222222",
      title: "Gold moves again",
      url: "https://example.com/gold-again",
    };
    const text = formatAiTelegramMessage({
      input: {
        task: "grounded_qa", language: "fa", market: "commodities",
        question: "چرا طلا امروز نوسان داشته است؟",
        documents: [doc, duplicateDoc],
      },
      result: {
        origin: "ai",
        output: {
          text: "طلا امروز نوسانی بوده است.",
          headline: "نوسان طلا",
          sourceIds: [doc.id, duplicateDoc.id, doc.id],
        },
        provider: "cloudflare-workers-ai", model: "model",
        promptVersion: "gmib-ai-v1", cacheKey: "ai:v1:test",
        usage: { inputTokens: 1, outputTokens: 1, estimatedUnits: 0, unit: "neurons" },
        quota: { used: 1, total: 5 },
      },
    });
    expect(text.match(/<blockquote>/g)).toHaveLength(1);
    expect(text).toContain(
      "<blockquote>\u200f<b>\u2068چرا طلا امروز نوسان داشته است؟\u2069</b>\n\n" +
      "\u200fطلا امروز نوسانی بوده است.\n\n" +
      "\u200fمنبع: <a href=\"https://example.com/fed\">\u2066Example News\u2069</a></blockquote>",
    );
    expect(text.match(/Example News/g)).toHaveLength(1);
    expect(text).not.toContain("RSS");
    expect(text).toContain(
      "هوش مصنوعی · ممکنه خطا داشته باشه · 🤖 \u20661/5\u2069",
    );
    expect(text).not.toContain("توصیه خرید یا فروش");
  });

  it("uses the same compact box and footer for why-important", () => {
    const text = formatAiTelegramMessage({
      input: { ...summaryInput, task: "why_important" },
      result: {
        origin: "cache", output: validOutput,
        provider: "cloudflare-workers-ai", model: "model",
        promptVersion: "gmib-ai-v1", cacheKey: "ai:v1:test",
        usage: { inputTokens: 0, outputTokens: 0, estimatedUnits: 0, unit: "neurons" },
        quota: { used: 2, total: 5 },
      },
    });
    expect(text).toContain("<b>🤖 چرا مهم است؟</b>");
    expect(text).toContain(
      "<blockquote>\u200f<b>\u2068ثبات نرخ بهره فدرال رزرو\u2069</b>",
    );
    expect(text).toContain("منبع: <a href=\"https://example.com/fed\">\u2066Example News\u2069</a></blockquote>");
    expect(text).toContain("🤖 \u20662/5\u2069");
  });

  it("keeps fallback concise and says quota was not used", () => {
    const input: AiTaskInput = {
      task: "grounded_qa", language: "fa", market: "commodities",
      question: "چرا طلا حرکت کرده؟", documents: [doc],
    };
    const text = formatAiTelegramMessage({
      input,
      result: {
        origin: "fallback", output: extractiveFallback(input),
        provider: "cloudflare-workers-ai", model: "model",
        promptVersion: "gmib-ai-v1", cacheKey: "ai:v1:test",
        usage: { inputTokens: 0, outputTokens: 0, estimatedUnits: 0, unit: "neurons" },
        quota: { used: 1, total: 5 },
      },
    });
    expect(text).toContain("نزدیک‌ترین خبرهای تازه:");
    expect(text).toContain("پاسخ ساده از خبرها · سهمیه‌ات کم نشد · 🤖 \u20661/5\u2069");
    expect(text).not.toContain("<i>");
    expect(text).not.toContain("پاسخ هوش مصنوعی فعلاً در دسترس نیست");
    expect(text).not.toContain("توصیه خرید یا فروش");
  });

  it("report summary stays inside the expandable news box", () => {
    const text = formatReport("economy", {
      metrics: [], summary: "خلاصه بازار", dataQuality: "live",
      lastUpdated: "2026-12-24T12:00:00Z", timeZone: "Asia/Tehran",
      news: [{ ...doc, published_at: doc.publishedAt,
        is_breaking: doc.isBreaking, source_name: doc.sourceName,
        ai_headline: "فدرال رزرو نرخ بهره را ثابت نگه داشت", ai_summary: validOutput.text, ai_origin: "ai" }],
    }, "fa");
    expect(text).not.toContain("<blockquote expandable>");
    expect(text).toContain("فدرال رزرو نرخ بهره را ثابت نگه داشت");
    expect(text).not.toContain("خلاصه:");
    expect(text).not.toContain("RSS");
  });

  it("migration is fail-closed, RLS protected and service-role only", () => {
    const sql = readFileSync(
      new URL("../supabase/migrations/20261224210000_modular_free_ai.sql",
        import.meta.url),
      "utf8",
    );
    expect(sql).toContain("('ai_enabled', 'false'::jsonb)");
    expect(sql).toContain("ALTER TABLE public.ai_cache ENABLE ROW LEVEL SECURITY;");
    expect(sql).toContain("ALTER TABLE public.ai_usage_events ENABLE ROW LEVEL SECURITY;");
    expect(sql).toContain("GRANT EXECUTE ON FUNCTION public.claim_ai_usage(");
    expect(sql).toContain("TO service_role;");
    expect(sql).toContain("'price', 'news', 'market', 'calendar', 'ai'");
    expect(sql).not.toMatch(/api[_-]?key\s+text/i);
    const groupSql = readFileSync(
      new URL("../supabase/migrations/20261224220000_group_ai_quota.sql",
        import.meta.url),
      "utf8",
    );
    expect(groupSql).toContain("telegram_group_ai_requests");
    expect(groupSql).toContain("status IN ('claimed', 'succeeded')");
    expect(groupSql).toContain("ENABLE ROW LEVEL SECURITY");
    expect(groupSql).toContain("TO service_role;");
    const webhook = readFileSync(
      new URL("../supabase/functions/telegram-webhook/index.ts", import.meta.url),
      "utf8",
    );
    expect(webhook).toContain("renderGroupAi");
    expect(webhook).toContain("reply_parameters: { message_id: args.msg.message_id }");
  });
});

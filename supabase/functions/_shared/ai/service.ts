import { aiCacheExpiry, aiCacheKey, aiInputHash } from "./cache.ts";
import type { AiConfig } from "./config.ts";
import { buildAiPrompt } from "./prompts.ts";
import { extractiveFallback } from "./providers/extractive.ts";
import { estimateUsage, utcDayKey } from "./quota.ts";
import type { AiProviderRegistry } from "./registry.ts";
import type {
  AiCacheStore, AiQuotaStore, AiScope, AiServiceResult, AiTaskInput,
  AiUsage,
} from "./types.ts";
import { validateAiOutput } from "./validation.ts";

const ZERO_USAGE: AiUsage = {
  inputTokens: 0,
  outputTokens: 0,
  estimatedUnits: 0,
  unit: "neurons",
};

export interface AiServiceDependencies {
  registry: AiProviderRegistry;
  cache: AiCacheStore;
  quota: AiQuotaStore;
  now?: () => Date;
}

/**
 * Orchestration only: cache -> quota claim -> provider -> validation ->
 * cache/usage. Provider adapters know nothing about Telegram or Supabase;
 * stores know nothing about prompts.
 */
export class AiService {
  constructor(private deps: AiServiceDependencies) {}

  async generate(args: {
    config: AiConfig;
    input: AiTaskInput;
    scope: AiScope;
  }): Promise<AiServiceResult> {
    const { config, input, scope } = args;
    const now = this.deps.now?.() ?? new Date();
    const inputHash = await aiInputHash(input, config.promptVersion);
    const cacheKey = aiCacheKey(inputHash);
    const fallback = (reason: string, provider = config.provider, model = config.model): AiServiceResult => ({
      output: extractiveFallback(input),
      origin: "fallback",
      provider,
      model,
      promptVersion: config.promptVersion,
      cacheKey,
      usage: ZERO_USAGE,
      fallbackReason: reason,
    });

    if (!config.enabled) return fallback("ai_disabled");
    if (!config.tasks[input.task]) return fallback("task_disabled");
    if (!input.documents.length && input.task !== "grounded_qa") {
      return fallback("no_documents");
    }

    const cached = await this.deps.cache.get(cacheKey).catch(() => null);
    if (cached && new Date(cached.expiresAt).getTime() > now.getTime()) {
      await this.deps.quota.recordCacheHit?.({
        provider: cached.provider,
        model: cached.model,
        task: input.task,
        scope,
      }).catch(() => undefined);
      return {
        output: cached.output,
        origin: "cache",
        provider: cached.provider,
        model: cached.model,
        promptVersion: cached.promptVersion,
        cacheKey,
        usage: ZERO_USAGE,
      };
    }

    const provider = this.deps.registry.get(config.provider);
    if (!provider) return fallback("provider_not_registered");
    if (!provider.capabilities.tasks.includes(input.task) ||
        !provider.capabilities.languages.includes(input.language)) {
      return fallback("provider_capability_missing", provider.id);
    }
    const model = provider.models.find((item) => item.id === config.model);
    if (!model) return fallback("model_not_allowed", provider.id);
    if (!provider.isConfigured()) {
      return fallback("provider_not_configured", provider.id, model.id);
    }
    if (config.dailyUnitBudget <= 0) {
      return fallback("daily_budget_zero", provider.id, model.id);
    }

    const prompt = buildAiPrompt(input);
    const estimated = estimateUsage({
      model,
      systemPrompt: prompt.system,
      userPrompt: prompt.user,
      maxOutputTokens: prompt.maxOutputTokens,
    });
    const claim: import("./types.ts").AiQuotaClaim = await this.deps.quota.claim({
      dayUtc: utcDayKey(now),
      provider: provider.id,
      model: model.id,
      task: input.task,
      scope,
      estimatedUnits: estimated.estimatedUnits,
      dailyUnitBudget: config.dailyUnitBudget,
      perUserDailyLimit: config.perUserDailyLimit,
    }).catch(() => ({ allowed: false, reason: "quota_store_unavailable" } as const));
    if (!claim.allowed || !claim.claimId) {
      return fallback(claim.reason ?? "quota_exhausted", provider.id, model.id);
    }

    try {
      const generated = await provider.generate({
        task: input.task,
        language: input.language,
        model: model.id,
        systemPrompt: prompt.system,
        userPrompt: prompt.user,
        maxOutputTokens: prompt.maxOutputTokens,
        temperature: prompt.temperature,
        scope,
        credentialRef: scope.credentialRef,
      });
      const output = validateAiOutput(generated.text, input);
      await this.deps.cache.set({
        cacheKey,
        task: input.task,
        language: input.language,
        inputHash,
        promptVersion: config.promptVersion,
        provider: generated.provider,
        model: generated.model,
        output,
        expiresAt: aiCacheExpiry(input.task, now),
      }).catch(() => undefined);
      await this.deps.quota.finish({
        claimId: claim.claimId,
        status: "succeeded",
        usage: generated.usage,
      }).catch(() => undefined);
      return {
        output,
        origin: "ai",
        provider: generated.provider,
        model: generated.model,
        promptVersion: config.promptVersion,
        cacheKey,
        usage: generated.usage,
      };
    } catch (error) {
      const code = String((error as { code?: string })?.code ??
        (error as Error)?.message ?? "provider_failed").slice(0, 120);
      await this.deps.quota.finish({
        claimId: claim.claimId,
        status: "fallback",
        usage: estimated,
        errorCode: code,
      }).catch(() => undefined);
      return fallback(code, provider.id, model.id);
    }
  }
}

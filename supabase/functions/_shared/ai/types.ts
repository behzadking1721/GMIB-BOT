// Provider-neutral AI contracts for GMIB.
//
// Bot/report code depends on these types and AiService only. A future
// BYOK or paid provider is added by implementing AiProvider and registering
// it; Telegram handlers, prompts, cache, quota, and formatting stay put.

export type AiLanguage = "fa" | "en";
export type AiTask = "news_summary" | "why_important" | "grounded_qa";
export type AiScopeKind = "shared" | "telegram_user" | "chat" | "dashboard_user";

/**
 * Who the generation is for. `credentialRef` is intentionally only an
 * opaque reference: raw BYOK keys must never travel through bot logic,
 * cache keys, logs, or provider-neutral request objects.
 */
export interface AiScope {
  kind: AiScopeKind;
  telegramUserId?: number;
  chatDbId?: string;
  dashboardUserId?: string;
  credentialRef?: string;
}

export interface AiSourceDocument {
  id: string;
  title: string;
  summary?: string | null;
  sourceName?: string | null;
  url?: string | null;
  publishedAt?: string | null;
  market?: string | null;
  importance?: number | null;
  isBreaking?: boolean | null;
}

export interface AiTaskInput {
  task: AiTask;
  language: AiLanguage;
  market?: string;
  question?: string;
  documents: AiSourceDocument[];
  /** Structured, already-verified facts (prices/calendar), never prose. */
  facts?: Record<string, unknown>;
}

export interface AiOutput {
  /** Main user-visible text. Plain text; formatting/escaping happens later. */
  text: string;
  /** Optional short title/headline translation for news_summary. */
  headline?: string;
  /** IDs from the supplied documents that support the output. */
  sourceIds: string[];
  /** True when the supplied evidence cannot answer the request. */
  insufficientEvidence?: boolean;
}

export interface AiUsage {
  inputTokens: number;
  outputTokens: number;
  /** Provider-specific billable unit estimate (Cloudflare Neurons today). */
  estimatedUnits: number;
  unit: string;
}

export interface AiProviderRequest {
  task: AiTask;
  language: AiLanguage;
  model: string;
  systemPrompt: string;
  userPrompt: string;
  maxOutputTokens: number;
  temperature: number;
  scope: AiScope;
  /** Opaque credential reference resolved only inside a provider adapter. */
  credentialRef?: string;
}

export interface AiProviderResult {
  /** Raw model text, normally JSON for GMIB tasks. */
  text: string;
  provider: string;
  model: string;
  usage: AiUsage;
}

export interface AiProviderCapabilities {
  tasks: AiTask[];
  languages: AiLanguage[];
  supportsByok: boolean;
  unit: string;
}

export interface AiProvider {
  readonly id: string;
  readonly displayName: string;
  readonly capabilities: AiProviderCapabilities;
  /** Models this adapter may use, with unit rates for quota estimation. */
  readonly models: AiModelDefinition[];
  isConfigured(): boolean;
  generate(request: AiProviderRequest): Promise<AiProviderResult>;
}

export interface AiModelDefinition {
  id: string;
  label: string;
  inputUnitsPerMillionTokens: number;
  outputUnitsPerMillionTokens: number;
  unit: string;
  freeTierEligible: boolean;
}

export type AiOrigin = "ai" | "cache" | "fallback";

export interface AiServiceResult {
  output: AiOutput;
  origin: AiOrigin;
  provider: string;
  model: string;
  promptVersion: string;
  cacheKey: string;
  usage: AiUsage;
  fallbackReason?: string;
  quota?: { used: number; total: number };
}

export interface AiCacheEntry {
  cacheKey: string;
  task: AiTask;
  language: AiLanguage;
  inputHash: string;
  promptVersion: string;
  provider: string;
  model: string;
  output: AiOutput;
  expiresAt: string;
}

export interface AiCacheStore {
  get(cacheKey: string): Promise<AiCacheEntry | null>;
  set(entry: AiCacheEntry): Promise<void>;
}

export interface AiQuotaClaim {
  allowed: boolean;
  claimId?: string;
  reason?: string;
  usedUnits?: number;
  remainingUnits?: number;
  /** Successful generations already used today by this Telegram user. */
  userUsed?: number;
}

export interface AiQuotaStore {
  claim(args: {
    dayUtc: string;
    provider: string;
    model: string;
    task: AiTask;
    scope: AiScope;
    estimatedUnits: number;
    dailyUnitBudget: number;
    perUserDailyLimit: number;
  }): Promise<AiQuotaClaim>;
  finish(args: {
    claimId: string;
    status: "succeeded" | "failed" | "fallback";
    usage: AiUsage;
    errorCode?: string;
  }): Promise<void>;
  userUsage?(args: {
    dayUtc: string;
    scope: AiScope;
  }): Promise<number>;
  recordCacheHit?(args: {
    provider: string;
    model: string;
    task: AiTask;
    scope: AiScope;
  }): Promise<void>;
}

/**
 * Future BYOK seam. Implementations resolve an opaque reference to a
 * provider credential server-side (encrypted storage / secret manager).
 * Slice 9 registers no BYOK resolver and stores no user keys.
 */
export interface AiCredentialResolver {
  resolve(scope: AiScope, providerId: string): Promise<string | null>;
}

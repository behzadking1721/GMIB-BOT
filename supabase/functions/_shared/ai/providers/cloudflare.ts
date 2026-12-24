import { actualUsage, estimateUsage } from "../quota.ts";
import type {
  AiModelDefinition, AiProvider, AiProviderRequest, AiProviderResult,
} from "../types.ts";

export const CLOUDFLARE_AI_MODELS: AiModelDefinition[] = [
  {
    id: "@cf/zai-org/glm-4.7-flash",
    label: "GLM-4.7-Flash (multilingual, economical)",
    inputUnitsPerMillionTokens: 5_500,
    outputUnitsPerMillionTokens: 36_400,
    unit: "neurons",
    freeTierEligible: true,
  },
  {
    id: "@cf/google/gemma-4-26b-a4b-it",
    label: "Gemma 4 26B A4B (multilingual)",
    inputUnitsPerMillionTokens: 9_091,
    outputUnitsPerMillionTokens: 27_273,
    unit: "neurons",
    freeTierEligible: true,
  },
];

export class AiProviderError extends Error {
  code: string;
  status?: number;
  constructor(code: string, message: string, status?: number) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

export interface CloudflareAiOptions {
  accountId?: string;
  apiToken?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

function visibleText(value: unknown): string {
  if (typeof value !== "string") return "";
  // Reasoning traces are never user-visible GMIB output. If a model ignores
  // enable_thinking=false and wraps its trace in <think>, keep only the
  // answer after it; an unfinished trace is treated as empty output.
  const closedThink = value.replace(/<think>[\s\S]*?<\/think>/gi, "");
  if (/<think>/i.test(closedThink)) return "";
  return closedThink.trim();
}

function contentPartsText(value: unknown): string {
  if (typeof value === "string") return visibleText(value);
  if (!Array.isArray(value)) return "";
  return visibleText(value.map((part: any) =>
    typeof part === "string"
      ? part
      : part?.type === "text" || part?.type === "output_text"
        ? part?.text ?? part?.content ?? ""
        : ""
  ).join(""));
}

function responseText(payload: any): string {
  const result = payload?.result ?? payload;
  for (const candidate of [
    result?.response,
    result?.text,
    result?.output_text,
    payload?.output_text,
  ]) {
    const text = contentPartsText(candidate);
    if (text) return text;
  }
  const message = result?.choices?.[0]?.message ??
    payload?.choices?.[0]?.message;
  // Deliberately ignore reasoning/reasoning_content: it is not the answer
  // and must not be cached or shown to Telegram users.
  return contentPartsText(message?.content);
}

function finishReason(payload: any): string {
  const result = payload?.result ?? payload;
  return String(
    result?.choices?.[0]?.finish_reason ??
      payload?.choices?.[0]?.finish_reason ??
      result?.finish_reason ??
      "",
  );
}

function responseUsage(payload: any): { input: number; output: number } {
  const usage = payload?.result?.usage ?? payload?.usage ?? {};
  return {
    input: Number(usage.prompt_tokens ?? usage.input_tokens ?? 0),
    output: Number(usage.completion_tokens ?? usage.output_tokens ?? 0),
  };
}

/**
 * Cloudflare Workers AI REST adapter. This is the only slice-9 provider.
 * The token needs Workers AI Read/Edit only and lives in Supabase secrets;
 * it is never returned to the dashboard or Telegram.
 */
export function createCloudflareAiProvider(
  options: CloudflareAiOptions,
): AiProvider {
  const fetchImpl = options.fetchImpl ?? fetch;
  return {
    id: "cloudflare-workers-ai",
    displayName: "Cloudflare Workers AI",
    capabilities: {
      tasks: ["news_summary", "why_important", "grounded_qa"],
      languages: ["fa", "en"],
      supportsByok: false,
      unit: "neurons",
    },
    models: CLOUDFLARE_AI_MODELS,
    isConfigured: () => Boolean(options.accountId && options.apiToken),
    async generate(request: AiProviderRequest): Promise<AiProviderResult> {
      if (!options.accountId || !options.apiToken) {
        throw new AiProviderError(
          "provider_not_configured",
          "Cloudflare Workers AI account/token is not configured",
        );
      }
      const model = CLOUDFLARE_AI_MODELS.find((item) => item.id === request.model);
      if (!model) {
        throw new AiProviderError(
          "model_not_allowed",
          `Model is not in the GMIB free-tier allowlist: ${request.model}`,
        );
      }
      const url = `https://api.cloudflare.com/client/v4/accounts/` +
        `${encodeURIComponent(options.accountId)}/ai/run/${request.model}`;
      let response: Response;
      try {
        response = await fetchImpl(url, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${options.apiToken}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            messages: [
              { role: "system", content: request.systemPrompt },
              { role: "user", content: request.userPrompt },
            ],
            max_tokens: request.maxOutputTokens,
            temperature: request.temperature,
            // Both allowlisted models are reasoning models. GMIB tasks are
            // short, grounded transformations, so disable thinking;
            // otherwise reasoning can consume the entire small output
            // budget and Cloudflare returns empty visible content.
            reasoning_effort: "low",
            chat_template_kwargs: { enable_thinking: false },
          }),
          signal: AbortSignal.timeout(options.timeoutMs ?? 20_000),
        });
      } catch (error) {
        throw new AiProviderError(
          "provider_unreachable",
          `Cloudflare Workers AI request failed: ${String((error as Error)?.message ?? error)}`,
        );
      }
      const payload = await response.json().catch(() => null) as any;
      if (!response.ok || payload?.success === false) {
        const detail = String(
          payload?.errors?.[0]?.message ?? payload?.error ?? response.statusText,
        ).slice(0, 300);
        const code = response.status === 429
          ? "provider_quota_exhausted"
          : response.status === 401 || response.status === 403
            ? "provider_auth_failed"
            : response.status === 410
              ? "model_deprecated"
              : "provider_http_error";
        throw new AiProviderError(
          code,
          `Cloudflare Workers AI HTTP ${response.status}: ${detail}`,
          response.status,
        );
      }
      const text = responseText(payload);
      if (!text.trim()) {
        const reason = finishReason(payload);
        throw new AiProviderError(
          reason === "length"
            ? "provider_empty_output_length"
            : "provider_empty_output",
          reason
            ? `Cloudflare returned no visible text (finish_reason=${reason})`
            : "Cloudflare returned no visible text",
        );
      }
      const estimated = estimateUsage({
        model,
        systemPrompt: request.systemPrompt,
        userPrompt: request.userPrompt,
        maxOutputTokens: request.maxOutputTokens,
      });
      const usage = responseUsage(payload);
      return {
        text,
        provider: "cloudflare-workers-ai",
        model: request.model,
        usage: actualUsage(model, usage.input, usage.output, estimated),
      };
    },
  };
}

import type { AiModelDefinition, AiUsage } from "./types.ts";

/** Conservative token estimate for mixed Persian/English prompts. */
export function estimateTokens(text: string): number {
  if (!text) return 0;
  const persianChars = (text.match(/[\u0600-\u06ff]/g) ?? []).length;
  const otherChars = Math.max(0, text.length - persianChars);
  return Math.ceil(persianChars / 2.2 + otherChars / 3.5);
}

export function estimateUsage(args: {
  model: AiModelDefinition;
  systemPrompt: string;
  userPrompt: string;
  maxOutputTokens: number;
}): AiUsage {
  const inputTokens = estimateTokens(args.systemPrompt) +
    estimateTokens(args.userPrompt) + 32;
  const outputTokens = args.maxOutputTokens;
  return {
    inputTokens,
    outputTokens,
    estimatedUnits: unitsForTokens(args.model, inputTokens, outputTokens),
    unit: args.model.unit,
  };
}

export function unitsForTokens(
  model: AiModelDefinition,
  inputTokens: number,
  outputTokens: number,
): number {
  const units = inputTokens * model.inputUnitsPerMillionTokens / 1_000_000 +
    outputTokens * model.outputUnitsPerMillionTokens / 1_000_000;
  return Math.ceil(units * 100) / 100;
}

export function actualUsage(
  model: AiModelDefinition,
  inputTokens: number,
  outputTokens: number,
  fallback: AiUsage,
): AiUsage {
  if (!Number.isFinite(inputTokens) || !Number.isFinite(outputTokens) ||
      inputTokens < 0 || outputTokens < 0 || (inputTokens === 0 && outputTokens === 0)) {
    return fallback;
  }
  return {
    inputTokens: Math.floor(inputTokens),
    outputTokens: Math.floor(outputTokens),
    estimatedUnits: unitsForTokens(model, inputTokens, outputTokens),
    unit: model.unit,
  };
}

export function utcDayKey(now = new Date()): string {
  return now.toISOString().slice(0, 10);
}

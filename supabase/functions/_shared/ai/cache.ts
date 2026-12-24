import type { AiTaskInput } from "./types.ts";

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.entries(value as Record<string, unknown>)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`)
      .join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

export async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(text),
  );
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

export function normalizedQuestion(question: string | undefined): string {
  return String(question ?? "")
    .toLowerCase()
    .replace(/[؟?!.،,؛;:]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 500);
}

/**
 * Shared cache identity. Provider/model are deliberately excluded so a
 * future provider switch can reuse still-valid summaries; provenance is
 * stored on the entry. Scope/user are excluded for shared news tasks.
 * Grounded Q&A includes the exact evidence IDs, so stale evidence cannot
 * silently answer a later question.
 */
export async function aiInputHash(
  input: AiTaskInput,
  promptVersion: string,
): Promise<string> {
  return sha256Hex(canonical({
    promptVersion,
    task: input.task,
    language: input.language,
    market: input.market ?? "",
    question: input.task === "grounded_qa"
      ? normalizedQuestion(input.question)
      : "",
    documents: input.documents.map((doc) => ({
      id: doc.id,
      title: doc.title,
      summary: doc.summary ?? "",
      publishedAt: doc.publishedAt ?? "",
    })),
    facts: input.facts ?? {},
  }));
}

export function aiCacheKey(inputHash: string): string {
  return `ai:v1:${inputHash}`;
}

export function aiCacheExpiry(task: AiTaskInput["task"], now = new Date()): string {
  const ttlMs = task === "grounded_qa"
    ? 6 * 60 * 60_000
    : 7 * 24 * 60 * 60_000;
  return new Date(now.getTime() + ttlMs).toISOString();
}

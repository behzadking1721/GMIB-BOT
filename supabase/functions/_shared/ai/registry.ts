import type { AiProvider } from "./types.ts";

/**
 * Explicit registry (no dynamic imports / arbitrary provider code).
 * Adding BYOK/paid later = implement AiProvider + register it here or in
 * the composition root; bot logic selects by config provider id only.
 */
export class AiProviderRegistry {
  private providers = new Map<string, AiProvider>();

  register(provider: AiProvider): this {
    if (this.providers.has(provider.id)) {
      throw new Error(`Duplicate AI provider: ${provider.id}`);
    }
    this.providers.set(provider.id, provider);
    return this;
  }

  get(providerId: string): AiProvider | null {
    return this.providers.get(providerId) ?? null;
  }

  list(): AiProvider[] {
    return Array.from(this.providers.values());
  }
}

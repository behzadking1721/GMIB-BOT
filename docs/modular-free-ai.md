# Slice 9 — modular free AI

GMIB's AI layer is deliberately modular. Telegram/report code asks for a
task (`news_summary`, `why_important`, or `grounded_qa`) and receives a
validated result or a deterministic no-AI fallback. It does not know which
vendor generated the text.

## Architecture

```text
Telegram / reports
        |
        v
AiService
  - task config + kill switch
  - shared cache lookup
  - daily/per-user quota claim
  - output validation
  - extractive fallback
        |
        v
AiProviderRegistry
        |
        +-- Cloudflare Workers AI (slice 9, free quota)
        +-- future BYOK provider (not implemented)
        +-- future paid provider (not implemented)
```

Modules live in `supabase/functions/_shared/ai/`:

- `types.ts` — provider-neutral contracts and the future credential seam.
- `config.ts` — non-secret settings; dashboard values override env fallbacks.
- `prompts.ts` — versioned task prompts (`gmib-ai-v1`).
- `cache.ts` — provider-independent cache identity.
- `quota.ts` — token/unit estimation.
- `validation.ts` — JSON, language, source-ID and no-advice checks.
- `retrieval.ts` — deterministic keyword retrieval; replaceable by embeddings.
- `providers/cloudflare.ts` — Cloudflare REST adapter and free-model allowlist.
- `providers/extractive.ts` — deterministic fallback; never invents an answer.
- `registry.ts` / `service.ts` — explicit registration and orchestration.
- `format.ts` — Telegram text box, source-name hyperlinks, hashtags.

The composition root is in `worker-tick`: it registers providers, loads
config, and supplies Supabase cache/quota stores. Adding a provider means
implementing `AiProvider`, registering it there, and adding its model/config
options. Bot commands, report formatting, prompts, cache, quota and fallback
do not need rewriting.

## Future BYOK rule

Slice 9 stores **no user API keys**. `AiScope.credentialRef` is only an opaque
future reference. A later BYOK slice must:

1. accept keys only in the authenticated dashboard, never Telegram;
2. encrypt them server-side with a dedicated secret/KMS;
3. resolve them through `AiCredentialResolver` inside the provider boundary;
4. keep raw keys out of cache keys, logs, prompts and dashboard responses;
5. provide test/replace/delete and per-user quota attribution.

## Free provider and quota

Cloudflare Workers AI free allocation is **10,000 Neurons/day**, resetting at
00:00 UTC. GMIB defaults to an internal **8,000 Neurons/day** budget and a
hard configuration maximum of 9,500, leaving headroom for estimation error.

Allowlisted models:

- `@cf/zai-org/glm-4.7-flash` (default)
- `@cf/google/gemma-4-26b-a4b-it`

Deprecated models are rejected by the adapter allowlist. In particular, do
not reintroduce `@cf/qwen/qwen3-30b-a3b-fp8`, deprecated 2026-11-20.

Both allowlisted models support reasoning. GMIB sends
`chat_template_kwargs: { enable_thinking: false }` (and low reasoning effort)
because its short grounded tasks do not need chain-of-thought; otherwise
reasoning can consume the whole output-token budget and return empty visible
content. The adapter also ignores reasoning fields and strips any `<think>`
trace before validation/cache.

A typical short summary is roughly 16 Neurons with the default model, so the
8,000 budget is on the order of hundreds of generations/day before cache
hits. The same news summary is cached and shared across chats for seven
days; grounded Q&A cache expires after six hours and includes exact evidence
in its hash. Private why/Q&A generation defaults to five generated answers
per Telegram user per UTC day; cache hits do not consume that limit.

## Product behavior

- Reports enrich only the top two ranked headlines, inside the existing
  expandable news text box. Fallback text is not injected into reports, so
  slice-5 readability is preserved when AI is off or exhausted.
- Private news shows summaries and one compact row of up to three numbered
  “Why?” buttons.
- Tapping **Ask GMIB** and writing a plain question, `/ask <question>`, and
  longer private free-text questions answer only from
  recent active **global default** GMIB sources. Personal dashboard sources
  are never exposed to ordinary private users.
- Group `/ask <question>` answers in the same group as a reply, using
  that chat's selected sources (or defaults), with atomic anti-spam:
  30s per user, 5/minute and 60/day per group. Channels are excluded.
- AI answers put the question/headline, answer and deduplicated
  source-name links inside one Telegram text box. The short footer is
  `AI · may contain errors · 🤖 used/total` (Persian equivalent in fa
  chats); fallback instead says no AI was used and quota was not consumed.
  Only successful generations consume the per-user quota; cache hits and
  fallbacks show the current count unchanged.
- Prompts treat feed text as untrusted data, require supplied source IDs,
  forbid invented facts, and forbid buy/sell/signal/leverage advice.
  Validation rejects advice-like or certain-direction output.
- AI failure never blocks a report. It returns extractive fallback or omits
  report enrichment.

## Activation order (separate approval required)

1. Apply only `20261224210000_modular_free_ai.sql`.
2. Create a scoped Cloudflare token with Workers AI Read/Edit only.
3. Store Supabase secrets server-side:
   `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_WORKERS_AI_TOKEN`.
   Never paste the token into Telegram, dashboard settings, code or chat.
4. Deploy `worker-tick`.
5. Deploy `telegram-webhook`.
6. Deploy `telegram-setup` and run it once so `/ask` appears in commands.
7. Merge/deploy dashboard.
8. In Dashboard → AI, verify model/budget, then enable AI.
9. Test private `/ask`, a why-important button, and a manual report in
   GMIB TEST 2. Verify usage/cache rows and that schedules did not change.

The migration seeds `ai_enabled=false`, so deploying code alone does not
start spending quota.

## Rollback

1. Disable AI in Dashboard → AI (kill switch; config cache is 30 seconds).
2. If needed, redeploy previous `worker-tick` / `telegram-webhook` /
   `telegram-setup` and dashboard.
3. Cache/usage tables can remain for audit; drop them and the two RPCs only
   in a later reviewed migration. Removing the `ai` private-request action
   requires restoring the previous check constraint/function.

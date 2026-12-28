import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  operationalCooldownSeconds,
  operationalFingerprint,
} from "../supabase/functions/_shared/operational-log";

const migration = readFileSync(
  new URL("../supabase/migrations/20261228130000_pilot_p0_alerts_ops.sql", import.meta.url),
  "utf8",
);
const worker = readFileSync(
  new URL("../supabase/functions/worker-tick/index.ts", import.meta.url),
  "utf8",
);

describe("pilot P0 alert ledger migration", () => {
  it("drops the legacy status constraint and allows alert statuses", () => {
    expect(migration).toContain("DROP CONSTRAINT IF EXISTS news_deliveries_status_check");
    expect(migration).toContain("'pending','claimed','sent','failed','skipped'");
    expect(migration).toContain("WHEN 'running' THEN 'claimed'");
    expect(migration).toContain("WHEN 'succeeded' THEN 'sent'");
  });

  it("keeps claim RPCs authenticated-only and private implementation closed", () => {
    expect(migration).toContain(
      "REVOKE ALL ON FUNCTION private.create_chat_claim_code(text)",
    );
    expect(migration).toContain(
      "GRANT EXECUTE ON FUNCTION public.create_chat_claim_code() TO authenticated",
    );
    expect(migration).toContain(
      "GRANT EXECUTE ON FUNCTION public.create_chat_claim_code(text) TO authenticated",
    );
    expect(migration).not.toMatch(/GRANT EXECUTE ON FUNCTION public\.create_chat_claim_code[^;]*anon/);
  });

  it("operational log claim is service-role only", () => {
    expect(migration).toContain("claim_operational_log");
    expect(migration).toMatch(/GRANT EXECUTE ON FUNCTION public\.claim_operational_log[\s\S]*TO service_role/);
    expect(migration).toMatch(/REVOKE ALL ON FUNCTION public\.claim_operational_log[\s\S]*FROM PUBLIC, anon, authenticated/);
  });
});

describe("alert claim/dedupe contract", () => {
  it("claims before sending and treats unique conflict as already delivered", () => {
    expect(worker).toContain('status: args.skippedReason ? "skipped" : "claimed"');
    expect(worker).toContain("if (!/duplicate|unique/i.test(error.message))");
    expect(worker.indexOf("const deliveryId = await claimAlertDelivery"))
      .toBeLessThan(worker.indexOf("await sendTelegramWithKeyboard(args.chat.chat_id"));
    expect(worker).toContain('status: "sent"');
    expect(worker).toContain('status: "failed"');
  });
});

describe("operational log rate limiting", () => {
  it("collapses changing IDs into one fingerprint", () => {
    const a = operationalFingerprint("worker-tick", "error", "alert claim failed for 123456789");
    const b = operationalFingerprint("worker-tick", "error", "alert claim failed for 987654321");
    expect(a).toBe(b);
    expect(a.length).toBeLessThanOrEqual(200);
  });

  it("uses bounded cooldowns", () => {
    expect(operationalCooldownSeconds("error")).toBe(3600);
    expect(operationalCooldownSeconds("warn")).toBe(21600);
  });
});

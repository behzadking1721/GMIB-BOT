import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Static ACL regression guard for every RPC/trigger function. Postgres
// grants EXECUTE to PUBLIC by default on CREATE FUNCTION, so each new
// function must ship with an explicit REVOKE/GRANT pair; this test fails
// if a migration ever grants EXECUTE to anon/PUBLIC or if the final
// least-privilege migration stops covering a known function.

const migrationsDir = new URL("../supabase/migrations/", import.meta.url);
const migrationFiles = readdirSync(migrationsDir)
  .filter((name) => name.endsWith(".sql"))
  .sort();
const allSql = migrationFiles
  .map((name) => readFileSync(new URL(name, migrationsDir), "utf8"))
  .join("\n");
const hardening = readFileSync(
  new URL("20261228140000_rpc_least_privilege.sql", migrationsDir),
  "utf8",
);

const SERVICE_ROLE_RPCS = [
  "public.claim_gmib_schedule_run(uuid, timestamptz, integer)",
  "public.claim_gmib_worker_tick(uuid, integer)",
  "public.release_gmib_worker_tick(uuid)",
  "public.claim_manual_report(uuid, uuid, text)",
  "public.claim_telegram_private_request(bigint, text)",
  "public.claim_telegram_group_ai_request(bigint, bigint)",
  "public.create_donation_intent(bigint, bigint, integer, text)",
  "public.approve_donation_pre_checkout(text, bigint, integer, text, text, boolean)",
  "public.record_donation_success(text, bigint, bigint, integer, text, text, text, text)",
  "public.request_donation_refund(uuid, bigint)",
  "public.claim_donation_refund(uuid, uuid)",
  "public.complete_donation_refund(uuid, uuid)",
  "public.fail_donation_refund(uuid, text)",
];

const NO_API_ROLE_FUNCTIONS = [
  "private.create_chat_claim_code(text)",
  "public.handle_new_user()",
  "public.promote_first_admin()",
  "private.enforce_user_source_limit()",
  "private.validate_chat_timezone()",
  "private.validate_telegram_user_timezone()",
  "private.touch_donation_payment()",
];

describe("RPC least privilege (all migrations)", () => {
  it("never grants EXECUTE on any function to anon or PUBLIC", () => {
    expect(allSql).not.toMatch(
      /GRANT\s+EXECUTE\s+ON\s+FUNCTION[^;]*\bTO\b[^;]*\b(anon|PUBLIC)\b/i,
    );
  });

  it("keeps both claim-code overloads authenticated-only (dashboard flow)", () => {
    for (const signature of [
      "public.create_chat_claim_code()",
      "public.create_chat_claim_code(text)",
    ]) {
      expect(hardening).toContain(
        `REVOKE ALL ON FUNCTION ${signature}\n  FROM PUBLIC, anon, service_role;`,
      );
      expect(hardening).toContain(
        `GRANT EXECUTE ON FUNCTION ${signature} TO authenticated;`,
      );
      // No migration may widen either overload to another API role.
      const grants = allSql.match(
        new RegExp(
          `GRANT\\s+EXECUTE\\s+ON\\s+FUNCTION\\s+public\\.create_chat_claim_code\\([^)]*\\)\\s+TO\\s+[^;]+;`,
          "gi",
        ),
      ) ?? [];
      for (const grant of grants) {
        expect(grant).toMatch(/TO authenticated;$/);
      }
    }
  });

  it("serializes claim-code generation per user and rejects NULL purpose", () => {
    expect(hardening).toContain("pg_advisory_xact_lock");
    expect(hardening).toContain("'gmib-claim-code:' || v_user_id::text");
    expect(hardening).toContain("p_purpose IS NULL OR p_purpose NOT IN ('group', 'channel')");
    // Claim invariants preserved: bound to the caller, hash-only, capped.
    expect(hardening).toContain("v_user_id uuid := auth.uid()");
    expect(hardening).toContain("encode(sha256(convert_to(v_code, 'UTF8')), 'hex')");
    expect(hardening).toContain("interval '15 minutes'");
  });

  it("re-asserts service_role-only for every worker/webhook RPC", () => {
    for (const signature of SERVICE_ROLE_RPCS) {
      expect(hardening).toContain(`REVOKE ALL ON FUNCTION ${signature}`);
      expect(hardening).toContain(`GRANT EXECUTE ON FUNCTION ${signature}`);
    }
    // Multi-line signatures are asserted by name.
    for (const name of ["public.claim_ai_usage(", "public.finish_ai_usage("]) {
      expect(hardening).toContain(`REVOKE ALL ON FUNCTION ${name}`);
      expect(hardening).toContain(`GRANT EXECUTE ON FUNCTION ${name}`);
    }
    expect(hardening).not.toMatch(
      /GRANT\s+EXECUTE\s+ON\s+FUNCTION\s+public\.(claim_|release_|finish_|create_donation|approve_donation|record_donation|request_donation|complete_donation|fail_donation)[^;]*\bTO\b[^;]*\bauthenticated\b/i,
    );
  });

  it("closes trigger functions and the private claim implementation to all API roles", () => {
    for (const signature of NO_API_ROLE_FUNCTIONS) {
      expect(hardening).toContain(
        `REVOKE ALL ON FUNCTION ${signature}\n  FROM PUBLIC, anon, authenticated, service_role;`,
      );
    }
  });

  it("keeps RLS helpers authenticated-only", () => {
    for (const signature of [
      "private.is_main_admin()",
      "private.is_chat_admin(uuid)",
      "private.can_access_source(uuid)",
    ]) {
      expect(hardening).toContain(
        `REVOKE ALL ON FUNCTION ${signature}\n  FROM PUBLIC, anon, service_role;`,
      );
      expect(hardening).toContain(
        `GRANT EXECUTE ON FUNCTION ${signature} TO authenticated;`,
      );
    }
  });
});

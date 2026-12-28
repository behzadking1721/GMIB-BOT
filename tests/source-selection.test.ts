import { describe, expect, it } from "vitest";
import { resolveAllowedSourceIds } from "../supabase/functions/_shared/source-selection";

const sources = [
  { id: "global-crypto", owner_id: null, active: true, kind: "rss" },
  { id: "global-off", owner_id: null, active: false, kind: "rss" },
  { id: "alice-feed", owner_id: "alice", active: true, kind: "rss" },
  { id: "bob-feed", owner_id: "bob", active: true, kind: "rss" },
  { id: "chat-feed", owner_id: null, owner_chat_id: "chat-1", active: true, kind: "rss" },
  { id: "global-api", owner_id: null, active: true, kind: "api" },
];

describe("chat source selection", () => {
  it("uses active global RSS defaults when there are no selection rows", () => {
    expect(resolveAllowedSourceIds(sources, [])).toEqual(["global-crypto"]);
  });

  it("uses only explicit enabled selections", () => {
    expect(resolveAllowedSourceIds(sources, [
      { source_id: "alice-feed", enabled: true },
      { source_id: "global-crypto", enabled: false },
    ])).toEqual(["alice-feed"]);
  });

  it("does not fall back to defaults for an explicit empty selection", () => {
    expect(resolveAllowedSourceIds(sources, [
      { source_id: "global-crypto", enabled: false },
    ])).toEqual([]);
  });

  it("keeps defaults plus enabled chat sources in additive mode", () => {
    expect(resolveAllowedSourceIds(sources, [
      { source_id: "chat-feed", enabled: true },
    ], "additive")).toEqual(["global-crypto", "chat-feed"]);
    expect(resolveAllowedSourceIds(sources, [
      { source_id: "chat-feed", enabled: false },
    ], "additive")).toEqual(["global-crypto"]);
  });

  it("never treats a chat-owned source as a global default", () => {
    expect(resolveAllowedSourceIds(sources, [])).not.toContain("chat-feed");
  });

  it("excludes inactive and non-RSS sources even if selected", () => {
    expect(resolveAllowedSourceIds(sources, [
      { source_id: "global-off", enabled: true },
      { source_id: "global-api", enabled: true },
      { source_id: "bob-feed", enabled: true },
    ])).toEqual(["bob-feed"]);
  });
});

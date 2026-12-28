// Pure source-selection semantics shared by worker-tick, dashboard logic
// mirrors, and tests.
//
// - No chat_sources rows: backward-compatible defaults = active global
//   (owner_id null and owner_chat_id null) RSS sources.
// - Explicit selections: only selected, enabled rows whose source itself is
//   active. An explicit empty/disabled selection therefore means "no news
//   sources", never a silent fallback to defaults.
// - Additive selections (created from the Telegram bot): global defaults plus
//   the chat's enabled custom sources, so adding one source in the bot does
//   not suddenly remove every GMIB default source.

export interface SelectableSource {
  id: string;
  owner_id: string | null;
  owner_chat_id?: string | null;
  active: boolean;
  kind?: string | null;
}

export interface ChatSourceSelection {
  source_id: string;
  enabled: boolean;
}

export type SourceSelectionMode = "explicit" | "additive";

export function isDefaultSource(source: SelectableSource): boolean {
  return source.owner_id === null && !source.owner_chat_id &&
    source.active && (source.kind ?? "rss") === "rss";
}

export function resolveAllowedSourceIds(
  sources: SelectableSource[],
  selections: ChatSourceSelection[],
  mode: SourceSelectionMode | null | undefined = "explicit",
): string[] {
  const activeRss = sources.filter((s) => s.active && (s.kind ?? "rss") === "rss");
  if (selections.length === 0) {
    return activeRss.filter(isDefaultSource).map((s) => s.id);
  }
  const enabled = new Set(selections.filter((s) => s.enabled).map((s) => s.source_id));
  const selected = activeRss.filter((s) => enabled.has(s.id));
  if (mode !== "additive") return selected.map((s) => s.id);
  const selectedIds = new Set(selected.map((s) => s.id));
  return [
    ...activeRss.filter((s) => isDefaultSource(s) && !selectedIds.has(s.id)),
    ...selected,
  ].map((s) => s.id);
}

export function isExplicitSelection(selections: ChatSourceSelection[]): boolean {
  return selections.length > 0;
}

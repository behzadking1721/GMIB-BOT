// Pure source-selection semantics shared by worker-tick, dashboard logic
// mirrors, and tests.
//
// - No chat_sources rows: backward-compatible defaults = active global
//   (owner_id null) RSS sources.
// - Any chat_sources rows: explicit mode = only selected, enabled rows whose
//   source itself is active. An explicit empty/disabled selection therefore
//   means "no news sources", never a silent fallback to defaults.

export interface SelectableSource {
  id: string;
  owner_id: string | null;
  active: boolean;
  kind?: string | null;
}

export interface ChatSourceSelection {
  source_id: string;
  enabled: boolean;
}

export function resolveAllowedSourceIds(
  sources: SelectableSource[],
  selections: ChatSourceSelection[],
): string[] {
  const activeRss = sources.filter((s) => s.active && (s.kind ?? "rss") === "rss");
  if (selections.length === 0) {
    return activeRss.filter((s) => s.owner_id === null).map((s) => s.id);
  }
  const enabled = new Set(selections.filter((s) => s.enabled).map((s) => s.source_id));
  return activeRss.filter((s) => enabled.has(s.id)).map((s) => s.id);
}

export function isExplicitSelection(selections: ChatSourceSelection[]): boolean {
  return selections.length > 0;
}

// Pure timezone helpers shared by the report worker and unit tests.
// No Deno/Supabase imports so this runs in Node and Vitest unchanged.

export interface LocalParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
}

export function getZonedParts(date: Date, timeZone: string): LocalParts {
  const values: Record<string, number> = {};
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(date);
  for (const part of parts) if (part.type !== "literal") values[part.type] = Number(part.value);
  return { year: values.year, month: values.month, day: values.day, hour: values.hour, minute: values.minute };
}

export function localDateTimeToUtc(
  local: LocalParts,
  timeZone: string,
): Date | null {
  const target = Date.UTC(local.year, local.month - 1, local.day, local.hour, local.minute);
  let guess = target;
  for (let i = 0; i < 6; i++) {
    const observed = getZonedParts(new Date(guess), timeZone);
    const observedAsUtc = Date.UTC(observed.year, observed.month - 1, observed.day, observed.hour, observed.minute);
    const delta = observedAsUtc - target;
    if (delta === 0) break;
    guess -= delta;
  }
  const check = getZonedParts(new Date(guess), timeZone);
  if (check.year !== local.year || check.month !== local.month || check.day !== local.day ||
      check.hour !== local.hour || check.minute !== local.minute) return null;
  return new Date(guess);
}

export function nextLocalDay(local: LocalParts): LocalParts {
  const next = new Date(Date.UTC(local.year, local.month - 1, local.day + 1));
  return { year: next.getUTCFullYear(), month: next.getUTCMonth() + 1, day: next.getUTCDate(), hour: local.hour, minute: local.minute };
}

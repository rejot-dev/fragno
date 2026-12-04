// Not year 0: a page shows the months before the one it asks for, which year 0 has none of.
const MONTH = /^(?!0000)\d{4}-(?:0[1-9]|1[0-2])$/u;

/** The UTC month a usage page shows: the one its URL asks for, or this one. */
export function requestedMonth(request: Request): string {
  const asked = new URL(request.url).searchParams.get("month");
  return asked !== null && MONTH.test(asked) ? asked : new Date().toISOString().slice(0, 7);
}

/**
 * The `count` months up to and including `month`, oldest first. Counted in months, not dates, as
 * `Date` reads years before 100 as 1900 and on.
 */
export function monthsUntil(month: string, count: number): string[] {
  const [year, index] = month.split("-").map(Number);
  const last = year * 12 + index - 1;
  return Array.from({ length: count }, (_, offset) => {
    const months = last - count + 1 + offset;
    const monthOfYear = String((months % 12) + 1).padStart(2, "0");
    return `${String(Math.floor(months / 12)).padStart(4, "0")}-${monthOfYear}`;
  });
}

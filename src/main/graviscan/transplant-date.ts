/**
 * A plate's transplant date at Start Scan: accepted only as a real day
 * written "YYYY-MM-DD" (optionally followed by a time), or as a `Date`, and
 * stored as "YYYY-MM-DD".
 */

const ISO_DAY = /^(\d{4})-(\d{2})-(\d{2})/;

/** Whether `text` starts with a real calendar day as "YYYY-MM-DD". */
function startsWithIsoDay(text: string): boolean {
  const m = ISO_DAY.exec(text);
  if (!m) return false;
  const [year, month, day] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const d = new Date(Date.UTC(year, month - 1, day));
  return (
    d.getUTCFullYear() === year &&
    d.getUTCMonth() === month - 1 &&
    d.getUTCDate() === day
  );
}

/**
 * `null`, a `Date`, or text that starts with a real day as "YYYY-MM-DD".
 * Other text that `Date.parse` would accept ("08/01/2026", "Aug 1, 2026")
 * is refused: it can be read as a different day.
 */
export function isTransplantDate(value: unknown): boolean {
  if (value === undefined || value === null) return true;
  if (value instanceof Date) return !Number.isNaN(value.getTime());
  return typeof value === 'string' && startsWithIsoDay(value);
}

/**
 * A plate's transplant date as "YYYY-MM-DD", or null. Text keeps only its
 * date part, so a time and time zone can't shift it to another day; a
 * `Date` is converted.
 */
export function normalizeTransplantDate(
  value: string | Date | null | undefined
): string | null {
  if (value === undefined || value === null) return null;
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return value.slice(0, 10);
}

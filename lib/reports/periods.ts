/**
 * Report periods — Asia/Dhaka wall-time boundaries, converted to UTC
 * instants for MongoDB queries.
 *
 * Dhaka is fixed at UTC+6 with no DST, so plain +6h offset arithmetic is
 * correct and stable. Every boundary is built FIRST as a Dhaka calendar
 * date/time (e.g. "8 Dec 2026 00:00 Dhaka") and only then converted to
 * the UTC instant that represents it. Never build a boundary in the
 * server's local timezone or in UTC and call it a Dhaka day.
 *
 * Week = Sunday 00:00 Dhaka through Saturday 23:59:59.999 Dhaka.
 *
 * All functions here are pure and take an optional `now` so tests can
 * pin the clock (e.g. now = 2026-12-08T04:00:00Z == 10:00 Dhaka).
 */

export const REPORT_TIMEZONE = "Asia/Dhaka" as const;

/** Fixed Dhaka offset from UTC (no DST, ever). */
export const DHAKA_OFFSET_MS = 6 * 60 * 60 * 1000;

export const PERIOD_KEYS = [
  "today",
  "yesterday",
  "this-week",
  "last-week",
  "this-month",
  "last-month",
  "custom",
] as const;

export type PeriodKey = (typeof PERIOD_KEYS)[number];

/** A Dhaka calendar date (month is 0-based, like Date.UTC). */
export interface DhakaDate {
  year: number;
  month: number;
  day: number;
}

export interface ResolvedPeriod {
  key: PeriodKey;
  label: string;
  /** Inclusive start: 00:00:00.000 Dhaka on the first day. */
  from: Date;
  /** Inclusive end: 23:59:59.999 Dhaka on the last day. */
  to: Date;
  timezone: typeof REPORT_TIMEZONE;
  /** First Dhaka calendar day of the period (for trend buckets). */
  start: DhakaDate;
  /** Last Dhaka calendar day of the period (for trend buckets). */
  end: DhakaDate;
}

const MONTH_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTH_LONG = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];
const WEEKDAY_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** Dhaka wall-clock parts of an instant. */
export function dhakaParts(d: Date): DhakaDate & { weekday: number } {
  const u = new Date(d.getTime() + DHAKA_OFFSET_MS);
  return {
    year: u.getUTCFullYear(),
    month: u.getUTCMonth(),
    day: u.getUTCDate(),
    weekday: u.getUTCDay(),
  };
}

/** The Dhaka calendar date of an instant. */
export function dhakaDateOf(d: Date): DhakaDate {
  const { year, month, day } = dhakaParts(d);
  return { year, month, day };
}

/** UTC instant of a Dhaka wall time (hh:mm:ss.mmm on the given Dhaka date). */
export function dhakaWallToUtc(
  date: DhakaDate,
  hour = 0,
  minute = 0,
  second = 0,
  ms = 0,
): Date {
  return new Date(Date.UTC(date.year, date.month, date.day, hour, minute, second, ms) - DHAKA_OFFSET_MS);
}

/** Start of a Dhaka day (00:00:00.000 Dhaka) as a UTC instant. */
export function startOfDhakaDay(date: DhakaDate): Date {
  return dhakaWallToUtc(date, 0, 0, 0, 0);
}

/** End of a Dhaka day (23:59:59.999 Dhaka) as a UTC instant. */
export function endOfDhakaDay(date: DhakaDate): Date {
  return dhakaWallToUtc(date, 23, 59, 59, 999);
}

/** Add (or subtract) whole days to a Dhaka calendar date. */
export function addDhakaDays(date: DhakaDate, days: number): DhakaDate {
  const u = new Date(Date.UTC(date.year, date.month, date.day + days));
  return { year: u.getUTCFullYear(), month: u.getUTCMonth(), day: u.getUTCDate() };
}

function daysInDhakaMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
}

/** "8 Dec 2026". */
export function formatDhakaDay(date: DhakaDate): string {
  return `${date.day} ${MONTH_SHORT[date.month]} ${date.year}`;
}

/** "Sun 7 Dec" (trend bucket label). */
export function formatDhakaDayShort(date: DhakaDate): string {
  const weekday = new Date(Date.UTC(date.year, date.month, date.day)).getUTCDay();
  return `${WEEKDAY_SHORT[weekday]} ${date.day} ${MONTH_SHORT[date.month]}`;
}

/**
 * "7–13 Dec 2026" (same month), "30 Nov–6 Dec 2026" (spans months),
 * "28 Dec 2026–3 Jan 2027" (spans years). A single day formats as one date.
 */
export function formatDhakaRange(start: DhakaDate, end: DhakaDate): string {
  if (start.year === end.year && start.month === end.month && start.day === end.day) {
    return formatDhakaDay(start);
  }
  if (start.year === end.year && start.month === end.month) {
    return `${start.day}–${end.day} ${MONTH_SHORT[end.month]} ${end.year}`;
  }
  if (start.year === end.year) {
    return `${start.day} ${MONTH_SHORT[start.month]}–${end.day} ${MONTH_SHORT[end.month]} ${end.year}`;
  }
  return `${formatDhakaDay(start)}–${formatDhakaDay(end)}`;
}

/** "YYYY-MM-DD" in Dhaka wall time. */
export function dhakaDateString(d: Date): string {
  const { year, month, day } = dhakaParts(d);
  return `${year}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/** Every Dhaka calendar day from `start` through `end` inclusive. */
export function eachDhakaDay(start: DhakaDate, end: DhakaDate): DhakaDate[] {
  const days: DhakaDate[] = [];
  let cur = { ...start };
  for (;;) {
    days.push({ ...cur });
    if (cur.year === end.year && cur.month === end.month && cur.day === end.day) break;
    cur = addDhakaDays(cur, 1);
  }
  return days;
}

/** Parse a strict YYYY-MM-DD Dhaka date; null when malformed or impossible. */
export function parseDhakaDateString(s: string): DhakaDate | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]) - 1;
  const day = Number(m[3]);
  if (month < 0 || month > 11 || day < 1 || day > 31) return null;
  // Round-trip check rejects impossible dates such as 2026-02-30.
  const u = new Date(Date.UTC(year, month, day));
  if (u.getUTCFullYear() !== year || u.getUTCMonth() !== month || u.getUTCDate() !== day) {
    return null;
  }
  return { year, month, day };
}

function compareDhaka(a: DhakaDate, b: DhakaDate): number {
  if (a.year !== b.year) return a.year - b.year;
  if (a.month !== b.month) return a.month - b.month;
  return a.day - b.day;
}

function buildPeriod(
  key: PeriodKey,
  label: string,
  start: DhakaDate,
  end: DhakaDate,
): ResolvedPeriod {
  return {
    key,
    label,
    from: startOfDhakaDay(start),
    to: endOfDhakaDay(end),
    timezone: REPORT_TIMEZONE,
    start,
    end,
  };
}

/**
 * Resolve a period key to Dhaka boundaries. `now` defaults to the real
 * clock; pass a fixed `now` in tests. For "custom", `fromStr`/`toStr`
 * are required YYYY-MM-DD Dhaka dates (inclusive).
 * @throws Error with a human-readable message on bad input.
 */
export function resolvePeriod(
  key: PeriodKey,
  now: Date = new Date(),
  fromStr?: string,
  toStr?: string,
): ResolvedPeriod {
  const today = dhakaDateOf(now);

  switch (key) {
    case "today":
      return buildPeriod(key, `Today, ${formatDhakaDay(today)}`, today, today);

    case "yesterday": {
      const y = addDhakaDays(today, -1);
      return buildPeriod(key, `Yesterday, ${formatDhakaDay(y)}`, y, y);
    }

    case "this-week": {
      const { weekday } = dhakaParts(now);
      const start = addDhakaDays(today, -weekday); // Sunday
      const end = addDhakaDays(start, 6); // Saturday
      return buildPeriod(key, `This week, ${formatDhakaRange(start, end)}`, start, end);
    }

    case "last-week": {
      const { weekday } = dhakaParts(now);
      const thisStart = addDhakaDays(today, -weekday);
      const start = addDhakaDays(thisStart, -7);
      const end = addDhakaDays(start, 6);
      return buildPeriod(key, `Last week, ${formatDhakaRange(start, end)}`, start, end);
    }

    case "this-month": {
      const start: DhakaDate = { year: today.year, month: today.month, day: 1 };
      const end: DhakaDate = {
        year: today.year,
        month: today.month,
        day: daysInDhakaMonth(today.year, today.month),
      };
      return buildPeriod(key, `This month, ${MONTH_LONG[today.month]} ${today.year}`, start, end);
    }

    case "last-month": {
      const prev = new Date(Date.UTC(today.year, today.month - 1, 1));
      const year = prev.getUTCFullYear();
      const month = prev.getUTCMonth();
      const start: DhakaDate = { year, month, day: 1 };
      const end: DhakaDate = { year, month, day: daysInDhakaMonth(year, month) };
      return buildPeriod(key, `Last month, ${MONTH_LONG[month]} ${year}`, start, end);
    }

    case "custom": {
      if (!fromStr || !toStr) {
        throw new Error("A custom period needs both from and to dates (YYYY-MM-DD).");
      }
      const from = parseDhakaDateString(fromStr);
      const to = parseDhakaDateString(toStr);
      if (!from) throw new Error(`from is not a valid date: "${fromStr}". Use YYYY-MM-DD.`);
      if (!to) throw new Error(`to is not a valid date: "${toStr}". Use YYYY-MM-DD.`);
      if (compareDhaka(from, to) > 0) {
        throw new Error("from must be on or before to.");
      }
      const range = formatDhakaRange(from, to);
      return buildPeriod(key, `Custom, ${range}`, from, to);
    }
  }
}

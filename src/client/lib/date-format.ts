/**
 * Calendar-date formatting.
 *
 * Dates are handled as plain {year, month, day} parts, never as `Date`
 * instances built from strings: `new Date('2026-08-17')` parses as UTC
 * midnight, which renders as the previous day for anyone west of Greenwich.
 */

export interface DateParts {
  readonly year: number;
  readonly month: number; // 1-12
  readonly day: number; // 1-31
}

export const DATE_FORMATS = [
  { key: 'DD/MM/YYYY', label: '17/08/2026' },
  { key: 'DD-MM-YYYY', label: '17-08-2026' },
  { key: 'D MMM YYYY', label: '17 Aug 2026' },
  { key: 'D MMMM YYYY', label: '17 August 2026' },
  { key: 'MMM D, YYYY', label: 'Aug 17, 2026' },
  { key: 'YYYY-MM-DD', label: '2026-08-17' },
] as const;

export type DateFormatKey = (typeof DATE_FORMATS)[number]['key'];

const MONTHS_SHORT = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
] as const;

const MONTHS_LONG = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
] as const;

const pad2 = (value: number): string => String(value).padStart(2, '0');

export function formatDate(parts: DateParts, format: DateFormatKey): string {
  const { year, month, day } = parts;
  const shortMonth = MONTHS_SHORT[month - 1] ?? '';
  const longMonth = MONTHS_LONG[month - 1] ?? '';

  switch (format) {
    case 'DD/MM/YYYY':
      return `${pad2(day)}/${pad2(month)}/${year}`;
    case 'DD-MM-YYYY':
      return `${pad2(day)}-${pad2(month)}-${year}`;
    case 'D MMM YYYY':
      return `${day} ${shortMonth} ${year}`;
    case 'D MMMM YYYY':
      return `${day} ${longMonth} ${year}`;
    case 'MMM D, YYYY':
      return `${shortMonth} ${day}, ${year}`;
    case 'YYYY-MM-DD':
      return `${year}-${pad2(month)}-${pad2(day)}`;
  }
}

/** Parse the `YYYY-MM-DD` value produced by `<input type="date">`. */
export function parseIsoDate(value: string): DateParts | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return null;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);

  if (month < 1 || month > 12) return null;
  if (day < 1 || day > daysInMonth(year, month)) return null;

  return { year, month, day };
}

export function toIsoDate(parts: DateParts): string {
  return `${parts.year}-${pad2(parts.month)}-${pad2(parts.day)}`;
}

export function daysInMonth(year: number, month: number): number {
  // Day 0 of the next month is the last day of this one.
  return new Date(year, month, 0).getDate();
}

/** Today in the viewer's local time zone. */
export function todayParts(now: Date = new Date()): DateParts {
  return { year: now.getFullYear(), month: now.getMonth() + 1, day: now.getDate() };
}

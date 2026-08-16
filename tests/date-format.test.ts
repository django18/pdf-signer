import { describe, expect, it } from 'bun:test';
import {
  DATE_FORMATS,
  daysInMonth,
  formatDate,
  parseIsoDate,
  toIsoDate,
  todayParts,
  type DateParts,
} from '../src/client/lib/date-format.ts';

const AUG_17: DateParts = { year: 2026, month: 8, day: 17 };
const JAN_5: DateParts = { year: 2026, month: 1, day: 5 };

describe('formatDate', () => {
  it('renders every supported format', () => {
    expect(formatDate(AUG_17, 'DD/MM/YYYY')).toBe('17/08/2026');
    expect(formatDate(AUG_17, 'DD-MM-YYYY')).toBe('17-08-2026');
    expect(formatDate(AUG_17, 'D MMM YYYY')).toBe('17 Aug 2026');
    expect(formatDate(AUG_17, 'D MMMM YYYY')).toBe('17 August 2026');
    expect(formatDate(AUG_17, 'MMM D, YYYY')).toBe('Aug 17, 2026');
    expect(formatDate(AUG_17, 'YYYY-MM-DD')).toBe('2026-08-17');
  });

  it('zero-pads numeric day and month but not the spelled-out forms', () => {
    expect(formatDate(JAN_5, 'DD/MM/YYYY')).toBe('05/01/2026');
    expect(formatDate(JAN_5, 'YYYY-MM-DD')).toBe('2026-01-05');
    expect(formatDate(JAN_5, 'D MMM YYYY')).toBe('5 Jan 2026');
    expect(formatDate(JAN_5, 'MMM D, YYYY')).toBe('Jan 5, 2026');
  });

  it('names December correctly (last-index off-by-one guard)', () => {
    const dec = { year: 2026, month: 12, day: 31 };
    expect(formatDate(dec, 'D MMMM YYYY')).toBe('31 December 2026');
    expect(formatDate(dec, 'D MMM YYYY')).toBe('31 Dec 2026');
  });

  it('produces a non-empty string for every declared format', () => {
    for (const format of DATE_FORMATS) {
      expect(formatDate(AUG_17, format.key).length).toBeGreaterThan(0);
    }
  });
});

describe('parseIsoDate', () => {
  it('parses a valid input value', () => {
    expect(parseIsoDate('2026-08-17')).toEqual(AUG_17);
  });

  it('does NOT shift the day across time zones', () => {
    // `new Date('2026-08-17')` is UTC midnight, which is 16 Aug in the Americas.
    // The parser must stay on calendar parts.
    const parts = parseIsoDate('2026-08-17');
    expect(parts?.day).toBe(17);
    expect(parts?.month).toBe(8);
  });

  it('rejects malformed input', () => {
    expect(parseIsoDate('')).toBeNull();
    expect(parseIsoDate('17/08/2026')).toBeNull();
    expect(parseIsoDate('2026-8-17')).toBeNull();
    expect(parseIsoDate('not-a-date')).toBeNull();
  });

  it('rejects out-of-range months and days', () => {
    expect(parseIsoDate('2026-13-01')).toBeNull();
    expect(parseIsoDate('2026-00-01')).toBeNull();
    expect(parseIsoDate('2026-02-30')).toBeNull();
    expect(parseIsoDate('2026-04-31')).toBeNull();
  });

  it('accepts a leap day only in a leap year', () => {
    expect(parseIsoDate('2024-02-29')).toEqual({ year: 2024, month: 2, day: 29 });
    expect(parseIsoDate('2026-02-29')).toBeNull();
  });

  it('round-trips through toIsoDate', () => {
    for (const iso of ['2026-08-17', '2026-01-05', '2024-02-29', '1999-12-31']) {
      expect(toIsoDate(parseIsoDate(iso)!)).toBe(iso);
    }
  });
});

describe('daysInMonth', () => {
  it('knows month lengths including leap years', () => {
    expect(daysInMonth(2026, 1)).toBe(31);
    expect(daysInMonth(2026, 2)).toBe(28);
    expect(daysInMonth(2024, 2)).toBe(29);
    expect(daysInMonth(2000, 2)).toBe(29); // divisible by 400
    expect(daysInMonth(1900, 2)).toBe(28); // divisible by 100, not 400
    expect(daysInMonth(2026, 4)).toBe(30);
    expect(daysInMonth(2026, 12)).toBe(31);
  });
});

describe('todayParts', () => {
  it('reads local calendar fields from the supplied date', () => {
    const local = new Date(2026, 7, 17, 23, 30);
    expect(todayParts(local)).toEqual(AUG_17);
  });

  it('stays on the local day late at night', () => {
    // 23:30 local on 31 Dec is already 1 Jan in UTC for +05:30 — parts must
    // still report the local calendar day.
    const local = new Date(2026, 11, 31, 23, 30);
    expect(todayParts(local)).toEqual({ year: 2026, month: 12, day: 31 });
  });
});

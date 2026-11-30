import { describe, expect, it } from 'vitest';
import { fillDailyTrend } from '../../../api/analytics/_trend';

describe('fillDailyTrend', () => {
  // 2026-11-30 12:00 UTC is 2026-11-30 20:00 in Ulaanbaatar.
  const now = new Date('2026-11-30T12:00:00Z');

  it('returns one row per day for the whole window, zero-filling missing days', () => {
    const out = fillDailyTrend([{ date: '2026-11-28', sessions: 5 }], now, 5);
    expect(out).toEqual([
      { date: '2026-11-26', sessions: 0 },
      { date: '2026-11-27', sessions: 0 },
      { date: '2026-11-28', sessions: 5 },
      { date: '2026-11-29', sessions: 0 },
      { date: '2026-11-30', sessions: 0 },
    ]);
  });

  it('anchors on Ulaanbaatar today, not UTC today', () => {
    // 2026-11-30 17:00 UTC is already 2026-12-01 in Ulaanbaatar.
    const out = fillDailyTrend([], new Date('2026-11-30T17:00:00Z'), 2);
    expect(out.map((r) => r.date)).toEqual(['2026-11-30', '2026-12-01']);
  });

  it('extends to a later date GA4 returned when the property timezone runs ahead', () => {
    const out = fillDailyTrend([{ date: '2026-12-01', sessions: 3 }], now, 2);
    expect(out).toEqual([
      { date: '2026-11-30', sessions: 0 },
      { date: '2026-12-01', sessions: 3 },
    ]);
  });

  it('crosses month boundaries and ignores malformed dates', () => {
    const out = fillDailyTrend([{ date: '(other)', sessions: 9 }, { date: '2026-11-01', sessions: 2 }], new Date('2026-11-02T00:00:00Z'), 3);
    expect(out).toEqual([
      { date: '2026-10-31', sessions: 0 },
      { date: '2026-11-01', sessions: 2 },
      { date: '2026-11-02', sessions: 0 },
    ]);
  });
});

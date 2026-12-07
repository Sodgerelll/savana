/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, expect, it } from 'vitest';
import { fetchSummary, periodStarts } from '../../../api/analytics/_summary';

describe('fetchSummary', () => {
  // 2026-11-30 20:00 UTC is already 2026-12-01 in Ulaanbaatar.
  const now = new Date('2026-11-30T20:00:00Z');

  it('asks for four named ranges and reads each one back by name', async () => {
    let request: any;
    const out = await fetchSummary(async (body) => {
      request = body;
      return {
        rows: [
          { dimensionValues: [{ value: 'thisYear' }], metricValues: [{ value: '120' }] },
          { dimensionValues: [{ value: 'today' }], metricValues: [{ value: '4' }] },
          { dimensionValues: [{ value: 'last7Days' }], metricValues: [{ value: '30' }] },
        ],
      };
    }, now);

    expect(request.dateRanges.map((r: any) => r.name)).toEqual(['today', 'last7Days', 'thisMonth', 'thisYear']);
    // GA4 leaves out a range with no sessions; it reads as 0.
    expect(out).toEqual({ today: 4, last7Days: 30, thisMonth: 0, thisYear: 120, updatedAt: now.toISOString() });
  });

  it('sends month and year starts as relative dates, so they cannot pass GA4 "today"', async () => {
    let request: any;
    await fetchSummary(async (body) => {
      request = body;
      return {};
    }, now);
    const byName = Object.fromEntries(request.dateRanges.map((r: any) => [r.name, r]));
    // 1 Dec in Ulaanbaatar: the month began today, the year 334 days ago.
    expect(byName.thisMonth).toMatchObject({ startDate: 'today', endDate: 'today' });
    expect(byName.thisYear).toMatchObject({ startDate: '334daysAgo', endDate: 'today' });
  });

  it('counts the month from the Ulaanbaatar calendar, not the UTC one', () => {
    // 2026-12-15 18:00 UTC is 16 Dec in Ulaanbaatar.
    expect(periodStarts(new Date('2026-12-15T18:00:00Z'))).toEqual({ monthStart: '15daysAgo', yearStart: '349daysAgo' });
    // 1 Jan in Ulaanbaatar while UTC is still in the old year.
    expect(periodStarts(new Date('2026-12-31T20:00:00Z'))).toEqual({ monthStart: 'today', yearStart: 'today' });
  });

  it('reads all zeros from an empty report', async () => {
    const out = await fetchSummary(async () => ({}), now);
    expect(out).toMatchObject({ today: 0, last7Days: 0, thisMonth: 0, thisYear: 0 });
  });
});

/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, expect, it } from 'vitest';
import { fetchSummary } from '../../../api/analytics/_summary';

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

  it('reads all zeros from an empty report', async () => {
    const out = await fetchSummary(async () => ({}), now);
    expect(out).toMatchObject({ today: 0, last7Days: 0, thisMonth: 0, thisYear: 0 });
  });
});

// Visit totals (GA4 `sessions`) for today, the last 7 days, this month and this
// year. Shared by api/analytics/summary.ts (the public footer widget, cached),
// api/analytics/charts.ts (the admin page, also cached 10 min) and the Vite
// dev mirror in vite.config.ts — each passes in its own way of calling runReport.

/* eslint-disable @typescript-eslint/no-explicit-any */

export interface Summary {
  today: number;
  last7Days: number;
  thisMonth: number;
  thisYear: number;
  updatedAt: string;
}

export type RunReport = (body: Record<string, unknown>) => Promise<unknown>;

// Property reporting timezone assumed for month/year boundaries. GA4 itself
// resolves "today"/"7daysAgo" using the property's own configured timezone.
const REPORT_TIMEZONE = 'Asia/Ulaanbaatar';

/** The calendar date it is now in `timeZone`, as numbers. */
function datePartsInTimezone(date: Date, timeZone: string): { year: number; month: number; day: number } {
  const [year, month, day] = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  })
    .format(date)
    .split('-')
    .map(Number);
  return { year, month, day };
}

/**
 * The month and year ranges as GA4 relative dates ("NdaysAgo"), counted from the
 * Ulaanbaatar calendar. Sent as fixed dates they broke whenever the property's own
 * "today" was still yesterday — on the 1st, start_date came out after end_date and
 * GA4 refused the whole report. Relative dates resolve in the same timezone as
 * endDate 'today', so a range can never run backwards.
 */
function daysAgo(n: number): string {
  return n <= 0 ? 'today' : `${n}daysAgo`;
}

export function periodStarts(now: Date): { monthStart: string; yearStart: string } {
  const { year, month, day } = datePartsInTimezone(now, REPORT_TIMEZONE);
  const dayOfYear = Math.round((Date.UTC(year, month - 1, day) - Date.UTC(year, 0, 1)) / 86_400_000);
  return { monthStart: daysAgo(day - 1), yearStart: daysAgo(dayOfYear) };
}

function parseSessionCount(report: any, rangeName: string): number {
  const rows = (report?.rows ?? []) as Array<{ dimensionValues?: Array<{ value?: string }>; metricValues?: Array<{ value?: string }> }>;
  const row = rows.find((r) => r.dimensionValues?.[0]?.value === rangeName);
  const raw = row?.metricValues?.[0]?.value;
  const parsed = raw ? Number(raw) : 0;
  return Number.isFinite(parsed) ? parsed : 0;
}

export async function fetchSummary(run: RunReport, now: Date = new Date()): Promise<Summary> {
  const { monthStart, yearStart } = periodStarts(now);

  const report = await run({
    dateRanges: [
      { startDate: 'today', endDate: 'today', name: 'today' },
      { startDate: '6daysAgo', endDate: 'today', name: 'last7Days' },
      { startDate: monthStart, endDate: 'today', name: 'thisMonth' },
      { startDate: yearStart, endDate: 'today', name: 'thisYear' },
    ],
    metrics: [{ name: 'sessions' }],
  });

  return {
    today: parseSessionCount(report, 'today'),
    last7Days: parseSessionCount(report, 'last7Days'),
    thisMonth: parseSessionCount(report, 'thisMonth'),
    thisYear: parseSessionCount(report, 'thisYear'),
    updatedAt: now.toISOString(),
  };
}

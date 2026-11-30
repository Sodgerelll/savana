// GA4 leaves days with no sessions out of a `date` report entirely, so a raw
// 30-day trend has holes and the chart silently skips them. This pads the
// window to one row per calendar day, with 0 for the days GA4 left out.
// Shared by api/analytics/charts.ts and the Vite dev mirror in vite.config.ts.

export const TREND_DAYS = 30;

// Property reporting timezone assumed for "today". GA4 resolves its own
// "29daysAgo"/"today" in the property's configured timezone; if that differs,
// the window is anchored on the latest date GA4 returned instead.
const REPORT_TIMEZONE = 'Asia/Ulaanbaatar';

function isoDateInTimezone(date: Date, timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
}

function shiftIsoDate(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Returns exactly `days` rows, oldest first, ending today (or on GA4's latest date if later). */
export function fillDailyTrend(
  rows: Array<{ date: string; sessions: number }>,
  now: Date = new Date(),
  days: number = TREND_DAYS,
): Array<{ date: string; sessions: number }> {
  const byDate = new Map<string, number>();
  for (const row of rows) {
    if (/^\d{4}-\d{2}-\d{2}$/.test(row.date)) byDate.set(row.date, (byDate.get(row.date) ?? 0) + row.sessions);
  }

  let end = isoDateInTimezone(now, REPORT_TIMEZONE);
  for (const date of byDate.keys()) {
    if (date > end) end = date;
  }

  const filled: Array<{ date: string; sessions: number }> = [];
  for (let offset = days - 1; offset >= 0; offset -= 1) {
    const date = shiftIsoDate(end, -offset);
    filled.push({ date, sessions: byDate.get(date) ?? 0 });
  }
  return filled;
}

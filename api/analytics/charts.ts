// GET /api/analytics/charts
// Admin-only — everything the admin Analytics page shows: the visit totals
// (today / 7 days / month / year) and the last 30 days broken down by day,
// device, operating system, traffic channel and page. GA4 is asked at most
// once every 10 minutes; in between, the answer comes from the cache (memory,
// then Firestore `_system/gaChartsCache`, which outlives a cold start).
// No PII, but it is the shop's own traffic data and every uncached call spends
// GA4 quota, so it answers admins only.

/* eslint-disable @typescript-eslint/no-explicit-any */
import { getAdminFirestore } from '../bonum/_firebaseAdmin.js';
import { isGa4Configured, runBatchReport, runReport } from './_gaClient.js';
import { fillDailyTrend } from './_trend.js';
import { fetchSummary, type Summary } from './_summary.js';
import { requirePrivilegedCaller } from '../chat/_lib/auth.js';

import { logError } from '../_lib/errorLog.js';
interface ChartData {
  summary: Summary;
  trend: Array<{ date: string; sessions: number }>;
  devices: Array<{ device: string; sessions: number }>;
  /** GA4 `operatingSystem`: iOS, Android, Windows, Macintosh, … */
  os: Array<{ os: string; sessions: number }>;
  channels: Array<{ channel: string; sessions: number }>;
  topPages: Array<{ path: string; pageviews: number }>;
  /** The GA4 property read — lets the admin page say which one came back empty. */
  propertyId: string;
  updatedAt: string;
}

const CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes
const CACHE_COLLECTION = '_system';
const CACHE_DOC = 'gaChartsCache';
/**
 * Bumped whenever ChartData changes shape, so a cache written by an older
 * build (without `summary` / `os`) is refetched instead of served.
 */
const CACHE_VERSION = 2;

type CacheEntry = { value: ChartData; expiresAt: number; version: number };

let _memoryCache: CacheEntry | null = null;

function isFresh(entry: CacheEntry | null): entry is CacheEntry {
  return Boolean(entry) && entry!.version === CACHE_VERSION && Date.now() < entry!.expiresAt;
}

async function readPersisted(): Promise<CacheEntry | null> {
  const dbPromise = getAdminFirestore();
  if (!dbPromise) return null;
  try {
    const db = await dbPromise;
    const snap = await db.collection(CACHE_COLLECTION).doc(CACHE_DOC).get();
    if (!snap.exists) return null;
    const data = snap.data() as Partial<CacheEntry>;
    if (!data.value || !data.expiresAt) return null;
    return { value: data.value, expiresAt: data.expiresAt, version: data.version ?? 1 };
  } catch {
    return null; // best-effort — fall back to fetching fresh data
  }
}

async function writePersisted(entry: CacheEntry): Promise<void> {
  const dbPromise = getAdminFirestore();
  if (!dbPromise) return;
  try {
    const db = await dbPromise;
    await db.collection(CACHE_COLLECTION).doc(CACHE_DOC).set(entry);
  } catch {
    // best-effort — ignore persistence failures
  }
}

function rows(report: any): Array<{ dimensionValues?: Array<{ value?: string }>; metricValues?: Array<{ value?: string }> }> {
  return (report?.rows ?? []) as Array<{ dimensionValues?: Array<{ value?: string }>; metricValues?: Array<{ value?: string }> }>;
}

function num(value: string | undefined): number {
  const parsed = value ? Number(value) : 0;
  return Number.isFinite(parsed) ? parsed : 0;
}

// GA4 returns the `date` dimension as "YYYYMMDD" — normalize to ISO for the frontend.
function formatGaDate(value: string | undefined): string {
  if (!value || value.length !== 8) return value ?? '';
  return `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)}`;
}

async function fetchChartData(): Promise<ChartData> {
  const dateRange = { startDate: '29daysAgo', endDate: 'today' };

  // batchRunReports takes at most 5 requests, so the totals go out alongside it.
  const [summary, [trendReport, devicesReport, osReport, channelsReport, pagesReport]] = await Promise.all([
    fetchSummary(runReport),
    runBatchReport([
      {
        dateRanges: [dateRange],
        dimensions: [{ name: 'date' }],
        metrics: [{ name: 'sessions' }],
        orderBys: [{ dimension: { dimensionName: 'date' } }],
      },
      {
        dateRanges: [dateRange],
        dimensions: [{ name: 'deviceCategory' }],
        metrics: [{ name: 'sessions' }],
        orderBys: [{ metric: { metricName: 'sessions' }, desc: true }],
      },
      {
        dateRanges: [dateRange],
        dimensions: [{ name: 'operatingSystem' }],
        metrics: [{ name: 'sessions' }],
        orderBys: [{ metric: { metricName: 'sessions' }, desc: true }],
        limit: '8',
      },
      {
        dateRanges: [dateRange],
        dimensions: [{ name: 'sessionDefaultChannelGroup' }],
        metrics: [{ name: 'sessions' }],
        orderBys: [{ metric: { metricName: 'sessions' }, desc: true }],
        limit: '8',
      },
      {
        dateRanges: [dateRange],
        dimensions: [{ name: 'pagePath' }],
        metrics: [{ name: 'screenPageViews' }],
        orderBys: [{ metric: { metricName: 'screenPageViews' }, desc: true }],
        limit: '10',
      },
    ]),
  ]);

  return {
    summary,
    trend: fillDailyTrend(
      rows(trendReport).map((row) => ({
        date: formatGaDate(row.dimensionValues?.[0]?.value),
        sessions: num(row.metricValues?.[0]?.value),
      })),
    ),
    devices: rows(devicesReport).map((row) => ({
      device: row.dimensionValues?.[0]?.value ?? 'unknown',
      sessions: num(row.metricValues?.[0]?.value),
    })),
    os: rows(osReport).map((row) => ({
      os: row.dimensionValues?.[0]?.value ?? '(not set)',
      sessions: num(row.metricValues?.[0]?.value),
    })),
    channels: rows(channelsReport).map((row) => ({
      channel: row.dimensionValues?.[0]?.value ?? 'Unassigned',
      sessions: num(row.metricValues?.[0]?.value),
    })),
    topPages: rows(pagesReport).map((row) => ({
      path: row.dimensionValues?.[0]?.value ?? '/',
      pageviews: num(row.metricValues?.[0]?.value),
    })),
    propertyId: process.env.GA4_PROPERTY_ID ?? '',
    updatedAt: new Date().toISOString(),
  };
}

export default async function handler(req: any, res: any): Promise<void> {
  if (req.method !== 'GET') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  const authorization = await requirePrivilegedCaller(req);
  if (!authorization.ok) {
    res.status(authorization.status).json({ error: authorization.error });
    return;
  }

  if (!isGa4Configured()) {
    res.status(503).json({ error: 'Google Analytics is not configured (GA4_PROPERTY_ID / GA4_SERVICE_ACCOUNT_JSON).' });
    return;
  }

  // The server-side cache below is the only one: no browser or CDN copy on top of it.
  res.setHeader('Cache-Control', 'no-store');

  try {
    if (isFresh(_memoryCache)) {
      res.status(200).json(_memoryCache.value);
      return;
    }

    const persisted = await readPersisted();
    if (isFresh(persisted)) {
      _memoryCache = persisted;
      res.status(200).json(persisted.value);
      return;
    }

    const entry: CacheEntry = { value: await fetchChartData(), expiresAt: Date.now() + CACHE_TTL_MS, version: CACHE_VERSION };
    _memoryCache = entry;
    await writePersisted(entry);

    res.status(200).json(entry.value);
  } catch (err) {
    await logError({ source: 'system', action: 'analytics/charts', message: 'failed', error: err });
    // A stale answer beats an error page, as long as it has the current shape.
    if (_memoryCache?.version === CACHE_VERSION) {
      res.status(200).json(_memoryCache.value);
      return;
    }
    res.status(500).json({ error: err instanceof Error ? err.message : 'Internal error' });
  }
}

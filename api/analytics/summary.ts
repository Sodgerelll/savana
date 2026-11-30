// GET /api/analytics/summary
// Public endpoint — total site visits (GA4 `sessions`) for today, last 7 days,
// this month, and this year. Powers the public footer visitor-stats widget. No PII, safe to expose without auth.
// Cached (10 min) because every storefront visitor can call it; the admin page
// reads the same numbers through api/analytics/charts.ts, with its own cache.

/* eslint-disable @typescript-eslint/no-explicit-any */
import { getAdminFirestore } from '../bonum/_firebaseAdmin.js';
import { isGa4Configured, runReport } from './_gaClient.js';
import { fetchSummary, type Summary } from './_summary.js';

import { logError } from '../_lib/errorLog.js';
const CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes
const CACHE_COLLECTION = '_system';
const CACHE_DOC = 'gaSummaryCache';

let _memoryCache: { value: Summary; expiresAt: number } | null = null;

async function readPersistedSummary(): Promise<{ value: Summary; expiresAt: number } | null> {
  const dbPromise = getAdminFirestore();
  if (!dbPromise) return null;
  try {
    const db = await dbPromise;
    const snap = await db.collection(CACHE_COLLECTION).doc(CACHE_DOC).get();
    if (!snap.exists) return null;
    const data = snap.data() as { value?: Summary; expiresAt?: number };
    if (!data.value || !data.expiresAt) return null;
    return { value: data.value, expiresAt: data.expiresAt };
  } catch {
    return null; // best-effort — fall back to fetching fresh data
  }
}

async function writePersistedSummary(entry: { value: Summary; expiresAt: number }): Promise<void> {
  const dbPromise = getAdminFirestore();
  if (!dbPromise) return;
  try {
    const db = await dbPromise;
    await db.collection(CACHE_COLLECTION).doc(CACHE_DOC).set(entry);
  } catch {
    // best-effort — ignore persistence failures
  }
}

export default async function handler(req: any, res: any): Promise<void> {
  if (req.method !== 'GET') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  if (!isGa4Configured()) {
    res.status(503).json({ error: 'Google Analytics is not configured (GA4_PROPERTY_ID / GA4_SERVICE_ACCOUNT_JSON).' });
    return;
  }

  try {
    if (_memoryCache && Date.now() < _memoryCache.expiresAt) {
      res.status(200).json(_memoryCache.value);
      return;
    }

    const persisted = await readPersistedSummary();
    if (persisted && Date.now() < persisted.expiresAt) {
      _memoryCache = persisted;
      res.status(200).json(persisted.value);
      return;
    }

    const value = await fetchSummary(runReport);
    const entry = { value, expiresAt: Date.now() + CACHE_TTL_MS };
    _memoryCache = entry;
    await writePersistedSummary(entry);

    res.status(200).json(value);
  } catch (err) {
    await logError({ source: 'system', action: 'analytics/summary', message: 'failed', error: err });
    // Serve a stale cached value rather than breaking the public footer, if we have one.
    if (_memoryCache) {
      res.status(200).json(_memoryCache.value);
      return;
    }
    res.status(500).json({ error: err instanceof Error ? err.message : 'Internal error' });
  }
}

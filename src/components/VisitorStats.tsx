import { useEffect, useState } from "react";
import { BarChart3 } from "lucide-react";
import { useLanguage } from "../context/LanguageContext";

// Public visit counts (GA4 sessions) for the footer, served by
// api/analytics/summary.ts, which caches GA4 for 10 minutes server-side.

interface GaSummary {
  today: number;
  last7Days: number;
  thisMonth: number;
  updatedAt: string;
}

const CACHE_KEY = "savana_ga_summary_cache";
const CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes, matching the server cache

function readCache(): GaSummary | null {
  try {
    const raw = sessionStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { value: GaSummary; expiresAt: number };
    if (Date.now() >= parsed.expiresAt) return null;
    return parsed.value;
  } catch {
    return null;
  }
}

function writeCache(value: GaSummary): void {
  try {
    sessionStorage.setItem(CACHE_KEY, JSON.stringify({ value, expiresAt: Date.now() + CACHE_TTL_MS }));
  } catch {
    // best-effort — ignore storage failures (e.g. private browsing)
  }
}

export default function VisitorStats() {
  const { language } = useLanguage();
  const [data, setData] = useState<GaSummary | null>(() => readCache());

  useEffect(() => {
    if (data) return;
    let cancelled = false;
    fetch("/api/analytics/summary")
      .then((res) => (res.ok ? (res.json() as Promise<GaSummary>) : null))
      .then((summary) => {
        if (cancelled || !summary) return;
        writeCache(summary);
        setData(summary);
      })
      .catch(() => {
        // fail silently — the public footer must never break for this
      });
    return () => {
      cancelled = true;
    };
  }, [data]);

  // Nothing to show until GA4 answers, and a row of zeros reads as broken.
  if (!data || (!data.today && !data.last7Days && !data.thisMonth)) return null;

  const mn = language === "MN";
  const formatNumber = (n: number) => n.toLocaleString("en-US");

  const items: Array<[string, number]> = [
    [mn ? "Өнөөдөр" : "Today", data.today],
    [mn ? "7 хоног" : "7 days", data.last7Days],
    [mn ? "Энэ сар" : "This month", data.thisMonth],
  ];

  return (
    <div className="visitor-stats" aria-label={mn ? "Сайтын хандалт" : "Site visits"}>
      <span className="visitor-stats-title">
        <BarChart3 size={14} aria-hidden="true" />
        {mn ? "Хандалт" : "Visits"}
      </span>
      {items.map(([label, value]) => (
        <span key={label} className="visitor-stats-item">
          <span className="visitor-stats-label">{label}</span>
          <span className="visitor-stats-value">{formatNumber(value)}</span>
        </span>
      ))}
    </div>
  );
}

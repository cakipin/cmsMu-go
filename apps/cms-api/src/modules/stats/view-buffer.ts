/**
 * 🛡️ Zero-D1-Write L1 RAM View Buffer Counter for core cmsMu (ERR-012 Compliant)
 *
 * INVARIANTS (docs/ERROR_REGISTRY.md #5 - ERR-012):
 * 1. Cloudflare D1 DIHARAMKAN SECARA MUTLAK menerima mutasi penulisan telemetri
 *    (`UPDATE posts SET views = views + ...`, `INSERT INTO daily_stats`, `visitors`).
 * 2. Dilarang menulis ke Cloudflare KV per-pageview (1.000 KV writes/hari Free Tier
 *    akan habis hanya dalam 500 pageviews/hari).
 * 3. Buffer telemetri ditampung di L1 RAM Isolate (kapasitas LRU terbatas max 2.000 entri)
 *    untuk pembacaan in-memory / observabilitas ringan, dengan 0 D1 rows written & 0 KV writes.
 */

import type { Bindings } from "../../types";

const MAX_RAM_BUFFER_ENTRIES = 2000;
const ramItemViews = new Map<string, number>();
const ramDailyViews = new Map<string, number>();

export interface ViewBufferResult {
  buffered: boolean;
  flushedToD1: boolean;
  currentBuffer: number;
}

/**
 * Record a pageview strictly inside L1 RAM Isolate (0 D1 writes, 0 KV writes).
 * Compliant with ERR-012 Zero-D1 Telemetry Exemption Invariant.
 */
export async function recordBufferedView(
  _env: Bindings,
  type: "post" | "page",
  id: number,
  _options?: { threshold?: number }
): Promise<ViewBufferResult> {
  if (!Number.isFinite(id) || id <= 0) {
    return { buffered: false, flushedToD1: false, currentBuffer: 0 };
  }

  const key = `${type}:${id}`;
  const todayWib = getTodayWib();

  if (!ramItemViews.has(key) && ramItemViews.size >= MAX_RAM_BUFFER_ENTRIES) {
    const oldestKey = ramItemViews.keys().next().value;
    if (oldestKey !== undefined) ramItemViews.delete(oldestKey);
  }
  const nextItemCount = (ramItemViews.get(key) || 0) + 1;
  ramItemViews.set(key, nextItemCount);

  if (!ramDailyViews.has(todayWib) && ramDailyViews.size >= 31) {
    const oldestDay = ramDailyViews.keys().next().value;
    if (oldestDay !== undefined) ramDailyViews.delete(oldestDay);
  }
  ramDailyViews.set(todayWib, (ramDailyViews.get(todayWib) || 0) + 1);

  return {
    buffered: true,
    flushedToD1: false, // ERR-012: 0 D1 telemetry writes!
    currentBuffer: nextItemCount,
  };
}

/**
 * Ambil snapshot buffer L1 RAM (untuk observabilitas tanpa menyentuh D1).
 */
export function getBufferedViewSnapshot(): {
  items: number;
  todayViews: number;
} {
  const todayWib = getTodayWib();
  return {
    items: ramItemViews.size,
    todayViews: ramDailyViews.get(todayWib) || 0,
  };
}

/**
 * Get date string in YYYY-MM-DD for WIB (UTC+7).
 */
function getTodayWib(): string {
  const now = new Date();
  const utc = now.getTime() + now.getTimezoneOffset() * 60000;
  const wib = new Date(utc + 7 * 3600000);
  return wib.toISOString().split("T")[0];
}

/**
 * ⚡ CMSMU MULTI-TIER READ-THROUGH CACHE & LOOKAHEAD PAGINATOR
 * Arsitektur L1 Isolate RAM (Bounded LRU) -> L2 Cloudflare KV -> Origin Loader (D1).
 * Menjamin 0 D1 Row Read pada Cache Hit dan ketahanan penuh saat KV gangguan.
 * Otoritas: @db-architect
 */

export interface KvLikeNamespace {
  get(key: string): Promise<string | null>;
  put(
    key: string,
    value: string,
    options?: { expirationTtl?: number }
  ): Promise<void>;
  delete(key: string): Promise<void>;
  list?(options?: {
    prefix?: string;
    limit?: number;
  }): Promise<{ keys: Array<{ name: string }> }>;
}

export interface CachedQueryOptions {
  /**
   * Binding Cloudflare KV opsional (L2 Cache). Jika tidak tersedia, otomatis berjalan dengan L1 RAM.
   */
  kv?: KvLikeNamespace | null;
  /**
   * TTL default dalam satuan detik untuk penyimpanan cache.
   * Untuk Cloudflare KV, otomatis disesuaikan minimal 60 detik (batas bawah Cloudflare KV).
   * @default 300
   */
  ttlSeconds?: number;
  /**
   * TTL khusus L1 RAM dalam detik (default: min(ttlSeconds, 60) untuk menjaga konsistensi antar-isolate).
   */
  ramTtlSeconds?: number;
  /**
   * Batas maksimum entri di dalam L1 Isolate RAM Map (eviksi LRU sederhana).
   * @default 250
   */
  ramMaxEntries?: number;
  /**
   * Prefix namespace opsional untuk mengisolasi key cache (contoh: "cmsmu:q:").
   * @default ""
   */
  namespace?: string;
}

export interface LookaheadPageResult<T> {
  items: T[];
  hasNextPage: boolean;
}

export interface CacheStatsSnapshot {
  l1Hits: number;
  l2Hits: number;
  misses: number;
  kvErrors: number;
  ramSize: number;
}

interface RamCacheEntry<V> {
  value: V;
  expiresAt: number;
}

export interface CachedQueryInstance {
  get<T>(
    key: string,
    loader: () => Promise<T>,
    options?: { ttlSeconds?: number; skipKv?: boolean; skipKvOnNull?: boolean }
  ): Promise<T>;
  paginate<T>(
    key: string,
    limit: number,
    loaderNPlus1: (fetchLimit: number) => Promise<T[]>,
    options?: { ttlSeconds?: number }
  ): Promise<LookaheadPageResult<T>>;
  invalidate(
    keyOrPrefix: string,
    options?: { prefix?: boolean }
  ): Promise<number>;
  clearRam(): void;
  getStats(): CacheStatsSnapshot;
}

const MIN_KV_TTL_SECONDS = 60;
const DEFAULT_TTL_SECONDS = 300;
const DEFAULT_RAM_MAX_ENTRIES = 250;

export function createCachedQuery(
  config: CachedQueryOptions = {}
): CachedQueryInstance {
  const kv = config.kv ?? null;
  const defaultTtlSeconds = Math.max(1, config.ttlSeconds ?? DEFAULT_TTL_SECONDS);
  const defaultRamTtlSeconds = Math.max(
    1,
    config.ramTtlSeconds ?? Math.min(defaultTtlSeconds, 60)
  );
  const ramMaxEntries = Math.max(1, config.ramMaxEntries ?? DEFAULT_RAM_MAX_ENTRIES);
  const namespace = config.namespace ? `${config.namespace}:` : "";

  const ramCache = new Map<string, RamCacheEntry<unknown>>();

  const stats: CacheStatsSnapshot = {
    l1Hits: 0,
    l2Hits: 0,
    misses: 0,
    kvErrors: 0,
    ramSize: 0,
  };

  function resolveKey(rawKey: string): string {
    if (!rawKey || typeof rawKey !== "string") {
      throw new Error("[CachedQuery] Cache key wajib berupa string tidak kosong.");
    }
    return namespace && !rawKey.startsWith(namespace)
      ? `${namespace}${rawKey}`
      : rawKey;
  }

  function readFromRam<T>(fullKey: string, now: number): { hit: boolean; value?: T } {
    const entry = ramCache.get(fullKey);
    if (!entry) {
      return { hit: false };
    }
    if (entry.expiresAt <= now) {
      ramCache.delete(fullKey);
      stats.ramSize = ramCache.size;
      return { hit: false };
    }
    // Refresh urutan LRU
    ramCache.delete(fullKey);
    ramCache.set(fullKey, entry);
    return { hit: true, value: entry.value as T };
  }

  function writeToRam<T>(fullKey: string, value: T, ttlSeconds: number, now: number): void {
    if (ramCache.has(fullKey)) {
      ramCache.delete(fullKey);
    } else if (ramCache.size >= ramMaxEntries) {
      const oldestKey = ramCache.keys().next().value;
      if (oldestKey !== undefined) {
        ramCache.delete(oldestKey);
      }
    }
    ramCache.set(fullKey, {
      value,
      expiresAt: now + ttlSeconds * 1000,
    });
    stats.ramSize = ramCache.size;
  }

  async function get<T>(
    key: string,
    loader: () => Promise<T>,
    options?: { ttlSeconds?: number; skipKv?: boolean; skipKvOnNull?: boolean }
  ): Promise<T> {
    const fullKey = resolveKey(key);
    const now = Date.now();
    const effectiveTtl = Math.max(1, options?.ttlSeconds ?? defaultTtlSeconds);
    const effectiveRamTtl = Math.min(effectiveTtl, defaultRamTtlSeconds);
    const useKv = Boolean(kv) && options?.skipKv !== true;

    // 1. Cek L1 Isolate RAM (< 0.1ms)
    const l1 = readFromRam<T>(fullKey, now);
    if (l1.hit) {
      stats.l1Hits += 1;
      return l1.value as T;
    }

    // 2. Cek L2 Cloudflare KV (~15ms, graceful fallback jika KV gagal)
    if (useKv && kv && typeof kv.get === "function") {
      try {
        const rawKv = await kv.get(fullKey);
        if (rawKv !== null && rawKv !== undefined) {
          const parsed = JSON.parse(rawKv) as T;
          stats.l2Hits += 1;
          writeToRam(fullKey, parsed, effectiveRamTtl, now);
          return parsed;
        }
      } catch {
        stats.kvErrors += 1;
      }
    }

    // 3. Cache Miss -> Panggil Loader (D1)
    stats.misses += 1;
    const freshData = await loader();

    // Simpan ke L1 RAM
    writeToRam(fullKey, freshData, effectiveRamTtl, now);

    // Simpan ke L2 KV (TTL minimal 60 detik sesuai spesifikasi Cloudflare KV; hindari cache-busting write pada null/search)
    const skipNull = options?.skipKvOnNull === true && freshData === null;
    if (useKv && !skipNull && kv && typeof kv.put === "function" && freshData !== undefined) {
      const kvTtl = Math.max(MIN_KV_TTL_SECONDS, effectiveTtl);
      try {
        await kv.put(fullKey, JSON.stringify(freshData), {
          expirationTtl: kvTtl,
        });
      } catch {
        stats.kvErrors += 1;
      }
    }

    return freshData;
  }

  async function paginate<T>(
    key: string,
    limit: number,
    loaderNPlus1: (fetchLimit: number) => Promise<T[]>,
    options?: { ttlSeconds?: number }
  ): Promise<LookaheadPageResult<T>> {
    const safeLimit = Math.max(1, Math.min(100, Math.floor(limit || 10)));
    const fetchLimit = safeLimit + 1;

    return get<LookaheadPageResult<T>>(
      key,
      async () => {
        const rows = await loaderNPlus1(fetchLimit);
        const safeRows = Array.isArray(rows) ? rows : [];
        const hasNextPage = safeRows.length > safeLimit;
        const items = hasNextPage ? safeRows.slice(0, safeLimit) : safeRows;
        return { items, hasNextPage };
      },
      options
    );
  }

  async function invalidate(
    keyOrPrefix: string,
    options?: { prefix?: boolean }
  ): Promise<number> {
    const fullTarget = resolveKey(keyOrPrefix);
    const isPrefix =
      options?.prefix === true || keyOrPrefix.endsWith("*");
    const cleanPrefix = fullTarget.endsWith("*")
      ? fullTarget.slice(0, -1)
      : fullTarget;

    let removedCount = 0;

    if (!isPrefix) {
      if (ramCache.delete(fullTarget)) {
        removedCount += 1;
      }
      stats.ramSize = ramCache.size;

      if (kv && typeof kv.delete === "function") {
        try {
          await kv.delete(fullTarget);
        } catch {
          stats.kvErrors += 1;
        }
      }
      return removedCount;
    }

    // Mode Prefix Invalidation
    for (const k of Array.from(ramCache.keys())) {
      if (k.startsWith(cleanPrefix)) {
        ramCache.delete(k);
        removedCount += 1;
      }
    }
    stats.ramSize = ramCache.size;

    if (kv && typeof kv.list === "function" && typeof kv.delete === "function") {
      try {
        // Bounded to 25 keys + concurrent delete agar tidak menabrak batas 50 subrequest Worker
        const listed = await kv.list({ prefix: cleanPrefix, limit: 25 });
        if (listed && Array.isArray(listed.keys) && listed.keys.length > 0) {
          const batch = listed.keys.slice(0, 25);
          const outcomes = await Promise.allSettled(
            batch.map(item => kv.delete(item.name))
          );
          for (const outcome of outcomes) {
            if (outcome.status === "fulfilled") {
              removedCount += 1;
            } else {
              stats.kvErrors += 1;
            }
          }
        }
      } catch {
        stats.kvErrors += 1;
      }
    }

    return removedCount;
  }

  function clearRam(): void {
    ramCache.clear();
    stats.ramSize = 0;
  }

  function getStats(): CacheStatsSnapshot {
    return { ...stats, ramSize: ramCache.size };
  }

  return {
    get,
    paginate,
    invalidate,
    clearRam,
    getStats,
  };
}

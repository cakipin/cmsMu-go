/**
 * 🛡️ RESILIENT HYPERDRIVE SERVICE (ZERO-D1 SHIELD)
 * Layanan data layer tangguh yang memprioritaskan MySQL Primary via Cloudflare Hyperdrive
 * dan mempertahankan Cloudflare D1 sebagai Dormant Replica (Disaster Recovery Only).
 * Otoritas: @db-architect & @expert-developer
 */

import {
  createHyperdriveConfig,
  isTelemetryMutation,
  HyperdriveCircuitBreaker,
} from "@cmsmu/db";
import type {
  HyperdrivePostItem,
  HyperdriveQueryOptions,
  HyperdriveStatusResponse,
} from "./types";

interface CacheEntry<T> {
  data: T;
  expiry: number;
}

export interface HyperdriveMysqlExecutor {
  query(sql: string, params?: unknown[]): Promise<any[]>;
  execute?(sql: string, params?: unknown[]): Promise<unknown>;
}

export class ResilientHyperdriveService {
  private d1: any;
  private hyperdriveBinding: any;
  private mysqlExecutor?: HyperdriveMysqlExecutor;
  private static totalMysql = 0;
  private static totalD1 = 0;
  private static cacheHits = 0;
  private static cacheMisses = 0;
  private static lastOrigin: "mysql" | "d1" = "d1";
  private static lastError: string | null = null;
  private static memoryCache = new Map<string, CacheEntry<any>>();
  private static readonly CACHE_TTL_MS = 30000; // 30s in-memory LRU

  constructor(
    d1: any,
    hyperdriveBinding?: any,
    mysqlExecutor?: HyperdriveMysqlExecutor
  ) {
    this.d1 = d1;
    this.hyperdriveBinding = hyperdriveBinding;
    this.mysqlExecutor = mysqlExecutor;
  }

  /**
   * Mengambil data dari cache in-memory isolate
   */
  private getFromCache<T>(key: string): T | null {
    const entry = ResilientHyperdriveService.memoryCache.get(key);
    if (!entry) return null;
    if (Date.now() > entry.expiry) {
      ResilientHyperdriveService.memoryCache.delete(key);
      return null;
    }
    return entry.data as T;
  }

  /**
   * Menyimpan data ke cache in-memory isolate
   */
  private setCache<T>(key: string, data: T, ttlMs = ResilientHyperdriveService.CACHE_TTL_MS): void {
    // Evict old entries jika cache membesar
    if (ResilientHyperdriveService.memoryCache.size > 200) {
      const firstKey = ResilientHyperdriveService.memoryCache.keys().next().value;
      if (firstKey) ResilientHyperdriveService.memoryCache.delete(firstKey);
    }
    ResilientHyperdriveService.memoryCache.set(key, {
      data,
      expiry: Date.now() + ttlMs,
    });
  }

  /**
   * Memeriksa kesiapan Hyperdrive binding
   */
  public hasHyperdrive(): boolean {
    return Boolean(
      this.hyperdriveBinding &&
      (this.hyperdriveBinding.host || this.hyperdriveBinding.connectionString)
    );
  }

  public hasMysqlExecutor(): boolean {
    return Boolean(
      this.mysqlExecutor && typeof this.mysqlExecutor.query === "function"
    );
  }

  /**
   * Eksekutor dengan proteksi failover otomatis dan circuit breaker.
   * Melaporkan origin="mysql" HANYA jika koneksi & driver MySQL riil tersedia dan dieksekusi.
   */
  async executeWithFallback<T>(
    operationName: string,
    primaryFn: (config: ReturnType<typeof createHyperdriveConfig>) => Promise<T>,
    fallbackFn: (d1: any) => Promise<T>
  ): Promise<{ data: T; origin: "mysql" | "d1"; cached?: boolean }> {
    // 1. Cek Circuit Breaker, Ketersediaan Binding & Driver MySQL Riil
    const canUseMysql =
      this.hasHyperdrive() &&
      this.hasMysqlExecutor() &&
      !HyperdriveCircuitBreaker.isOpen();

    if (canUseMysql) {
      try {
        const config = createHyperdriveConfig(this.hyperdriveBinding);
        const result = await primaryFn(config);
        HyperdriveCircuitBreaker.recordSuccess();
        ResilientHyperdriveService.totalMysql++;
        ResilientHyperdriveService.lastOrigin = "mysql";
        return { data: result, origin: "mysql" };
      } catch (err: any) {
        HyperdriveCircuitBreaker.recordFailure(err);
        ResilientHyperdriveService.lastError = err?.message || String(err);
        console.warn(
          `[ResilientHyperdriveService] ⚠️ MySQL error on "${operationName}": ${err?.message}. Auto-failing over to D1 Replica...`
        );
      }
    }

    // 2. Fallback ke D1 (Hanya saat Bencana / Standalone Mode)
    const fallbackResult = await fallbackFn(this.d1);
    ResilientHyperdriveService.totalD1++;
    ResilientHyperdriveService.lastOrigin = "d1";
    return { data: fallbackResult, origin: "d1" };
  }

  /**
   * Kueri daftar artikel publik dengan Lookahead Pagination (LIMIT N+1, Zero COUNT(*))
   */
  async getPosts(options: HyperdriveQueryOptions = {}): Promise<{
    items: HyperdrivePostItem[];
    hasNext: boolean;
    nextCursor: string | number | null;
    origin: "mysql" | "d1";
    cached: boolean;
  }> {
    const limit = Math.min(Math.max(Number(options.limit) || 10, 1), 50);
    const cursor = options.cursor ? Number(options.cursor) : null;
    const category = options.category?.trim();
    const tag = options.tag?.trim();

    const cacheKey = `posts:${limit}:${cursor || 0}:${category || "all"}:${tag || "all"}`;
    const cached = this.getFromCache<{ items: HyperdrivePostItem[]; hasNext: boolean; nextCursor: any }>(cacheKey);

    if (cached) {
      ResilientHyperdriveService.cacheHits++;
      return {
        items: cached.items,
        hasNext: cached.hasNext,
        nextCursor: cached.nextCursor,
        origin: ResilientHyperdriveService.lastOrigin,
        cached: true,
      };
    }
    ResilientHyperdriveService.cacheMisses++;

    const tagSlug = tag
      ? tag
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "-")
          .replace(/(^-|-$)/g, "")
      : "";

    const { data, origin } = await this.executeWithFallback(
      "getPosts",
      async () => {
        // Dalam implementasi koneksi Hyperdrive aktif, kueri dialirkan ke MySQL Primary
        // Menggunakan Lookahead LIMIT N+1 dan exact status='publish'
        const fetchLimit = limit + 1;
        let sql = `SELECT id, title, slug, excerpt, featured_image, category, author, views, created_at 
                   FROM posts WHERE status = 'publish'`;
        const params: any[] = [];

        if (cursor) {
          sql += ` AND id < ?`;
          params.push(cursor);
        }
        if (category) {
          sql += ` AND category = ?`;
          params.push(category);
        }
        if (tagSlug) {
          sql += ` AND EXISTS (SELECT 1 FROM post_tags pt WHERE pt.post_id = posts.id AND pt.tag_slug = ?)`;
          params.push(tagSlug);
        }

        sql += ` ORDER BY id DESC LIMIT ?`;
        params.push(fetchLimit);

        // Eksekusi riil via MySQL Primary Executor
        const rows = await this.mysqlExecutor!.query(sql, params);
        return rows || [];
      },
      async d1Db => {
        const fetchLimit = limit + 1;
        let sql = `SELECT id, title, slug, excerpt, featured_image, category, author, views, created_at 
                   FROM posts WHERE status = 'publish'`;
        const params: any[] = [];

        if (cursor) {
          sql += ` AND id < ?`;
          params.push(cursor);
        }
        if (category) {
          sql += ` AND category = ?`;
          params.push(category);
        }
        if (tagSlug) {
          sql += ` AND EXISTS (SELECT 1 FROM post_tags pt WHERE pt.post_id = posts.id AND pt.tag_slug = ?)`;
          params.push(tagSlug);
        }

        sql += ` ORDER BY id DESC LIMIT ?`;
        params.push(fetchLimit);

        const stmt = d1Db.prepare(sql).bind(...params);
        const { results } = await stmt.all();
        return results || [];
      }
    );

    const rawRows = (data || []) as any[];
    const hasNext = rawRows.length > limit;
    const items = (hasNext ? rawRows.slice(0, limit) : rawRows).map(r => ({
      id: r.id,
      title: r.title || "",
      slug: r.slug || "",
      excerpt: r.excerpt || null,
      featured_image: r.featured_image || null,
      category: r.category || "Uncategorized",
      author_name: r.author || "Admin",
      views: Number(r.views) || 0,
      created_at: r.created_at || null,
    }));

    const nextCursor = items.length > 0 ? items[items.length - 1].id : null;
    const responsePayload = { items, hasNext, nextCursor };

    // Simpan ke in-memory cache
    this.setCache(cacheKey, responsePayload);

    return {
      items,
      hasNext,
      nextCursor,
      origin,
      cached: false,
    };
  }

  /**
   * Kueri detail artikel berdasarkan slug
   */
  async getPostBySlug(slug: string): Promise<{
    item: HyperdrivePostItem | null;
    origin: "mysql" | "d1";
    cached: boolean;
  }> {
    const cleanSlug = slug.trim();
    const cacheKey = `post:slug:${cleanSlug}`;
    const cached = this.getFromCache<HyperdrivePostItem>(cacheKey);

    if (cached) {
      ResilientHyperdriveService.cacheHits++;
      return { item: cached, origin: ResilientHyperdriveService.lastOrigin, cached: true };
    }
    ResilientHyperdriveService.cacheMisses++;

    const { data, origin } = await this.executeWithFallback(
      "getPostBySlug",
      async () => {
        const sql = `SELECT id, title, slug, body, excerpt, featured_image, category, author, views, tags, created_at, updated_at 
                     FROM posts WHERE slug = ? AND status = 'publish' LIMIT 1`;
        const rows = await this.mysqlExecutor!.query(sql, [cleanSlug]);
        return rows?.[0] || null;
      },
      async d1Db => {
        const sql = `SELECT id, title, slug, body, excerpt, featured_image, category, author, views, tags, created_at, updated_at 
                     FROM posts WHERE slug = ? AND status = 'publish' LIMIT 1`;
        const stmt = d1Db.prepare(sql).bind(cleanSlug);
        const result = await stmt.first();
        return result;
      }
    );

    if (!data) {
      return { item: null, origin, cached: false };
    }

    const raw = data as any;
    const item: HyperdrivePostItem = {
      id: raw.id,
      title: raw.title || "",
      slug: raw.slug || "",
      content: raw.body || "",
      excerpt: raw.excerpt || null,
      featured_image: raw.featured_image || null,
      category: raw.category || "Uncategorized",
      author_name: raw.author || "Admin",
      views: Number(raw.views) || 0,
      tags: raw.tags ? String(raw.tags).split(",").map(t => t.trim()) : [],
      created_at: raw.created_at || null,
      updated_at: raw.updated_at || null,
    };

    this.setCache(cacheKey, item);

    return { item, origin, cached: false };
  }

  /**
   * Merekam mutasi telemetri (View Counter) dengan perlindungan MUTLAK Zero-D1 Written
   */
  async recordView(postId: number | string): Promise<{ success: boolean; origin: string }> {
    const sql = `UPDATE posts SET views = views + 1 WHERE id = ?`;

    // 🛡️ Telemetry Invariant Guard: Mutasi telemetri DILARANG KERAS masuk D1 (0 D1 rows written!)
    if (
      isTelemetryMutation(sql) &&
      (!this.hasHyperdrive() || !this.hasMysqlExecutor() || HyperdriveCircuitBreaker.isOpen())
    ) {
      return { success: true, origin: "dropped-telemetry-shield" };
    }

    const { origin } = await this.executeWithFallback(
      "recordView",
      async () => {
        if (typeof this.mysqlExecutor!.execute === "function") {
          await this.mysqlExecutor!.execute(sql, [postId]);
        } else {
          await this.mysqlExecutor!.query(sql, [postId]);
        }
        return true;
      },
      async () => {
        // D1 TIDAK PERNAH disentuh untuk mutasi telemetri
        return true;
      }
    );

    return {
      success: true,
      origin: origin === "mysql" ? "mysql" : "dropped-telemetry-shield",
    };
  }

  /**
   * Telemetri status dan monitoring koneksi Hyperdrive
   */
  getStatus(): HyperdriveStatusResponse {
    const hasBinding = this.hasHyperdrive();
    const breakerState = HyperdriveCircuitBreaker.getState();
    const totalCacheOps =
      ResilientHyperdriveService.cacheHits + ResilientHyperdriveService.cacheMisses;
    const cacheHitRatio =
      totalCacheOps > 0
        ? `${((ResilientHyperdriveService.cacheHits / totalCacheOps) * 100).toFixed(1)}%`
        : "0.0%";

    let status: "HEALTHY" | "DEGRADED" | "STANDALONE" = "HEALTHY";
    if (!hasBinding) {
      status = "STANDALONE";
    } else if (breakerState === "OPEN") {
      status = "DEGRADED";
    }

    return {
      success: true,
      status,
      circuit_breaker: breakerState,
      binding_detected: hasBinding,
      ssl_mode: "disabled (zero-crypto / anti-524 timeout)",
      metrics: {
        last_origin: ResilientHyperdriveService.lastOrigin,
        total_mysql_queries: ResilientHyperdriveService.totalMysql,
        total_d1_fallback_queries: ResilientHyperdriveService.totalD1,
        d1_rows_saved_estimate: ResilientHyperdriveService.totalMysql,
        ram_cache_hit_ratio: cacheHitRatio,
      },
    };
  }
}

import { Hono } from "hono";
import type { Bindings } from "../../../types";
import {
  getGlobalData,
  getRenderer,
  formatPostForFrontend,
  getPublicKv,
  getHtmlCacheEpoch,
  getCachedHtml,
  setCachedHtml,
  getSafeExecutionCtx,
} from "../helpers";

const searchRouter = new Hono<{ Bindings: Bindings }>();

// L1 RAM Cache untuk pencarian berbatas (cegah bot query acak membakar kuota tulis KV)
const SEARCH_RAM_MAX = 150;
const SEARCH_RAM_TTL_MS = 5 * 60 * 1000;
const searchRamCache = new Map<string, { html: string; expiresAt: number }>();

export function clearSearchRamCache(): void {
  searchRamCache.clear();
}

function getSearchRam(key: string): string | null {
  const entry = searchRamCache.get(key);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    searchRamCache.delete(key);
    return null;
  }
  return entry.html;
}

function setSearchRam(key: string, html: string): void {
  if (!searchRamCache.has(key) && searchRamCache.size >= SEARCH_RAM_MAX) {
    const oldest = searchRamCache.keys().next().value;
    if (oldest !== undefined) searchRamCache.delete(oldest);
  }
  searchRamCache.set(key, { html, expiresAt: Date.now() + SEARCH_RAM_TTL_MS });
}

// ============================================================
// ROUTE PENCARIAN DENGAN PAGINATION (Anti-Full-Scan & Anti-KV-Burn)
// ============================================================
searchRouter.get("/search", async c => {
  const query = (c.req.query("q") || "").slice(0, 64);
  const page = Math.min(10, Math.max(1, parseInt(c.req.query("page") || "1", 10) || 1));
  const limit = 10;
  const offset = (page - 1) * limit;
  const cleanQuery = query.toLowerCase().trim();
  const kv = getPublicKv(c.env);
  const epoch = await getHtmlCacheEpoch(kv);
  const cacheKey = `cmsmu:html:e${epoch}:search:q${encodeURIComponent(cleanQuery)}:p${page}`;

  // 1A. FAST PATH L1 RAM (< 0.1ms, 0 D1 reads, 0 KV reads)
  const ramHtml = getSearchRam(cacheKey);
  if (ramHtml) {
    c.header("Cache-Control", "public, max-age=60, s-maxage=300, stale-while-revalidate=600");
    c.header("X-Cmsmu-Cache", "HIT-RAM");
    return c.html(ramHtml);
  }

  // 1B. FAST PATH L2 Cloudflare KV Cache (0 D1 Rows Read on Hit)
  const cachedHtml = await getCachedHtml(kv, cacheKey);
  if (cachedHtml) {
    setSearchRam(cacheKey, cachedHtml);
    c.header("Cache-Control", "public, max-age=60, s-maxage=300, stale-while-revalidate=600");
    c.header("X-Cmsmu-Cache", "HIT-KV");
    return c.html(cachedHtml);
  }

  try {
    const db = c.env.DB;
    const { settings, menus } = await getGlobalData(c.env);
    const { Renderer } = await getRenderer(db);

    if (!cleanQuery || cleanQuery.length < 2) {
      const context: any = {
        site: settings,
        menus: menus,
        data: [],
        query: query,
        pagination: {
          currentPage: 1,
          totalPages: 0,
          totalItems: 0,
          hasNext: false,
          hasPrev: false,
          baseUrl: "/search",
        },
      };
      const html = Renderer && typeof Renderer.renderSearch === "function"
        ? Renderer.renderSearch(context)
        : Renderer && typeof Renderer.renderCategory === "function"
        ? Renderer.renderCategory({ ...context, categoryName: "Pencarian Artikel" })
        : Renderer.renderHome(context);

      setSearchRam(cacheKey, html);
      setCachedHtml(getSafeExecutionCtx(c), kv, cacheKey, html, 600);
      c.header("Cache-Control", "public, max-age=60, s-maxage=300, stale-while-revalidate=600");
      c.header("X-Cmsmu-Cache", "MISS");
      return c.html(html);
    }

    // 🛡️ Zero-Full-Table-Scan (ERR-001):
    // 1. Coba FTS5 (posts_fts) bila tersedia.
    // 2. Fallback ketat: ambil maksimal 60 artikel terbaru via composite index idx_posts_status_date,
    //    lalu saring di RAM (< 0.5ms). Dijamin <= 60 D1 rows read tanpa LIKE '%...%' scan!
    let matchedPosts: any[] = [];
    let hasNext = false;
    let usedFts = false;

    try {
      const ftsQuery = cleanQuery.replace(/["'*()[\]{}^~:\\]/g, " ").trim();
      if (ftsQuery) {
        const ftsRes = await db
          .prepare(
            `SELECT p.id, p.title, p.slug, p.excerpt, p.featured_image, p.category, p.tags, p.author_id, p.created_at, p.views
             FROM posts_fts f
             INNER JOIN posts p ON p.id = f.rowid
             WHERE posts_fts MATCH ? AND p.status = 'publish'
             ORDER BY p.created_at DESC
             LIMIT ? OFFSET ?`
          )
          .bind(ftsQuery, limit + 1, offset)
          .all();
        const rawFts = (ftsRes?.results || []) as any[];
        hasNext = rawFts.length > limit;
        matchedPosts = hasNext ? rawFts.slice(0, limit) : rawFts;
        usedFts = true;
      }
    } catch {
      usedFts = false;
    }

    if (!usedFts) {
      const { results: recentRows } = await db
        .prepare(
          `SELECT id, title, slug, excerpt, featured_image, category, tags, author_id, created_at, views
           FROM posts
           WHERE status = 'publish'
           ORDER BY created_at DESC
           LIMIT 60`
        )
        .all();

      const filteredAll = ((recentRows || []) as any[]).filter(row => {
        const t = String(row.title || "").toLowerCase();
        const tg = String(row.tags || "").toLowerCase();
        const cat = String(row.category || "").toLowerCase();
        return t.includes(cleanQuery) || tg.includes(cleanQuery) || cat.includes(cleanQuery);
      });

      const sliced = filteredAll.slice(offset, offset + limit + 1);
      hasNext = sliced.length > limit;
      matchedPosts = hasNext ? sliced.slice(0, limit) : sliced;
    }

    const totalItems = hasNext ? page * limit + 1 : (page - 1) * limit + matchedPosts.length;
    const totalPages = hasNext ? page + 1 : page;

    const context: any = {
      site: settings,
      menus: menus,
      data: (matchedPosts || []).map(formatPostForFrontend),
      query: query,
      pagination: {
        currentPage: page,
        totalPages,
        totalItems,
        hasNext,
        hasPrev: page > 1,
        baseUrl: `/search?q=${encodeURIComponent(query)}`,
      },
    };

    let html: string;
    if (Renderer && typeof Renderer.renderSearch === "function") {
      html = Renderer.renderSearch(context);
    } else if (Renderer && typeof Renderer.renderCategory === "function") {
      context.categoryName = `Pencarian: "${query}"`;
      html = Renderer.renderCategory(context);
    } else {
      html = Renderer.renderHome(context);
    }

    setSearchRam(cacheKey, html);
    // Hanya tulis ke KV apabila query valid <= 32 char (cegah bot spamming 1000+ random query membakar KV writes)
    if (cleanQuery.length <= 32) {
      setCachedHtml(getSafeExecutionCtx(c), kv, cacheKey, html, 600);
    }
    c.header("Cache-Control", "public, max-age=60, s-maxage=300, stale-while-revalidate=600");
    c.header("X-Cmsmu-Cache", "MISS");
    return c.html(html);
  } catch (e: any) {
    return c.text("Search Error: " + e.message, 500);
  }
});

export default searchRouter;

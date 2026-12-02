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

const taxonomyRouter = new Hono<{ Bindings: Bindings }>();

// L1 RAM Cache berbatas untuk rute /tag/:slug (cegah bot probing tag kosong membakar KV writes maupun D1 reads)
const TAG_RAM_MAX = 150;
const TAG_RAM_TTL_MS = 5 * 60 * 1000;
const tagRamCache = new Map<string, { html: string; expiresAt: number }>();
const postTagsBackfilledDbs = new WeakSet<object>();

export function clearTagRamCache(): void {
  tagRamCache.clear();
}

export function normalizePublicTagSlug(raw: string): string {
  return String(raw || "")
    .toLowerCase()
    .trim()
    .replace(/^#/, "")
    .replace(/[^a-z0-9\s-]/g, "")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 64);
}

export function postMatchesTagSlug(rawTags: unknown, targetSlug: string): boolean {
  const normTarget = normalizePublicTagSlug(targetSlug);
  if (!normTarget || !rawTags) return false;
  const parts = String(rawTags).split(",");
  for (let i = 0; i < parts.length; i++) {
    if (normalizePublicTagSlug(parts[i]) === normTarget) {
      return true;
    }
  }
  return false;
}

/**
 * Self-healing backfill 1x per DB instance agar situs yang migrasi #009-nya belum jalan
 * atau artikel lamanya dibuat sebelum tabel `post_tags` ada tetap terindeks penuh (Zero Full-Table-Scan).
 */
export async function ensurePostTagsBackfilled(db: any): Promise<void> {
  if (!db || typeof db !== "object" || typeof db.prepare !== "function") return;
  if (postTagsBackfilledDbs.has(db)) return;
  postTagsBackfilledDbs.add(db);

  try {
    await db
      .prepare(
        `CREATE TABLE IF NOT EXISTS post_tags (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          post_id INTEGER NOT NULL,
          tag_slug TEXT NOT NULL,
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        );`
      )
      .run();
    await db
      .prepare("CREATE INDEX IF NOT EXISTS idx_post_tags_slug_date ON post_tags(tag_slug, created_at);")
      .run()
      .catch(() => {});
    await db
      .prepare("CREATE INDEX IF NOT EXISTS idx_post_tags_post_id ON post_tags(post_id);")
      .run()
      .catch(() => {});

    const { results } = await db
      .prepare(
        `SELECT p.id, p.tags, p.created_at
         FROM posts p
         WHERE p.tags IS NOT NULL AND TRIM(p.tags) != ''
           AND NOT EXISTS (SELECT 1 FROM post_tags pt WHERE pt.post_id = p.id)
         ORDER BY p.created_at DESC
         LIMIT 200`
      )
      .all();
    if (!results || results.length === 0) return;
    const stmts: any[] = [];
    for (const row of (results || []) as any[]) {
      const postId = Number(row.id);
      if (!postId) continue;
      const createdAt = row.created_at || new Date().toISOString();
      const slugs = Array.from(
        new Set(
          String(row.tags || "")
            .split(",")
            .map(normalizePublicTagSlug)
            .filter(Boolean)
        )
      ).slice(0, 20);
      for (const tagSlug of slugs) {
        stmts.push(
          db
            .prepare("INSERT INTO post_tags (post_id, tag_slug, created_at) VALUES (?, ?, ?)")
            .bind(postId, tagSlug, createdAt)
        );
      }
    }
    if (stmts.length > 0) {
      if (typeof db.batch === "function") {
        for (let i = 0; i < stmts.length; i += 50) {
          await db.batch(stmts.slice(i, i + 50));
        }
      } else {
        for (const s of stmts) {
          await s.run();
        }
      }
    }
  } catch {
    // Non-fatal pada DB minimal/read-only (fallback berbatas akan menangani)
  }
}

function getTagRam(key: string): string | null {
  const entry = tagRamCache.get(key);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    tagRamCache.delete(key);
    return null;
  }
  return entry.html;
}

function setTagRam(key: string, html: string): void {
  if (!tagRamCache.has(key) && tagRamCache.size >= TAG_RAM_MAX) {
    const oldest = tagRamCache.keys().next().value;
    if (oldest !== undefined) tagRamCache.delete(oldest);
  }
  tagRamCache.set(key, { html, expiresAt: Date.now() + TAG_RAM_TTL_MS });
}

// ============================================================
// ROUTE TAGAR DENGAN PAGINATION (/tag/:slug) (Lookahead + L1 RAM + KV Cache)
// ============================================================
taxonomyRouter.get("/tag/:slug", async c => {
  const rawSlug = c.req.param("slug") || "";
  let decodedSlug = "";
  try {
    decodedSlug = decodeURIComponent(rawSlug);
  } catch {
    return c.text("Bad Request: Malformed URI", 400);
  }
  const cleanSlug = decodedSlug
    .toLowerCase()
    .trim()
    .replace(/^#/, "")
    .slice(0, 80);
  const page = Math.min(20, Math.max(1, parseInt(c.req.query("page") || "1", 10) || 1));
  const limit = 10;
  const offset = (page - 1) * limit;

  if (!cleanSlug) return c.redirect("/");

  const kv = getPublicKv(c.env);
  const epoch = await getHtmlCacheEpoch(kv);
  const cacheKey = `cmsmu:html:e${epoch}:tag:${cleanSlug}:p${page}`;

  // 1A. FAST PATH L1 RAM (< 0.1ms, 0 D1 reads, 0 KV reads)
  const ramHtml = getTagRam(cacheKey);
  if (ramHtml) {
    c.header("Cache-Control", "public, max-age=60, s-maxage=300, stale-while-revalidate=600");
    c.header("X-Cmsmu-Cache", "HIT-RAM");
    return c.html(ramHtml);
  }

  // 1B. FAST PATH L2 Cloudflare KV Cache (0 D1 Rows Read on Hit)
  const cachedHtml = await getCachedHtml(kv, cacheKey);
  if (cachedHtml) {
    setTagRam(cacheKey, cachedHtml);
    c.header("Cache-Control", "public, max-age=60, s-maxage=300, stale-while-revalidate=600");
    c.header("X-Cmsmu-Cache", "HIT-KV");
    return c.html(cachedHtml);
  }

  try {
    const db = c.env.DB;
    const { settings, menus } = await getGlobalData(c.env);
    const { Renderer } = await getRenderer(db);

    const tagWithSpaces = cleanSlug.replace(/-/g, " ");
    const normSlug = normalizePublicTagSlug(cleanSlug) || cleanSlug;

    // Pastikan tabel post_tags terisi otomatis (self-healing backfill 1x per DB instance)
    await ensurePostTagsBackfilled(db);

    // 🛡️ Zero-Full-Table-Scan (ERR-001): Gunakan relasi terindeks `post_tags` (idx_post_tags_slug_date)
    // DILARANG menggunakan `lower(tags) LIKE '%...%'` pada tabel `posts`
    let postsRaw: any[] = [];
    try {
      const sqlStr = `
        SELECT DISTINCT p.id, p.title, p.slug, p.excerpt, p.featured_image, p.category, p.tags, p.author, p.author_id, p.type, p.video_url, p.views, p.created_at
        FROM post_tags pt
        INNER JOIN posts p ON p.id = pt.post_id
        WHERE pt.tag_slug IN (?, ?, ?) AND p.status = 'publish'
        ORDER BY p.created_at DESC
        LIMIT ? OFFSET ?
      `;
      const { results } = await db
        .prepare(sqlStr)
        .bind(normSlug, cleanSlug, tagWithSpaces, limit + 1, offset)
        .all();
      postsRaw = (results || []) as any[];
    } catch {
      postsRaw = [];
    }

    // Fallback aman berbatas (maks 60 baris terindeks via idx_posts_status_date, 0 LIKE '%...%')
    // untuk lingkungan read-only/minimal di mana post_tags belum bisa di-insert.
    if (postsRaw.length === 0) {
      try {
        const { results: recentRows } = await db
          .prepare(
            `SELECT id, title, slug, excerpt, featured_image, category, tags, author, author_id, type, video_url, views, created_at
             FROM posts
             WHERE status = 'publish'
             ORDER BY created_at DESC
             LIMIT 60`
          )
          .all();
        const matched = ((recentRows || []) as any[]).filter(row =>
          postMatchesTagSlug(row.tags, normSlug)
        );
        postsRaw = matched.slice(offset, offset + limit + 1);
      } catch {
        postsRaw = [];
      }
    }

    const hasNext = (postsRaw || []).length > limit;
    const posts = hasNext ? (postsRaw || []).slice(0, limit) : (postsRaw || []);
    const totalPages = hasNext ? page + 1 : page;
    const totalItems = hasNext ? page * limit + 1 : (page - 1) * limit + posts.length;
    const displayTagName = tagWithSpaces.replace(/\b\w/g, (l: string) =>
      l.toUpperCase()
    );

    const context: any = {
      site: settings,
      menus: menus,
      data: (posts || []).map(formatPostForFrontend),
      tag: displayTagName,
      slug: cleanSlug,
      categoryName: `Tagar #${displayTagName}`,
      pagination: {
        currentPage: page,
        totalPages,
        totalItems,
        hasNext,
        hasPrev: page > 1,
        baseUrl: `/tag/${encodeURIComponent(cleanSlug)}`,
      },
    };

    let html: string;
    if (Renderer && typeof Renderer.renderTag === "function") {
      html = Renderer.renderTag(context);
    } else if (Renderer && typeof Renderer.renderCategory === "function") {
      html = Renderer.renderCategory(context);
    } else {
      html = Renderer.renderHome(context);
    }

    // Simpan di L1 RAM agar crawl berulang 0 D1 reads; hanya tulis ke KV bila tag memiliki konten aktual
    setTagRam(cacheKey, html);
    if (posts.length > 0) {
      setCachedHtml(getSafeExecutionCtx(c), kv, cacheKey, html, 1800);
      c.header("Cache-Control", "public, max-age=60, s-maxage=300, stale-while-revalidate=600");
      c.header("X-Cmsmu-Cache", "MISS");
    } else {
      c.header("Cache-Control", "public, max-age=60");
      c.header("X-Cmsmu-Cache", "BYPASS-EMPTY");
    }
    return c.html(html);
  } catch (e: any) {
    return c.text("Tag Error: " + e.message, 500);
  }
});

export default taxonomyRouter;

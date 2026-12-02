import { Hono } from "hono";
import {
  createCachedQuery,
  getDb,
  posts,
  pages,
  comments,
  users,
  menus,
  settings,
  locales,
} from "@cmsmu/db";
import { eq, and, desc, asc } from "drizzle-orm";
import type { Bindings } from "../../types";
import {
  ensurePostTagsBackfilled,
  normalizePublicTagSlug,
  postMatchesTagSlug,
} from "./routes/taxonomy.router";

export const publicApiRouter = new Hono<{ Bindings: Bindings }>();

// 🛡️ Multi-Tier L1 RAM + L2 Cloudflare KV Cache untuk seluruh Headless Public API (/api/public/*)
const defaultPublicApiCache = createCachedQuery({
  namespace: "pub_api",
  ttlSeconds: 300,
  ramTtlSeconds: 60,
  ramMaxEntries: 200,
});

const kvPublicApiCaches = new WeakMap<
  object,
  ReturnType<typeof createCachedQuery>
>();

function resolvePublicApiCache(env?: Partial<Bindings>) {
  const kv =
    (env as any)?.CACHE ||
    (env as any)?.cmsmu_cache ||
    (env as any)?.sa_cache ||
    (env as any)?.WIKIMU_CACHE ||
    null;
  if (!kv || typeof kv !== "object") return defaultPublicApiCache;
  let cached = kvPublicApiCaches.get(kv);
  if (!cached) {
    cached = createCachedQuery({
      namespace: "pub_api",
      kv: kv as any,
      ttlSeconds: 300,
      ramTtlSeconds: 60,
      ramMaxEntries: 200,
    });
    kvPublicApiCaches.set(kv, cached);
  }
  return cached;
}

/**
 * Bersihkan cache L1 RAM & L2 KV milik `/api/public/*` saat ada mutasi konten/menu/settings.
 */
export async function invalidatePublicApiCache(
  env?: Partial<Bindings>,
  prefix: string = ""
): Promise<void> {
  defaultPublicApiCache.clearRam();
  const cache = resolvePublicApiCache(env);
  cache.clearRam();
  try {
    if (prefix) {
      await cache.invalidate(prefix, { prefix: true });
    } else {
      await cache.invalidate("posts:", { prefix: true });
      await cache.invalidate("pages:", { prefix: true });
      await cache.invalidate("meta:", { prefix: true });
    }
  } catch {
    // Non-blocking fail-safe
  }
}

// ---------------------------------------------------------------------
// 1. GET /api/public/posts - Feed Post Publik (Lookahead + L1/L2 Cache + Tag/Search)
// ---------------------------------------------------------------------
publicApiRouter.get("/posts", async c => {
  try {
    const limit = Math.min(50, Math.max(1, parseInt(c.req.query("limit") || "20", 10) || 20));
    const page = Math.min(50, Math.max(1, parseInt(c.req.query("page") || "1", 10) || 1));
    const offset = (page - 1) * limit;
    const category = (c.req.query("category") || "").trim().slice(0, 80);
    const tag = (c.req.query("tag") || "").trim().toLowerCase().replace(/^#/, "").slice(0, 80);
    const search = (c.req.query("search") || "").trim().toLowerCase().slice(0, 64);

    const cache = resolvePublicApiCache(c.env);
    const cacheKey = `posts:list:p${page}:l${limit}:c${encodeURIComponent(category)}:t${encodeURIComponent(tag)}:s${encodeURIComponent(search)}`;

    const payload = await cache.get(cacheKey, async () => {
      // Jalur A: Filter Tag berbasis relasi terindeks `post_tags` (ZERO LIKE '%...%' Full Scan)
      if (tag) {
        const tagWithSpaces = tag.replace(/-/g, " ");
        const normTag = normalizePublicTagSlug(tag) || tag;
        await ensurePostTagsBackfilled(c.env.DB);
        let rawRows: any[] = [];
        try {
          const { results } = await c.env.DB.prepare(
            `SELECT DISTINCT p.id, p.title, p.slug, p.excerpt, p.meta_title, p.meta_description, p.category, p.tags, p.featured_image, p.author, p.allow_comments, p.views, p.type, p.video_url, p.created_at
             FROM post_tags pt
             INNER JOIN posts p ON p.id = pt.post_id
             WHERE pt.tag_slug IN (?, ?, ?) AND p.status = 'publish'
             ${category ? "AND p.category = ?" : ""}
             ORDER BY p.created_at DESC
             LIMIT ? OFFSET ?`
          )
            .bind(
              ...(category
                ? [normTag, tag, tagWithSpaces, category, limit + 1, offset]
                : [normTag, tag, tagWithSpaces, limit + 1, offset])
            )
            .all();
          rawRows = (results || []) as any[];
        } catch {
          rawRows = [];
        }

        // Fallback berbatas aman (maks 60 artikel publish terbaru via idx_posts_status_date, 0 LIKE '%...%')
        if (rawRows.length === 0) {
          try {
            const { results: recentRows } = await c.env.DB.prepare(
              `SELECT id, title, slug, excerpt, meta_title, meta_description, category, tags, featured_image, author, allow_comments, views, type, video_url, created_at
               FROM posts
               WHERE status = 'publish' ${category ? "AND category = ?" : ""}
               ORDER BY created_at DESC
               LIMIT 60`
            )
              .bind(...(category ? [category] : []))
              .all();
            const matched = ((recentRows || []) as any[]).filter(row =>
              postMatchesTagSlug(row.tags, normTag)
            );
            rawRows = matched.slice(offset, offset + limit + 1);
          } catch {
            rawRows = [];
          }
        }

        if (search && search.length >= 2) {
          rawRows = rawRows.filter(
            r =>
              String(r.title || "").toLowerCase().includes(search) ||
              String(r.excerpt || "").toLowerCase().includes(search)
          );
        }
        const hasNextPage = rawRows.length > limit;
        return {
          items: rawRows.slice(0, limit),
          hasNextPage,
        };
      }

      const db = getDb(c.env.DB);
      const conditions: any[] = [eq(posts.status, "publish")];
      if (category) {
        conditions.push(eq(posts.category, category));
      }

      // Jalur B: Pencarian ringan berbatas (maks 60 baris terindeks via idx_posts_status_date)
      if (search && search.length >= 2) {
        const recentRows = await db
          .select({
            id: posts.id,
            title: posts.title,
            slug: posts.slug,
            excerpt: posts.excerpt,
            meta_title: posts.metaTitle,
            meta_description: posts.metaDescription,
            category: posts.category,
            tags: posts.tags,
            featured_image: posts.featuredImage,
            author: posts.author,
            allow_comments: posts.allowComments,
            views: posts.views,
            type: posts.type,
            video_url: posts.videoUrl,
            created_at: posts.createdAt,
          })
          .from(posts)
          .where(and(...conditions))
          .orderBy(desc(posts.createdAt))
          .limit(60);

        const matched = recentRows.filter(
          r =>
            String(r.title || "").toLowerCase().includes(search) ||
            String(r.tags || "").toLowerCase().includes(search) ||
            String(r.category || "").toLowerCase().includes(search)
        );
        const sliced = matched.slice(offset, offset + limit + 1);
        return {
          items: sliced.slice(0, limit),
          hasNextPage: sliced.length > limit,
        };
      }

      // Jalur C: Standard Lookahead Pagination (LIMIT N+1)
      const rows = await db
        .select({
          id: posts.id,
          title: posts.title,
          slug: posts.slug,
          excerpt: posts.excerpt,
          meta_title: posts.metaTitle,
          meta_description: posts.metaDescription,
          category: posts.category,
          tags: posts.tags,
          featured_image: posts.featuredImage,
          author: posts.author,
          allow_comments: posts.allowComments,
          views: posts.views,
          type: posts.type,
          video_url: posts.videoUrl,
          created_at: posts.createdAt,
        })
        .from(posts)
        .where(and(...conditions))
        .orderBy(desc(posts.createdAt))
        .limit(limit + 1)
        .offset(offset);

      return {
        items: rows.slice(0, limit),
        hasNextPage: rows.length > limit,
      };
    }, { skipKv: Boolean(search) });

    c.header(
      "Cache-Control",
      "public, max-age=120, s-maxage=300, stale-while-revalidate=600"
    );

    return c.json({
      success: true,
      items: payload.items,
      page,
      limit,
      hasNextPage: payload.hasNextPage,
    });
  } catch (e: any) {
    return c.json({ success: false, error: e.message }, 500);
  }
});

// ---------------------------------------------------------------------
// 2. GET /api/public/posts/:slugOrId - Detail Post Publik (Cached L1/L2)
// ---------------------------------------------------------------------
publicApiRouter.get("/posts/:slugOrId", async c => {
  const param = c.req.param("slugOrId");
  if (!param) return c.json({ success: false, error: "Parameter required" }, 400);

  try {
    const cache = resolvePublicApiCache(c.env);
    const post = await cache.get(`posts:detail:${encodeURIComponent(param)}`, async () => {
      const db = getDb(c.env.DB);
      const isNumeric = /^\d+$/.test(param);

      const condition = isNumeric
        ? and(eq(posts.id, parseInt(param, 10)), eq(posts.status, "publish"))
        : and(eq(posts.slug, param), eq(posts.status, "publish"));

      return (
        (await db
          .select({
            id: posts.id,
            title: posts.title,
            slug: posts.slug,
            body: posts.body,
            excerpt: posts.excerpt,
            meta_title: posts.metaTitle,
            meta_description: posts.metaDescription,
            category: posts.category,
            tags: posts.tags,
            featured_image: posts.featuredImage,
            author: posts.author,
            allow_comments: posts.allowComments,
            views: posts.views,
            type: posts.type,
            video_url: posts.videoUrl,
            created_at: posts.createdAt,
            updated_at: posts.updatedAt,
          })
          .from(posts)
          .where(condition)
          .get()) || null
      );
    }, { skipKvOnNull: true });

    if (!post) {
      return c.json(
        { success: false, error: "Artikel tidak ditemukan atau belum dipublikasikan" },
        404
      );
    }

    c.header(
      "Cache-Control",
      "public, max-age=180, s-maxage=600, stale-while-revalidate=1200"
    );

    return c.json({ success: true, data: post });
  } catch (e: any) {
    return c.json({ success: false, error: e.message }, 500);
  }
});

// ---------------------------------------------------------------------
// 3. GET /api/public/pages - Daftar Halaman Publik (Bounded + Cached L1/L2)
// ---------------------------------------------------------------------
publicApiRouter.get("/pages", async c => {
  try {
    const limit = Math.min(100, Math.max(1, parseInt(c.req.query("limit") || "50", 10) || 50));
    const cache = resolvePublicApiCache(c.env);
    const results = await cache.get(`pages:list:l${limit}`, async () => {
      const db = getDb(c.env.DB);
      return await db
        .select({
          id: pages.id,
          title: pages.title,
          slug: pages.slug,
          excerpt: pages.excerpt,
          layout: pages.layout,
          featured_image: pages.featuredImage,
          created_at: pages.createdAt,
          updated_at: pages.updatedAt,
        })
        .from(pages)
        .where(eq(pages.status, "publish"))
        .orderBy(desc(pages.createdAt))
        .limit(limit);
    });

    c.header(
      "Cache-Control",
      "public, max-age=300, s-maxage=600, stale-while-revalidate=1200"
    );

    const list = results || [];
    return c.json({ success: true, items: list, data: list });
  } catch (e: any) {
    return c.json({ success: false, error: e.message }, 500);
  }
});

// ---------------------------------------------------------------------
// 4. GET /api/public/pages/:slugOrId - Detail Halaman Publik (Cached L1/L2)
// ---------------------------------------------------------------------
publicApiRouter.get("/pages/:slugOrId", async c => {
  const param = c.req.param("slugOrId");
  if (!param) return c.json({ success: false, error: "Parameter required" }, 400);

  try {
    const cache = resolvePublicApiCache(c.env);
    const page = await cache.get(`pages:detail:${encodeURIComponent(param)}`, async () => {
      const db = getDb(c.env.DB);
      const isNumeric = /^\d+$/.test(param);

      const condition = isNumeric
        ? and(eq(pages.id, parseInt(param, 10)), eq(pages.status, "publish"))
        : and(eq(pages.slug, param), eq(pages.status, "publish"));

      return (
        (await db
          .select({
            id: pages.id,
            title: pages.title,
            slug: pages.slug,
            body: pages.body,
            excerpt: pages.excerpt,
            meta_title: pages.metaTitle,
            meta_description: pages.metaDescription,
            layout: pages.layout,
            featured_image: pages.featuredImage,
            created_at: pages.createdAt,
            updated_at: pages.updatedAt,
          })
          .from(pages)
          .where(condition)
          .get()) || null
      );
    }, { skipKvOnNull: true });

    if (!page) {
      return c.json(
        { success: false, error: "Halaman tidak ditemukan atau belum dipublikasikan" },
        404
      );
    }

    c.header(
      "Cache-Control",
      "public, max-age=300, s-maxage=600, stale-while-revalidate=1200"
    );

    return c.json({ success: true, data: page });
  } catch (e: any) {
    return c.json({ success: false, error: e.message }, 500);
  }
});

// ---------------------------------------------------------------------
// 5. GET /api/public/sdui/:slug - Server-Driven UI Kanvas Publik (Cached L1/L2)
// ---------------------------------------------------------------------
publicApiRouter.get("/sdui/:slug", async c => {
  const slug = c.req.param("slug");
  const locale = (c.req.query("locale") || "id").toLowerCase();
  const direction = locale === "ar" ? "rtl" : "ltr";
  const availableLocales = ["id", "en", "ar"];

  if (!slug) return c.json({ success: false, error: "Slug required" }, 400);

  try {
    const cache = resolvePublicApiCache(c.env);
    const page = await cache.get(`pages:sdui:${encodeURIComponent(slug)}`, async () => {
      const db = getDb(c.env.DB);
      return (
        (await db
          .select({ title: pages.title, body: pages.body, status: pages.status })
          .from(pages)
          .where(and(eq(pages.slug, slug), eq(pages.status, "publish")))
          .get()) || null
      );
    }, { skipKvOnNull: true });

    let rawBody = page?.body;

    if (!rawBody && slug === "home") {
      const defaultHomePuck = {
        content: [
          { type: "SiteHeader", props: { id: "SiteHeader-1" } },
          { type: "Hero", props: { id: "Hero-1" } },
          { type: "Partners", props: { id: "Partners-1" } },
          { type: "FeatureGrid", props: { id: "FeatureGrid-1" } },
          { type: "Testimonial", props: { id: "Testimonial-1" } },
          { type: "RecentPosts", props: { id: "RecentPosts-1" } },
          { type: "CallToAction", props: { id: "CallToAction-1" } },
          { type: "SiteFooter", props: { id: "SiteFooter-1" } },
        ],
        root: { props: { title: "Beranda Utama" } },
        zones: {},
      };
      rawBody = JSON.stringify(defaultHomePuck);
    }

    if (!rawBody) {
      return c.json(
        { success: false, error: "Halaman kanvas tidak ditemukan atau belum dipublikasikan" },
        404
      );
    }

    let parsed: any;
    try {
      parsed = typeof rawBody === "string" ? JSON.parse(rawBody) : rawBody;
    } catch {
      parsed = { content: [], root: { props: { title: page?.title || slug } }, zones: {} };
    }

    c.header(
      "Cache-Control",
      "public, max-age=300, s-maxage=600, stale-while-revalidate=1200"
    );

    return c.json({
      success: true,
      slug,
      locale,
      direction,
      availableLocales,
      root: parsed.root || { props: { title: page?.title || slug } },
      content: Array.isArray(parsed.content) ? parsed.content : [],
      zones: parsed.zones || {},
    });
  } catch (e: any) {
    return c.json({ success: false, error: e.message }, 500);
  }
});

// ---------------------------------------------------------------------
// 6. GET /api/public/comments/:postId - Komentar Terverifikasi Publik (Bounded + Cached)
// ---------------------------------------------------------------------
publicApiRouter.get("/comments/:postId", async c => {
  const postId = Number(c.req.param("postId"));
  if (isNaN(postId)) return c.json({ success: false, error: "Invalid post ID" }, 400);

  try {
    const limit = Math.min(100, Math.max(1, parseInt(c.req.query("limit") || "50", 10) || 50));
    const cache = resolvePublicApiCache(c.env);
    const results = await cache.get(
      `posts:comments:${postId}:l${limit}`,
      async () => {
        const db = getDb(c.env.DB);
        const targetPost = await db
          .select({ id: posts.id, status: posts.status, allowComments: posts.allowComments })
          .from(posts)
          .where(and(eq(posts.id, postId), eq(posts.status, "publish")))
          .get();

        if (!targetPost || targetPost.allowComments !== 1) {
          return [];
        }

        return await db
          .select({
            id: comments.id,
            content: comments.content,
            created_at: comments.createdAt,
            user_name: users.name,
            user_avatar: users.avatar,
            author_name: users.name,
            author_avatar: users.avatar,
          })
          .from(comments)
          .innerJoin(users, eq(comments.userId, users.id))
          .where(and(eq(comments.postId, postId), eq(comments.status, "approved")))
          .orderBy(desc(comments.createdAt))
          .limit(limit)
          .all();
      },
      { ttlSeconds: 120 }
    );

    c.header(
      "Cache-Control",
      "public, max-age=60, s-maxage=120, stale-while-revalidate=300"
    );

    const list = results || [];
    return c.json({ success: true, items: list, data: list });
  } catch (e: any) {
    return c.json({ success: false, error: e.message }, 500);
  }
});

// ---------------------------------------------------------------------
// 7. GET /api/public/categories - Kategori Artikel Publik (Cached L1/L2)
// ---------------------------------------------------------------------
publicApiRouter.get("/categories", async c => {
  try {
    const cache = resolvePublicApiCache(c.env);
    const cats = await cache.get("meta:categories", async () => {
      const rows = await c.env.DB.prepare(
        "SELECT DISTINCT category FROM posts WHERE status = 'publish' AND category IS NOT NULL AND TRIM(category) != '' ORDER BY category ASC LIMIT 50"
      ).all();

      return (rows.results || [])
        .map((r: any) => String(r.category || "").trim())
        .filter(Boolean);
    });

    c.header(
      "Cache-Control",
      "public, max-age=300, s-maxage=600, stale-while-revalidate=1200"
    );

    return c.json({ success: true, data: cats });
  } catch {
    return c.json({ success: false, data: [] });
  }
});

// ---------------------------------------------------------------------
// 8. GET /api/public/settings - Pengaturan Publik Aman (Teredaksi + Bounded + Cached)
// ---------------------------------------------------------------------
publicApiRouter.get("/settings", async c => {
  try {
    const cache = resolvePublicApiCache(c.env);
    const data = await cache.get("meta:settings", async () => {
      const db = getDb(c.env.DB);
      const results = await db.select().from(settings).limit(200);

      const sensitiveRegex =
        /(secret|token|password|private_key|api_key|webhook|cf_api|sso_client|deploy_hook|access_key|admin_email|ga_client|ga_private|ga4_|extensions_registry)/i;
      const out: Record<string, string> = {};

      for (const row of results || []) {
        if (row.key && !sensitiveRegex.test(row.key)) {
          out[row.key] = row.value ?? "";
        }
      }
      return out;
    });

    c.header(
      "Cache-Control",
      "public, max-age=120, s-maxage=300, stale-while-revalidate=600"
    );

    return c.json({ success: true, data });
  } catch (e: any) {
    return c.json({ success: false, error: e.message }, 500);
  }
});

// ---------------------------------------------------------------------
// 9. GET /api/public/menus - Navigasi Menu Publik (Bounded + Cached)
// ---------------------------------------------------------------------
publicApiRouter.get("/menus", async c => {
  try {
    const cache = resolvePublicApiCache(c.env);
    const mapped = await cache.get("meta:menus", async () => {
      const db = getDb(c.env.DB);
      const results = await db
        .select()
        .from(menus)
        .orderBy(asc(menus.orderNum))
        .limit(100);

      return (results || []).map((m: any) => ({
        id: m.id,
        label: m.label,
        url: m.url,
        order_num: m.orderNum,
        parent_id: m.parentId,
      }));
    });

    c.header(
      "Cache-Control",
      "public, max-age=300, s-maxage=600, stale-while-revalidate=1200"
    );

    return c.json({ success: true, data: mapped });
  } catch {
    return c.json({ success: false, data: [] });
  }
});

// ---------------------------------------------------------------------
// 10. GET /api/public/locales - Multi-bahasa Publik (Bounded + Cached)
// ---------------------------------------------------------------------
publicApiRouter.get("/locales", async c => {
  try {
    const cache = resolvePublicApiCache(c.env);
    const items = await cache.get("meta:locales", async () => {
      const db = getDb(c.env.DB);
      let rows: any[] = [];
      try {
        rows = await db
          .select({
            code: locales.code,
            name: locales.name,
            direction: locales.direction,
            isDefault: locales.isDefault,
            isActive: locales.isActive,
          })
          .from(locales)
          .where(eq(locales.isActive, 1))
          .limit(50)
          .all();
      } catch {
        rows = [];
      }

      if (!rows || rows.length === 0) {
        return [
          { code: "id", name: "Bahasa Indonesia", direction: "ltr", isDefault: 1, isActive: 1 },
          { code: "en", name: "English", direction: "ltr", isDefault: 0, isActive: 1 },
          { code: "ar", name: "العربية", direction: "rtl", isDefault: 0, isActive: 1 },
        ];
      }
      return rows;
    });

    c.header(
      "Cache-Control",
      "public, max-age=600, s-maxage=1800, stale-while-revalidate=3600"
    );

    return c.json({ success: true, data: items });
  } catch (e: any) {
    return c.json({ success: false, error: e.message }, 500);
  }
});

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
} from "../helpers";

const taxonomyRouter = new Hono<{ Bindings: Bindings }>();

// ============================================================
// ROUTE TAGAR DENGAN PAGINATION (/tag/:slug) (Lookahead + KV Cache)
// ============================================================
taxonomyRouter.get("/tag/:slug", async c => {
  const rawSlug = c.req.param("slug") || "";
  const cleanSlug = decodeURIComponent(rawSlug)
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

  // 1. FAST PATH: Check Cloudflare KV Cache (0 D1 Rows Read on Hit)
  const cachedHtml = await getCachedHtml(kv, cacheKey);
  if (cachedHtml) {
    c.header("Cache-Control", "public, max-age=60, s-maxage=300, stale-while-revalidate=600");
    c.header("X-Cmsmu-Cache", "HIT-KV");
    return c.html(cachedHtml);
  }

  try {
    const db = c.env.DB;
    const { settings, menus } = await getGlobalData(c.env);
    const { Renderer } = await getRenderer(db);

    const tagWithSpaces = cleanSlug.replace(/-/g, " ");

    // 🛡️ Zero-Full-Table-Scan (ERR-001): Gunakan relasi terindeks `post_tags` (idx_post_tags_slug_date)
    // DILARANG menggunakan `lower(tags) LIKE '%...%'` pada tabel `posts`
    let postsRaw: any[] = [];
    try {
      const sqlStr = `
        SELECT DISTINCT p.id, p.title, p.slug, p.excerpt, p.featured_image, p.category, p.tags, p.author, p.author_id, p.type, p.video_url, p.views, p.created_at
        FROM post_tags pt
        INNER JOIN posts p ON p.id = pt.post_id
        WHERE pt.tag_slug IN (?, ?) AND p.status = 'publish'
        ORDER BY p.created_at DESC
        LIMIT ? OFFSET ?
      `;
      const { results } = await db
        .prepare(sqlStr)
        .bind(cleanSlug, tagWithSpaces, limit + 1, offset)
        .all();
      postsRaw = (results || []) as any[];
    } catch {
      postsRaw = [];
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

    setCachedHtml(c.executionCtx, kv, cacheKey, html, 1800);
    c.header("Cache-Control", "public, max-age=60, s-maxage=300, stale-while-revalidate=600");
    c.header("X-Cmsmu-Cache", "MISS");
    return c.html(html);
  } catch (e: any) {
    return c.text("Tag Error: " + e.message, 500);
  }
});

export default taxonomyRouter;

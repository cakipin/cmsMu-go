import { Hono } from "hono";
import type { Bindings } from "../../../types";
import { getDb } from "@cmsmu/db";
import { posts as postsTable, pages as pagesTable } from "@cmsmu/db";
import { eq, desc, and, or } from "drizzle-orm";
import { translateTextWithAI } from "../../../services/ai-translate";
import {
  getGlobalData,
  getRenderer,
  formatPostForFrontend,
  getCachedPublishedPostCount,
  getPublicKv,
  getHtmlCacheEpoch,
  getCachedHtml,
  setCachedHtml,
  getSafeExecutionCtx,
} from "../helpers";
import { isPuckJson, renderPuckHtml } from "../../theme-builder/render";
import { recordBufferedView } from "../../stats/view-buffer";

const homeRouter = new Hono<{ Bindings: Bindings }>();

// Lightweight column projection (cegah over-fetch kolom body HTML besar untuk daftar artikel)
const HOME_POST_COLUMNS = {
  id: postsTable.id,
  title: postsTable.title,
  slug: postsTable.slug,
  excerpt: postsTable.excerpt,
  category: postsTable.category,
  tags: postsTable.tags,
  featuredImage: postsTable.featuredImage,
  author: postsTable.author,
  authorId: postsTable.authorId,
  type: postsTable.type,
  videoUrl: postsTable.videoUrl,
  views: postsTable.views,
  createdAt: postsTable.createdAt,
};

// ============================================================
// 1. ROUTE HOMEPAGE (Multi-Language & Pagination)
// ============================================================
export async function renderHomePage(c: any, lang?: "en" | "ar") {
  const page = Math.min(50, Math.max(1, parseInt(c.req.query("page") || "1", 10) || 1));
  const rawRegion = (c.req.query("region") || "all").toLowerCase().trim();
  const regionParam = /^[a-z0-9_-]{1,24}$/.test(rawRegion) ? rawRegion : "all";
  const kv = getPublicKv(c.env);
  const epoch = await getHtmlCacheEpoch(kv);
  const homeCacheKey = `cmsmu:html:e${epoch}:home:${lang || "id"}:p${page}:r${regionParam}`;

  // 1. FAST PATH: Check Cloudflare KV Cache (0 D1 Rows Read on Hit)
  const cachedHtml = await getCachedHtml(kv, homeCacheKey);
  if (cachedHtml) {
    c.header("Cache-Control", "public, max-age=60, s-maxage=300, stale-while-revalidate=600");
    c.header("X-Cmsmu-Cache", "HIT-KV");
    return c.html(cachedHtml);
  }

  try {
    const { settings, menus, categories, topics, sources } =
      await getGlobalData(c.env);
    const { Renderer } = await getRenderer(c.env.DB);

    const db = getDb(c.env.DB);
    const limit = 12; // 12 artikel per halaman reguler

    const mapList = (list: any[]) => (list || []).map(formatPostForFrontend);

    const homePostColumns = HOME_POST_COLUMNS;

    // Cek custom homepage terlebih dahulu (wajib status = 'publish' — Anti-Draft Leakage)
    const homeSlug = settings.site_homepage_slug || "home";
    const customHome: any =
      homeSlug !== "__default__"
        ? await db
            .select()
            .from(pagesTable)
            .where(and(eq(pagesTable.slug, homeSlug), eq(pagesTable.status, "publish")))
            .get()
        : null;

    if (customHome && customHome.body) {
      const execCtx = getSafeExecutionCtx(c);
      const isAnalyticsOn =
        settings?.analytics_enabled !== "0" && settings?.analytics_enabled !== "false";
      if (isAnalyticsOn) {
        if (execCtx && typeof execCtx.waitUntil === "function") {
          execCtx.waitUntil(recordBufferedView(c.env, "page", customHome.id));
        } else {
          recordBufferedView(c.env, "page", customHome.id).catch(() => {});
        }
      }

      if (isPuckJson(customHome.body)) {
        let latestPosts: any[] = [];
        try {
          latestPosts = await db
            .select(homePostColumns)
            .from(postsTable)
            .where(eq(postsTable.status, "publish"))
            .orderBy(desc(postsTable.createdAt))
            .limit(9)
            .all();
        } catch (_) {}

        const rendered = renderPuckHtml({
          site: settings,
          menus,
          page: customHome,
          canonical: new URL(c.req.url).origin + (lang ? `/${lang}` : "/"),
          latestPosts: mapList(latestPosts),
        });
        setCachedHtml(execCtx, kv, homeCacheKey, rendered, 600);
        c.header("Cache-Control", "public, max-age=60, s-maxage=300, stale-while-revalidate=600");
        c.header("X-Cmsmu-Cache", "MISS");
        return c.html(rendered);
      }

      const pageContext = {
        site: settings,
        menus: menus,
        categories: categories,
        topics: topics,
        sources: sources,
        data: formatPostForFrontend(customHome),
        canonical: new URL(c.req.url).origin + (lang ? `/${lang}` : "/"),
        ogImage:
          customHome.featured_image ||
          customHome.featuredImage ||
          new URL(c.req.url).origin + "/default-og.jpg",
      };
      if (Renderer && typeof Renderer.renderPage === "function") {
        const rendered = Renderer.renderPage(pageContext);
        setCachedHtml(execCtx, kv, homeCacheKey, rendered, 600);
        c.header("Cache-Control", "public, max-age=60, s-maxage=300, stale-while-revalidate=600");
        c.header("X-Cmsmu-Cache", "MISS");
        return c.html(rendered);
      }
    }

    // Gunakan counter cache bertingkat (Memory + KV) anti-full-table scan
    const totalItems = await getCachedPublishedPostCount(c.env);

    // Fix Paginasi: page=1 -> offset 9 (item 10..21), page=2 -> offset 21 (item 22..33)
    const gridOffset = 9 + (page - 1) * limit;

    const [heroPosts, regularPostsRaw, popularPostsRaw] = await Promise.all([
      db
        .select(homePostColumns)
        .from(postsTable)
        .where(eq(postsTable.status, "publish"))
        .orderBy(desc(postsTable.createdAt))
        .limit(9),
      db
        .select(homePostColumns)
        .from(postsTable)
        .where(eq(postsTable.status, "publish"))
        .orderBy(desc(postsTable.createdAt))
        .limit(limit)
        .offset(gridOffset),
      db
        .select(homePostColumns)
        .from(postsTable)
        .where(eq(postsTable.status, "publish"))
        .orderBy(desc(postsTable.views), desc(postsTable.createdAt))
        .limit(5),
    ]);

    const remainingAfterHero = Math.max(0, totalItems - 9);
    const totalPages = Math.max(1, Math.ceil(remainingAfterHero / limit));

    let structuredData: Record<string, any> = {
      heroPosts: mapList(heroPosts),
      regularPosts: mapList(regularPostsRaw),
      popularPosts: mapList(popularPostsRaw),
      latest: mapList([...heroPosts, ...regularPostsRaw]),
    };

    // ─── THEME DATA HOOK ────────────────────────────────────────────────
    if (Renderer && typeof Renderer.loadHomeData === "function") {
      try {
        const themeData = await Renderer.loadHomeData(
          c.env.DB,
          settings,
          structuredData
        );
        if (themeData && typeof themeData === "object") {
          structuredData = { ...structuredData, ...themeData };
        }
      } catch (hookErr) {
        console.error("[Core] theme.loadHomeData() hook error:", hookErr);
      }
    }

    if (lang === "en" || lang === "ar") {
      if (structuredData.heroPosts && structuredData.heroPosts.length > 0) {
        await Promise.all(
          structuredData.heroPosts.slice(0, 5).map(async (item: any) => {
            if (item && item.title) {
              item.title = await translateTextWithAI(
                item.title,
                lang,
                `trans:${lang}:${item.slug}:title`,
                c.env,
                false
              );
            }
          })
        );
      }
    }

    const pagination = {
      currentPage: page,
      totalPages,
      totalItems,
      hasNext: page < totalPages,
      hasPrev: page > 1,
      baseUrl:
        regionParam !== "all"
          ? `/?region=${encodeURIComponent(regionParam)}`
          : "/",
    };

    const context = {
      site: settings,
      menus: menus,
      categories: categories,
      topics: topics,
      sources: sources,
      data: structuredData,
      pagination: pagination,
      pageData: customHome || null,
      currentRegion: regionParam,
      canonical: new URL(c.req.url).origin + (lang ? `/${lang}` : "/"),
      ogImage: new URL(c.req.url).origin + "/default-og.jpg",
    };
    const rendered = Renderer.renderHome(context);
    setCachedHtml(getSafeExecutionCtx(c), kv, homeCacheKey, rendered, 600);
    c.header("Cache-Control", "public, max-age=60, s-maxage=300, stale-while-revalidate=600");
    c.header("X-Cmsmu-Cache", "MISS");
    return c.html(rendered);
  } catch (e: any) {
    return c.text("Error: " + e.message, 500);
  }
}

homeRouter.get("/", async c => renderHomePage(c));
homeRouter.get("/en", async c => renderHomePage(c, "en"));
homeRouter.get("/ar", async c => renderHomePage(c, "ar"));

// ============================================================
// 2. ROUTE BERITA, KEGIATAN & INFO
// ============================================================
homeRouter.get("/berita", async c => {
  const page = Math.min(50, Math.max(1, parseInt(c.req.query("page") || "1", 10) || 1));
  const limit = 12;
  const offset = (page - 1) * limit;
  const kv = getPublicKv(c.env);
  const epoch = await getHtmlCacheEpoch(kv);
  const cacheKey = `cmsmu:html:e${epoch}:berita:p${page}`;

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
    const totalItems = await getCachedPublishedPostCount(c.env);
    const totalPages = Math.ceil(totalItems / limit);
    const posts = await getDb(db)
      .select(HOME_POST_COLUMNS)
      .from(postsTable)
      .where(eq(postsTable.status, "publish"))
      .orderBy(desc(postsTable.createdAt))
      .limit(limit)
      .offset(offset);
    const context: any = {
      site: settings,
      menus,
      data: (posts || []).map(formatPostForFrontend),
      categoryName: "Berita & Artikel",
      pagination: {
        currentPage: page,
        totalPages,
        totalItems,
        hasNext: page < totalPages,
        hasPrev: page > 1,
        baseUrl: "/berita",
      },
    };
    const html = Renderer?.renderCategory
      ? Renderer.renderCategory(context)
      : Renderer.renderHome(context);

    setCachedHtml(getSafeExecutionCtx(c), kv, cacheKey, html, 600);
    c.header("Cache-Control", "public, max-age=60, s-maxage=300, stale-while-revalidate=600");
    c.header("X-Cmsmu-Cache", "MISS");
    return c.html(html);
  } catch (e: any) {
    return c.text("Berita Error: " + e.message, 500);
  }
});

homeRouter.get("/kegiatan", async c => {
  const page = Math.min(50, Math.max(1, parseInt(c.req.query("page") || "1", 10) || 1));
  const limit = 10;
  const offset = (page - 1) * limit;
  const kv = getPublicKv(c.env);
  const epoch = await getHtmlCacheEpoch(kv);
  const cacheKey = `cmsmu:html:e${epoch}:kegiatan:p${page}`;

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

    const postsRaw = await getDb(db)
      .select(HOME_POST_COLUMNS)
      .from(postsTable)
      .where(
        and(
          eq(postsTable.status, "publish"),
          or(
            eq(postsTable.category, "kegiatan"),
            eq(postsTable.type, "kegiatan")
          )
        )
      )
      .orderBy(desc(postsTable.createdAt))
      .limit(limit + 1)
      .offset(offset);

    const hasNext = postsRaw.length > limit;
    const posts = hasNext ? postsRaw.slice(0, limit) : postsRaw;
    const totalPages = hasNext ? page + 1 : page;
    const totalItems = hasNext ? page * limit + 1 : (page - 1) * limit + posts.length;

    const context: any = {
      site: settings,
      menus,
      data: (posts || []).map(formatPostForFrontend),
      categoryName: "Kegiatan Terdekat",
      pagination: {
        currentPage: page,
        totalPages,
        totalItems,
        hasNext,
        hasPrev: page > 1,
        baseUrl: "/kegiatan",
      },
    };
    const html = Renderer?.renderKegiatan
      ? Renderer.renderKegiatan(context)
      : Renderer?.renderCategory
      ? Renderer.renderCategory(context)
      : Renderer.renderHome(context);

    setCachedHtml(getSafeExecutionCtx(c), kv, cacheKey, html, 600);
    c.header("Cache-Control", "public, max-age=60, s-maxage=300, stale-while-revalidate=600");
    c.header("X-Cmsmu-Cache", "MISS");
    return c.html(html);
  } catch (e: any) {
    return c.text("Kegiatan Error: " + e.message, 500);
  }
});

homeRouter.get("/info", async c => {
  const page = Math.min(50, Math.max(1, parseInt(c.req.query("page") || "1", 10) || 1));
  const limit = 12;
  const offset = (page - 1) * limit;
  const kv = getPublicKv(c.env);
  const epoch = await getHtmlCacheEpoch(kv);
  const cacheKey = `cmsmu:html:e${epoch}:info:p${page}`;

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

    const postsRaw = await getDb(db)
      .select(HOME_POST_COLUMNS)
      .from(postsTable)
      .where(
        and(
          eq(postsTable.status, "publish"),
          or(
            eq(postsTable.category, "info"),
            eq(postsTable.category, "Info"),
            eq(postsTable.category, "informasi"),
            eq(postsTable.category, "Informasi"),
            eq(postsTable.type, "info")
          )
        )
      )
      .orderBy(desc(postsTable.createdAt))
      .limit(limit + 1)
      .offset(offset);

    const hasNext = postsRaw.length > limit;
    const posts = hasNext ? postsRaw.slice(0, limit) : postsRaw;
    const totalPages = hasNext ? page + 1 : page;
    const totalItems = hasNext ? page * limit + 1 : (page - 1) * limit + posts.length;

    const context: any = {
      site: settings,
      menus,
      data: (posts || []).map(formatPostForFrontend),
      categoryName: "Informasi & Artikel",
      pagination: {
        currentPage: page,
        totalPages,
        totalItems,
        hasNext,
        hasPrev: page > 1,
        baseUrl: "/info",
      },
    };

    const html = Renderer && typeof Renderer.renderCategory === "function"
      ? Renderer.renderCategory(context)
      : Renderer.renderHome(context);

    setCachedHtml(getSafeExecutionCtx(c), kv, cacheKey, html, 600);
    c.header("Cache-Control", "public, max-age=60, s-maxage=300, stale-while-revalidate=600");
    c.header("X-Cmsmu-Cache", "MISS");
    return c.html(html);
  } catch (e: any) {
    return c.text("Info Error: " + e.message, 500);
  }
});

export default homeRouter;

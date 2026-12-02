import { Hono } from "hono";
import type { Bindings } from "../../../types";
import { getDb } from "@cmsmu/db";
import { posts as postsTable, pages as pagesTable } from "@cmsmu/db";
import { eq, desc, and, sql } from "drizzle-orm";
import { translateTextWithAI } from "../../../services/ai-translate";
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
import { isPuckJson, renderPuckHtml } from "../../theme-builder/render";
import { handleUserProfile } from "./profile.router";
import { recordBufferedView } from "../../stats/view-buffer";
import { resolveVerifiedUser, ROLE_HIERARCHY } from "../../../middleware/rbac";

const postsRouter = new Hono<{ Bindings: Bindings }>();

export const RESERVED_CORE_SLUGS = new Set([
  "admin",
  "login",
  "api",
  "sys",
  "media",
  "uploads",
  "health",
  "theme-editor",
  "robots.txt",
  "sitemap.xml",
  "rss.xml",
  "favicon.ico",
  "favicon.svg",
]);

// ============================================================
// ROUTE SINGLE (Kategori, Post, Page)
// ============================================================
export async function renderSinglePage(c: any, rawSlug: string, lang?: "en" | "ar") {
  // Tangani profil pengguna (@username atau @email)
  if (rawSlug && rawSlug.startsWith("@")) {
    return handleUserProfile(c, rawSlug);
  }

  const slug = (rawSlug || "").toLowerCase();

  // Tolak hanya ekstensi berkas statis/sensitif, biarkan slug artikel yang mengandung titik (mis. rilis-v0.1.5)
  if (
    slug === "favicon.ico" ||
    /\.(ico|png|jpe?g|webp|gif|avif|svg|css|js|mjs|map|xml|txt|php|env|zip|gz|woff2?|ttf|eot)$/i.test(
      slug
    )
  ) {
    return c.notFound();
  }

  const page = Math.min(50, Math.max(1, parseInt(c.req.query("page") || "1", 10) || 1));
  const previewQuery = String(c.req.query("preview") || "").toLowerCase();
  const isPreviewRequest = previewQuery === "1" || previewQuery === "true";
  const kv = getPublicKv(c.env);
  const epoch = isPreviewRequest ? "preview" : await getHtmlCacheEpoch(kv);
  const singleCacheKey = `cmsmu:html:e${epoch}:single:${slug}:${lang || "id"}:p${page}`;

  // 1. FAST PATH: Check Cloudflare KV Cache (0 D1 Rows Read on Hit — WAJIB bypass saat preview)
  if (!isPreviewRequest) {
    const cachedHtml = await getCachedHtml(kv, singleCacheKey);
    if (cachedHtml) {
      c.header("Cache-Control", "public, max-age=60, s-maxage=300, stale-while-revalidate=600");
      c.header("X-Cmsmu-Cache", "HIT-KV");
      return c.html(cachedHtml);
    }
  }

  try {
    const { settings, menus, categories, topics, sources } =
      await getGlobalData(c.env);
    const { Renderer } = await getRenderer(c.env.DB);
    const db = c.env.DB;
    const orm = getDb(c.env.DB);

    const renderNotFoundNoStore = () => {
      c.header("Cache-Control", "no-store, no-cache, must-revalidate");
      c.header("X-Cmsmu-Cache", "BYPASS-404");
      return c.html(
        Renderer.render404({ site: settings, menus, data: null }),
        404
      );
    };

    // ─── MODE PRATINJAU DRAF TEROTORISASI (?preview=1) ──────────────────────
    let verifiedPreviewUser: Awaited<ReturnType<typeof resolveVerifiedUser>> = null;
    if (isPreviewRequest) {
      c.header("Cache-Control", "private, no-store, no-cache, must-revalidate");
      c.header("Vary", "Authorization, Cookie", { append: true });
      c.header("X-Robots-Tag", "noindex, nofollow");
      c.header("X-Cmsmu-Cache", "BYPASS-PREVIEW");

      verifiedPreviewUser = await resolveVerifiedUser(c);
      const userLevel = verifiedPreviewUser
        ? ROLE_HIERARCHY[verifiedPreviewUser.role] || 10
        : 0;
      if (!verifiedPreviewUser || userLevel < ROLE_HIERARCHY.author) {
        return renderNotFoundNoStore();
      }
    }

    // A. Cek Kategori (100% Index Seek via idx_posts_status_cat_date — ZERO LIKE '%...%')
    // Skip kategori saat permintaan preview eksplisit (?preview=1) agar langsung mengecek Post/Page
    const slugSpace = slug.replace(/-/g, " ");
    const titleCaseSlug = slugSpace.replace(/\b\w/g, (l: string) => l.toUpperCase());
    const limit = 12;
    const offset = (page - 1) * limit;

    // Cocokkan nama kategori persis dari cache global agar SQL menggunakan composite index (status, category, created_at)
    const exactCategoryMatch = (categories || []).find((cat: string) => {
      const normalized = cat
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/(^-|-$)/g, "");
      return normalized === slug || cat.toLowerCase() === slugSpace;
    });

    const isSainsTekno = slug === "sains-teknologi" || slug === "teknologi" || slug === "sains";
    let totalItems = 0;
    let catPosts: any[] = [];
    let title = "";

    const postListCols =
      "id, title, slug, excerpt, featured_image, category, tags, author, author_id, type, video_url, views, created_at";

    if (!isPreviewRequest && isSainsTekno) {
      const dynamicTeknoCats = (categories || []).filter((cat: string) =>
        /tekno|sains|ai|pengembangan|arsitektur|digital/i.test(String(cat || ""))
      );
      const teknoCats = [
        "Sains & Teknologi",
        "Teknologi",
        "Sains",
        ...dynamicTeknoCats,
        ...(exactCategoryMatch ? [exactCategoryMatch] : []),
      ];
      const uniqueCats = Array.from(new Set(teknoCats.filter(Boolean)));
      const placeholders = uniqueCats.map(() => "?").join(", ");
      const res: any = await db
        .prepare(
          `SELECT ${postListCols} FROM posts WHERE status = 'publish' AND category IN (${placeholders}) ORDER BY created_at DESC LIMIT ? OFFSET ?`
        )
        .bind(...uniqueCats, limit + 1, offset)
        .all();
      const raw = res?.results || [];
      const hasNext = raw.length > limit;
      catPosts = hasNext ? raw.slice(0, limit) : raw;
      totalItems = hasNext ? page * limit + 1 : (page - 1) * limit + catPosts.length;
      title = "Sains & Teknologi";
    } else if (!isPreviewRequest) {
      const catCandidates = Array.from(
        new Set([exactCategoryMatch, slug, slugSpace, titleCaseSlug].filter(Boolean) as string[])
      );
      const placeholders = catCandidates.map(() => "?").join(", ");
      const catQuery = `SELECT ${postListCols} FROM posts WHERE status = 'publish' AND category IN (${placeholders}) ORDER BY created_at DESC LIMIT ? OFFSET ?`;
      const { results } = await db
        .prepare(catQuery)
        .bind(...catCandidates, limit + 1, offset)
        .all();
      const raw = results || [];
      const hasNext = raw.length > limit;
      catPosts = hasNext ? raw.slice(0, limit) : raw;
      totalItems = hasNext ? page * limit + 1 : (page - 1) * limit + catPosts.length;

      if (catPosts.length > 0) {
        const realCategoryName = catPosts?.[0]?.category || exactCategoryMatch || slugSpace;
        title = realCategoryName.replace(/\b\w/g, (l: string) =>
          l.toUpperCase()
        );
      }
    }

    if (catPosts.length > 0) {
      const totalPages = Math.ceil(totalItems / limit);
      if (lang === "en" || lang === "ar") {
        title = await translateTextWithAI(
          title,
          lang,
          `trans:${lang}:cat:${slug}`,
          c.env,
          false
        );
      }
      const origin = new URL(c.req.url).origin;
      const context = {
        site: settings,
        menus,
        categories,
        topics,
        sources,
        data: (catPosts || []).map(formatPostForFrontend),
        categoryName: title,
        currentSlug: slug,
        canonical: `${origin}/${lang ? lang + "/" : ""}${slug}${page > 1 ? `?page=${page}` : ""}`,
        pagination: {
          currentPage: page,
          totalPages,
          totalItems,
          hasNext: page < totalPages,
          hasPrev: page > 1,
          baseUrl: `/${slug}`,
        },
      };
      const html = Renderer && typeof Renderer.renderCategory === "function"
        ? Renderer.renderCategory(context)
        : Renderer.renderHome(context);

      setCachedHtml(getSafeExecutionCtx(c), kv, singleCacheKey, html, 1800);
      c.header("Cache-Control", "public, max-age=60, s-maxage=300, stale-while-revalidate=600");
      c.header("X-Cmsmu-Cache", "MISS");
      return c.html(html);
    }

    // B. Cek Post & Page (WAJIB SEBELUM fallback menu/kategori kosong A2 agar Halaman Statis tidak dibajak!)
    let content: any = isPreviewRequest
      ? await orm
          .select()
          .from(postsTable)
          .where(eq(postsTable.slug, slug))
          .get()
      : await orm
          .select()
          .from(postsTable)
          .where(and(eq(postsTable.slug, slug), eq(postsTable.status, "publish")))
          .get();

    let type = "post";
    if (content) {
      if (isPreviewRequest && content.status !== "publish") {
        const userLevel = verifiedPreviewUser ? ROLE_HIERARCHY[verifiedPreviewUser.role] || 10 : 0;
        const isEditorOrHigher = userLevel >= ROLE_HIERARCHY.editor;
        const isOwnerAuthor =
          userLevel >= ROLE_HIERARCHY.author &&
          content.authorId !== null &&
          content.authorId === verifiedPreviewUser?.id;
        if (!isEditorOrHigher && !isOwnerAuthor) {
          return renderNotFoundNoStore();
        }
      }
      content = formatPostForFrontend(content);
    }

    if (!content) {
      content = isPreviewRequest
        ? await orm
            .select()
            .from(pagesTable)
            .where(eq(pagesTable.slug, slug))
            .get()
        : await orm
            .select()
            .from(pagesTable)
            .where(and(eq(pagesTable.slug, slug), eq(pagesTable.status, "publish")))
            .get();

      if (!content && slug === "home") {
        content = isPreviewRequest
          ? await orm
              .select()
              .from(pagesTable)
              .where(eq(pagesTable.slug, "home"))
              .get()
          : await orm
              .select()
              .from(pagesTable)
              .where(and(eq(pagesTable.slug, "home"), eq(pagesTable.status, "publish")))
              .get();
      }

      if (content) {
        if (isPreviewRequest && content.status !== "publish") {
          const userLevel = verifiedPreviewUser ? ROLE_HIERARCHY[verifiedPreviewUser.role] || 10 : 0;
          if (userLevel < ROLE_HIERARCHY.editor) {
            return renderNotFoundNoStore();
          }
        }
        content = formatPostForFrontend(content);
      }
      type = "page";
    }

    if (content) {
      const execCtx = getSafeExecutionCtx(c);
      const isAnalyticsOn =
        !isPreviewRequest &&
        settings?.analytics_enabled !== "0" &&
        settings?.analytics_enabled !== "false";
      if (isAnalyticsOn) {
        if (execCtx && typeof execCtx.waitUntil === "function") {
          execCtx.waitUntil(recordBufferedView(c.env, type as any, content.id));
        } else {
          recordBufferedView(c.env, type as any, content.id).catch(() => {});
        }
      }

      let relatedPosts: any[] = [];
      if (type === "post" && content.category) {
        relatedPosts = await orm
          .select({
            title: postsTable.title,
            slug: postsTable.slug,
            featured_image: postsTable.featuredImage,
            category: postsTable.category,
            created_at: postsTable.createdAt,
          })
          .from(postsTable)
          .where(
            and(
              eq(postsTable.category, content.category),
              eq(postsTable.status, "publish"),
              sql`id != ${content.id}`
            )
          )
          .orderBy(desc(postsTable.createdAt))
          .limit(6);
      }

      const contentType = type === "page" ? "page" : content.type || "post";
      content.type = contentType;

      if (!isPreviewRequest && (lang === "en" || lang === "ar")) {
        const titleKey = `trans:${lang}:${content.slug}:title`;
        const bodyKey = `trans:${lang}:${content.slug}:body`;

        const [translatedTitle, translatedBody] = await Promise.all([
          translateTextWithAI(content.title, lang, titleKey, c.env, false),
          translateTextWithAI(content.body, lang, bodyKey, c.env, true),
        ]);

        content.title = translatedTitle;
        content.body = translatedBody;
      }

      const origin = new URL(c.req.url).origin;
      const canonicalUrl = `${origin}/${lang ? lang + "/" : ""}${content.slug}`;
      const ogImg =
        content.featured_image ||
        content.featuredImage ||
        settings.site_logo ||
        origin + "/default-og.jpg";
      const rawDesc = (
        content.meta_description ||
        content.excerpt ||
        content.body ||
        ""
      )
        .replace(/<[^>]+>/g, "")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 160);

      const context: any = {
        site: settings,
        menus,
        categories,
        topics,
        sources,
        data: content,
        currentSlug: content.slug,
        canonical: canonicalUrl,
        ogImage: ogImg,
        metaDesc: rawDesc,
        seoTitle: content.meta_title || content.title,
        isPreview: isPreviewRequest,
        previewStatus: content.status || "draft",
        noindex: isPreviewRequest || content.status !== "publish",
        relatedPosts: (relatedPosts || []).map(formatPostForFrontend),
        user: verifiedPreviewUser || null,
      };

      const injectPreviewBannerIntoHtml = (rawHtml: string) => {
        if (!isPreviewRequest) return rawHtml;
        const statusLabel = String(content.status || "draft").toUpperCase();
        const banner = `<div style="position:sticky;top:0;z-index:9999;background:#b45309;color:#ffffff;padding:10px 16px;font-family:system-ui,sans-serif;font-size:13px;font-weight:700;display:flex;align-items:center;justify-content:center;gap:12px;box-shadow:0 2px 8px rgba(0,0,0,0.2);"><span>MODE PRATINJAU (${statusLabel}) — Tidak Terlihat Oleh Publik</span><a href="/admin/${type === "page" ? "pages" : "posts"}" style="background:rgba(255,255,255,0.2);color:#fff;padding:4px 10px;border-radius:6px;text-decoration:none;font-size:12px;">Kembali ke Admin</a></div>`;
        let out = rawHtml;
        if (!/name=["']robots["']/i.test(out)) {
          out = out.replace(/<head[^>]*>/i, m => `${m}\n  <meta name="robots" content="noindex, nofollow">`);
        }
        if (!out.includes("MODE PRATINJAU")) {
          out = out.replace(/<body[^>]*>/i, m => `${m}\n${banner}`);
        }
        return out;
      };

      if (type === "page") {
        if (isPuckJson(content.body)) {
          let latestPosts: any[] = [];
          try {
            latestPosts = await orm
              .select({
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
              })
              .from(postsTable)
              .where(eq(postsTable.status, "publish"))
              .orderBy(desc(postsTable.createdAt))
              .limit(9)
              .all();
          } catch (e) {}

          const html = injectPreviewBannerIntoHtml(
            renderPuckHtml({
              site: settings,
              menus,
              page: content,
              canonical: canonicalUrl,
              latestPosts: (latestPosts || []).map(formatPostForFrontend),
            })
          );
          if (!isPreviewRequest) {
            setCachedHtml(execCtx, kv, singleCacheKey, html, 3600);
            c.header("Cache-Control", "public, max-age=180, s-maxage=1800, stale-while-revalidate=3600");
            c.header("X-Cmsmu-Cache", "MISS");
          }
          return c.html(html);
        }
        if (Renderer.renderPage) {
          const html = injectPreviewBannerIntoHtml(Renderer.renderPage(context));
          if (!isPreviewRequest) {
            setCachedHtml(execCtx, kv, singleCacheKey, html, 3600);
            c.header("Cache-Control", "public, max-age=180, s-maxage=1800, stale-while-revalidate=3600");
            c.header("X-Cmsmu-Cache", "MISS");
          }
          return c.html(html);
        }
      }
      let html: string;
      if (
        (contentType === "video" ||
          (content.video_url && content.video_url.trim() !== "")) &&
        Renderer.renderSingleVideo
      ) {
        html = Renderer.renderSingleVideo(context);
      } else {
        html = Renderer.renderSingle(context);
      }
      html = injectPreviewBannerIntoHtml(html);
      if (!isPreviewRequest) {
        setCachedHtml(execCtx, kv, singleCacheKey, html, 3600);
        c.header("Cache-Control", "public, max-age=180, s-maxage=1800, stale-while-revalidate=3600");
        c.header("X-Cmsmu-Cache", "MISS");
      }
      return c.html(html);
    }

    // A2. Fallback Kategori Standar di Menu Dinamis atau Daftar Kategori DB (Hanya bila BUKAN Post & Page)
    if (!isPreviewRequest) {
      const normalizedMenus = Array.isArray(menus) ? menus : [];
      const matchedMenu = normalizedMenus.find((m: any) => {
        const url = (m.url || "").replace(/^\/+|\/+$/g, "").toLowerCase();
        return url === slug;
      });

      const matchedCategory = (categories || []).find((cat: string) => {
        const cSlug = cat
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "-")
          .replace(/(^-|-$)/g, "");
        return cSlug === slug;
      });

      if (matchedMenu || matchedCategory) {
        const fallbackTitle = matchedMenu ? matchedMenu.label : matchedCategory;
        const origin = new URL(c.req.url).origin;
        const context = {
          site: settings,
          menus,
          categories,
          topics,
          sources,
          data: [],
          categoryName: fallbackTitle,
          currentSlug: slug,
          canonical: `${origin}/${slug}`,
        };
        const html =
          Renderer && typeof Renderer.renderCategory === "function"
            ? Renderer.renderCategory(context)
            : Renderer.renderHome(context);
        c.header("Cache-Control", "public, max-age=60, s-maxage=180");
        return c.html(html);
      }
    }

    return renderNotFoundNoStore();
  } catch (e: any) {
    return c.text("Error System: " + e.message, 500);
  }
}

postsRouter.get("/p/:slug", async c =>
  c.redirect("/" + c.req.param("slug"), 301)
);
postsRouter.get("/posts/:slug", async c =>
  c.redirect("/" + c.req.param("slug"), 301)
);
postsRouter.get("/berita/:slug", async c =>
  c.redirect("/" + c.req.param("slug"), 301)
);
postsRouter.get("/en/:slug", async c =>
  renderSinglePage(c, c.req.param("slug"), "en")
);
postsRouter.get("/ar/:slug", async c =>
  renderSinglePage(c, c.req.param("slug"), "ar")
);

postsRouter.get("/:slug", async (c, next) => {
  const slug = c.req.param("slug");
  if (slug && RESERVED_CORE_SLUGS.has(slug.toLowerCase())) {
    return await next();
  }
  return renderSinglePage(c, slug);
});

export default postsRouter;

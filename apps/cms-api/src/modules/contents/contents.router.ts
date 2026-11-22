import { Hono } from "hono";
import { getDb, posts, pages } from "@cmsmu/db";
import { eq, desc } from "drizzle-orm";
import { requireMinRole } from "../../middleware/rbac";
import { purgePublicHtmlCache } from "../public/helpers";
import { invalidatePublicApiCache } from "../public/public-api.router";

const contentRouter = new Hono<{
  Bindings: {
    DB: D1Database;
    JWT_SECRET?: string;
    CACHE?: any;
    cmsmu_cache?: any;
    sa_cache?: any;
    WIKIMU_CACHE?: any;
  };
}>();

/**
 * ⛔ DEPRECATED & RETIRED: Jalur autentikasi warisan plaintext contents/login telah ditutup.
 * Seluruh klien wajib menggunakan /api/users/login dengan enkripsi PBKDF2.
 */
contentRouter.post("/login", c => {
  return c.json(
    {
      success: false,
      error:
        "Endpoint /api/contents/login sudah dipensiunkan demi keamanan data. Silakan gunakan /api/users/login dengan kredensial terenkripsi PBKDF2.",
    },
    410
  );
});

// Seluruh endpoint konten administratif di modul contents wajib dilindungi minimal peran editor
contentRouter.use("/*", requireMinRole("editor"));

// Bridge kompatibilitas mundur untuk modul UI legacy (`cms.store.ts`, `scripts.ts`, `editor.logic.ts`)
contentRouter.get("/", async c => {
  try {
    const type = (c.req.query("type") || "post").toLowerCase();
    const limit = Math.min(100, Math.max(1, parseInt(c.req.query("limit") || "50", 10) || 50));
    const db = getDb(c.env.DB);

    if (type === "page") {
      const rows = await db
        .select({
          id: pages.id,
          title: pages.title,
          slug: pages.slug,
          status: pages.status,
          featured_image: pages.featuredImage,
          layout: pages.layout,
          created_at: pages.createdAt,
        })
        .from(pages)
        .orderBy(desc(pages.createdAt))
        .limit(limit);
      return c.json({ success: true, data: rows || [] });
    }

    const rows = await db
      .select({
        id: posts.id,
        title: posts.title,
        slug: posts.slug,
        excerpt: posts.excerpt,
        status: posts.status,
        category: posts.category,
        tags: posts.tags,
        featured_image: posts.featuredImage,
        author: posts.author,
        views: posts.views,
        type: posts.type,
        created_at: posts.createdAt,
      })
      .from(posts)
      .orderBy(desc(posts.createdAt))
      .limit(limit);
    return c.json({ success: true, data: rows || [] });
  } catch (e: any) {
    return c.json({ success: false, error: e.message }, 500);
  }
});

contentRouter.post("/", async c => {
  try {
    const body = await c.req.json();
    const type = String(body.type || "post").toLowerCase();
    const db = getDb(c.env.DB);
    const nowIso = new Date().toISOString();

    if (type === "page") {
      const pageSlug = body.slug || `page-${Date.now().toString(36)}`;
      const inserted = await db
        .insert(pages)
        .values({
          title: body.title || "Untitled Page",
          slug: pageSlug,
          body: body.body || "",
          excerpt: body.excerpt || "",
          status: body.status || "draft",
          featuredImage: body.featured_image || "",
          layout: body.layout || "standard",
          createdAt: nowIso,
          updatedAt: nowIso,
        })
        .returning({ id: pages.id });
      await purgePublicHtmlCache(c.env, { slugs: [pageSlug] });
      await invalidatePublicApiCache(c.env as any, "pages:");
      return c.json({ success: true, id: inserted[0]?.id });
    }

    const postSlug = body.slug || `post-${Date.now().toString(36)}`;
    const inserted = await db
      .insert(posts)
      .values({
        title: body.title || "Untitled",
        slug: postSlug,
        body: body.body || "",
        excerpt: body.excerpt || "",
        status: body.status || "draft",
        category: body.category || "Uncategorized",
        tags: body.tags || "",
        featuredImage: body.featured_image || "",
        type: "post",
        createdAt: nowIso,
        updatedAt: nowIso,
      })
      .returning({ id: posts.id });
    await purgePublicHtmlCache(c.env, { slugs: [postSlug] });
    await invalidatePublicApiCache(c.env as any, "posts:");
    return c.json({ success: true, id: inserted[0]?.id });
  } catch (e: any) {
    return c.json({ success: false, error: e.message }, 500);
  }
});

contentRouter.put("/:id", async c => {
  const id = Number(c.req.param("id"));
  if (isNaN(id)) return c.json({ success: false, error: "Invalid ID" }, 400);
  try {
    const body = await c.req.json();
    const type = String(body.type || "post").toLowerCase();
    const db = getDb(c.env.DB);
    const nowIso = new Date().toISOString();

    if (type === "page") {
      const existingPage = await db.select({ slug: pages.slug }).from(pages).where(eq(pages.id, id)).get();
      await db
        .update(pages)
        .set({
          title: body.title,
          slug: body.slug,
          body: body.body,
          status: body.status,
          featuredImage: body.featured_image || "",
          updatedAt: nowIso,
        })
        .where(eq(pages.id, id))
        .run();
      await purgePublicHtmlCache(c.env, { slugs: [existingPage?.slug, body.slug] });
      await invalidatePublicApiCache(c.env as any, "pages:");
      return c.json({ success: true });
    }

    const existingPost = await db.select({ slug: posts.slug }).from(posts).where(eq(posts.id, id)).get();
    await db
      .update(posts)
      .set({
        title: body.title,
        slug: body.slug,
        body: body.body,
        status: body.status,
        category: body.category,
        tags: body.tags,
        featuredImage: body.featured_image || "",
        updatedAt: nowIso,
      })
      .where(eq(posts.id, id))
      .run();
    await purgePublicHtmlCache(c.env, { slugs: [existingPost?.slug, body.slug] });
    await invalidatePublicApiCache(c.env as any, "posts:");
    return c.json({ success: true });
  } catch (e: any) {
    return c.json({ success: false, error: e.message }, 500);
  }
});

export default contentRouter;

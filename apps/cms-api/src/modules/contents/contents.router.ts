import { Hono } from "hono";
import { getDb, posts, pages, postTags } from "@cmsmu/db";
import { kernelHooks } from "@cmsmu/core";
import { eq, desc } from "drizzle-orm";
import { requireMinRole, resolveVerifiedUser } from "../../middleware/rbac";
import { purgePublicHtmlCache } from "../public/helpers";
import { clearSearchRamCache } from "../public/routes/search.router";
import { clearTagRamCache } from "../public/routes/taxonomy.router";
import { invalidatePublicApiCache } from "../public/public-api.router";

function normalizeContentTagSlug(raw: string): string {
  return raw
    .toLowerCase()
    .trim()
    .replace(/^#/, "")
    .replace(/[^a-z0-9\s-]/g, "")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 64);
}

async function syncContentPostTags(dbBinding: any, postId: number, rawTags: string): Promise<void> {
  if (!dbBinding || !postId) return;
  try {
    const db = getDb(dbBinding);
    await db.delete(postTags).where(eq(postTags.postId, postId)).run();
    const slugs = Array.from(
      new Set(
        String(rawTags || "")
          .split(",")
          .map(normalizeContentTagSlug)
          .filter(Boolean)
      )
    ).slice(0, 20);
    if (slugs.length > 0) {
      const ts = new Date().toISOString();
      await db
        .insert(postTags)
        .values(slugs.map(tagSlug => ({ postId, tagSlug, createdAt: ts })))
        .run();
    }
  } catch {}
}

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
    const actor = await resolveVerifiedUser(c);
    const body = await c.req.json().catch(() => null);
    if (!body || typeof body !== "object") {
      return c.json({ success: false, error: "Payload JSON tidak valid" }, 400);
    }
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
      const createdId = inserted[0]?.id;
      await purgePublicHtmlCache(c.env, { slugs: [pageSlug] });
      await invalidatePublicApiCache(c.env as any, "pages:");
      await kernelHooks.doAction("page:after_insert", {
        id: createdId,
        slug: pageSlug,
        title: body.title || "Untitled Page",
        type: "page",
        status: body.status || "draft",
        authorId: actor?.id,
      });
      return c.json({ success: true, id: createdId });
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
    const createdId = inserted[0]?.id;
    if (createdId) {
      await syncContentPostTags(c.env.DB, createdId, String(body.tags || ""));
    }
    await purgePublicHtmlCache(c.env, { slugs: [postSlug] });
    clearSearchRamCache();
    clearTagRamCache();
    await invalidatePublicApiCache(c.env as any, "posts:");
    const hookPayload = {
      id: createdId,
      slug: postSlug,
      title: body.title || "Untitled",
      type: "post",
      status: body.status || "draft",
      authorId: actor?.id,
    };
    await kernelHooks.doAction("content:after_insert", hookPayload);
    if (String(body.status || "").toLowerCase() === "publish") {
      await kernelHooks.doAction("content:after_publish", hookPayload);
    }
    return c.json({ success: true, id: createdId });
  } catch (e: any) {
    return c.json({ success: false, error: e.message }, 500);
  }
});

contentRouter.put("/:id", async c => {
  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id) || id <= 0) {
    return c.json({ success: false, error: "Invalid ID" }, 400);
  }
  try {
    const actor = await resolveVerifiedUser(c);
    const body = await c.req.json().catch(() => null);
    if (!body || typeof body !== "object") {
      return c.json({ success: false, error: "Payload JSON tidak valid" }, 400);
    }
    const type = String(body.type || "post").toLowerCase();
    const db = getDb(c.env.DB);
    const nowIso = new Date().toISOString();

    if (type === "page") {
      const existingPage = await db.select().from(pages).where(eq(pages.id, id)).get();
      if (!existingPage) {
        return c.json({ success: false, error: "Page not found" }, 404);
      }
      const nextSlug = body.slug !== undefined ? body.slug : existingPage.slug;
      await db
        .update(pages)
        .set({
          title: body.title !== undefined ? body.title : existingPage.title,
          slug: nextSlug,
          body: body.body !== undefined ? body.body : existingPage.body,
          status: body.status !== undefined ? body.status : existingPage.status,
          featuredImage: body.featured_image !== undefined ? body.featured_image : existingPage.featuredImage || "",
          updatedAt: nowIso,
        })
        .where(eq(pages.id, id))
        .run();
      await purgePublicHtmlCache(c.env, { slugs: [existingPage.slug, nextSlug] });
      await invalidatePublicApiCache(c.env as any, "pages:");
      await kernelHooks.doAction("page:after_update", {
        id,
        slug: nextSlug,
        title: body.title ?? existingPage.title,
        type: "page",
        status: body.status ?? existingPage.status,
        authorId: actor?.id,
      });
      return c.json({ success: true });
    }

    const existingPost = await db.select().from(posts).where(eq(posts.id, id)).get();
    if (!existingPost) {
      return c.json({ success: false, error: "Post not found" }, 404);
    }
    const nextSlug = body.slug !== undefined ? body.slug : existingPost.slug;
    const nextTags = body.tags !== undefined ? String(body.tags || "") : String(existingPost.tags || "");
    const nextStatus = body.status !== undefined ? body.status : existingPost.status;
    await db
      .update(posts)
      .set({
        title: body.title !== undefined ? body.title : existingPost.title,
        slug: nextSlug,
        body: body.body !== undefined ? body.body : existingPost.body,
        status: nextStatus,
        category: body.category !== undefined ? body.category : existingPost.category,
        tags: nextTags,
        featuredImage: body.featured_image !== undefined ? body.featured_image : existingPost.featuredImage || "",
        updatedAt: nowIso,
      })
      .where(eq(posts.id, id))
      .run();
    await syncContentPostTags(c.env.DB, id, nextTags);
    await purgePublicHtmlCache(c.env, { slugs: [existingPost.slug, nextSlug] });
    clearSearchRamCache();
    clearTagRamCache();
    await invalidatePublicApiCache(c.env as any, "posts:");
    const hookPayload = {
      id,
      slug: nextSlug || undefined,
      title: body.title ?? existingPost.title ?? undefined,
      type: "post",
      status: nextStatus || undefined,
      authorId: actor?.id,
    };
    await kernelHooks.doAction("content:after_update", hookPayload);
    if (existingPost.status !== "publish" && nextStatus === "publish") {
      await kernelHooks.doAction("content:after_publish", hookPayload);
    }
    return c.json({ success: true });
  } catch (e: any) {
    return c.json({ success: false, error: e.message }, 500);
  }
});

export default contentRouter;

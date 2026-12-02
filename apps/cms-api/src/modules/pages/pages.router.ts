import { Hono } from "hono";
import { getDb, pages, nowIso } from "@cmsmu/db";
import { kernelHooks, HookFilterError } from "@cmsmu/core";
import { eq, desc } from "drizzle-orm";
import {
  resolveVerifiedUser,
  requireMinRole,
  ROLE_HIERARCHY,
} from "../../middleware/rbac";
import { purgePublicHtmlCache } from "../public/helpers";
import { invalidatePublicApiCache } from "../public/public-api.router";

type Bindings = {
  DB: D1Database;
  CACHE?: any;
  cmsmu_cache?: any;
  sa_cache?: any;
  WIKIMU_CACHE?: any;
};

const pagesRouter = new Hono<{ Bindings: Bindings }>();

async function purgePageCaches(env: Bindings, slugs?: Array<string | null | undefined>) {
  await purgePublicHtmlCache(env, { slugs });
  await invalidatePublicApiCache(env as any, "pages:");
}

function buildPageHookContext(c: any, actorId?: number | string) {
  let waitUntil: ((p: Promise<unknown>) => void) | undefined;
  try {
    const ec = c.executionCtx;
    if (ec && typeof ec.waitUntil === "function") {
      waitUntil = (p: Promise<unknown>) => ec.waitUntil(p);
    }
  } catch {}
  return { actorId, waitUntil };
}

// 1. GET ALL (Tabel - Context-Aware: Editor+ sees all, Public sees published only, Bounded Limit)
pagesRouter.get("/", async c => {
  try {
    const db = getDb(c.env.DB);
    const limit = Math.min(200, Math.max(1, parseInt(c.req.query("limit") || "100", 10) || 100));
    const user = await resolveVerifiedUser(c);
    const userLevel = user ? ROLE_HIERARCHY[user.role] || 10 : 0;
    const isEditorOrHigher = userLevel >= ROLE_HIERARCHY.editor;

    let query = db
      .select({
        id: pages.id,
        title: pages.title,
        slug: pages.slug,
        status: pages.status,
        featured_image: pages.featuredImage,
        layout: pages.layout,
        created_at: pages.createdAt,
      })
      .from(pages);

    if (isEditorOrHigher) {
      c.header("Cache-Control", "private, no-cache, no-store, must-revalidate");
      c.header("Vary", "Authorization, Cookie", { append: true });
    } else {
      c.header("Cache-Control", "public, max-age=180, s-maxage=300, stale-while-revalidate=600");
      c.header("Vary", "Authorization, Cookie", { append: true });
      query = query.where(eq(pages.status, "publish")) as any;
    }

    const results = await query.orderBy(desc(pages.createdAt)).limit(limit);
    return c.json(results || []);
  } catch (e: any) {
    return c.json({ error: e.message }, 500);
  }
});

// 2. GET SINGLE (Untuk Edit / Detail - Draft Protected)
pagesRouter.get("/:id", async c => {
  const id = parseInt(String(c.req.param("id") || ""), 10);
  if (isNaN(id)) return c.json({ error: "Invalid ID" }, 400);
  try {
    const db = getDb(c.env.DB);
    const page = await db
      .select()
      .from(pages)
      .where(eq(pages.id, id))
      .get();

    if (!page) return c.json({ error: "Page not found" }, 404);

    if (page.status !== "publish") {
      const user = await resolveVerifiedUser(c);
      const userLevel = user ? ROLE_HIERARCHY[user.role] || 10 : 0;
      if (userLevel < ROLE_HIERARCHY.editor) {
        return c.json({ error: "Page not found" }, 404);
      }
      c.header("Cache-Control", "private, no-cache, no-store, must-revalidate");
      c.header("Vary", "Authorization, Cookie", { append: true });
    } else {
      c.header("Cache-Control", "public, max-age=180, s-maxage=300, stale-while-revalidate=600");
      c.header("Vary", "Authorization, Cookie", { append: true });
    }

    return c.json({
      ...page,
      featured_image: page.featuredImage || "",
      meta_title: page.metaTitle || "",
      meta_description: page.metaDescription || "",
      created_at: page.createdAt,
      updated_at: page.updatedAt,
    });
  } catch (e: any) {
    return c.json({ error: e.message }, 500);
  }
});

// 3. CREATE (RBAC: Minimal Editor)
pagesRouter.post("/", requireMinRole("editor"), async c => {
  try {
    const actor = await resolveVerifiedUser(c);
    const hookCtx = buildPageHookContext(c, actor?.id);
    const body = await c.req.json().catch(() => null);
    if (!body || typeof body !== "object") {
      return c.json({ error: "Payload JSON tidak valid" }, 400);
    }
    const {
      title,
      slug,
      body: content,
      excerpt,
      meta_title,
      meta_description,
      status,
      featured_image,
      layout,
    } = body;

    const db = getDb(c.env.DB);
    const ts = nowIso();
    const initialSlug = slug || `page-${Date.now().toString(36)}`;

    const filteredInsert = (await kernelHooks.applyFilters(
      "page:before_insert",
      {
        title: title || "Untitled Page",
        slug: initialSlug,
        body: content || "",
        excerpt: excerpt || "",
        metaTitle: meta_title || "",
        metaDescription: meta_description || "",
        status: status || "publish",
        featuredImage: featured_image || "",
        layout: layout || "standard",
      },
      { user: actor, rawBody: body },
      hookCtx
    )) as any;

    const createdSlug = String(filteredInsert?.slug || initialSlug);
    const inserted = await db
      .insert(pages)
      .values({
        title: filteredInsert?.title ?? (title || "Untitled Page"),
        slug: createdSlug,
        body: filteredInsert?.body ?? (content || ""),
        excerpt: filteredInsert?.excerpt ?? (excerpt || ""),
        metaTitle: filteredInsert?.metaTitle ?? (meta_title || ""),
        metaDescription: filteredInsert?.metaDescription ?? (meta_description || ""),
        status: filteredInsert?.status ?? (status || "publish"),
        featuredImage: filteredInsert?.featuredImage ?? (featured_image || ""),
        layout: filteredInsert?.layout ?? (layout || "standard"),
        createdAt: ts,
        updatedAt: ts,
      })
      .returning({ id: pages.id });

    const createdId = inserted?.[0]?.id;
    await purgePageCaches(c.env, [createdSlug]);
    await kernelHooks.doAction(
      "page:after_insert",
      {
        id: createdId,
        slug: createdSlug,
        title: filteredInsert?.title ?? (title || "Untitled Page"),
        type: "page",
        status: filteredInsert?.status ?? (status || "publish"),
        authorId: actor?.id,
      },
      hookCtx
    );
    return c.json({ success: true, id: createdId, message: "Page Created" });
  } catch (e: any) {
    if (e instanceof HookFilterError || e?.name === "HookFilterError") {
      return c.json({ error: e.message }, 400);
    }
    if (String(e?.message || "").includes("UNIQUE constraint failed")) {
      return c.json({ error: "Slug halaman sudah digunakan." }, 409);
    }
    return c.json({ error: e.message }, 500);
  }
});

// 4. UPDATE (RBAC: Minimal Editor — Partial-Update Safe + 409 Collision Guard)
pagesRouter.put("/:id", requireMinRole("editor"), async c => {
  const id = parseInt(String(c.req.param("id") || ""), 10);
  if (isNaN(id)) return c.json({ error: "Invalid ID" }, 400);
  try {
    const actor = await resolveVerifiedUser(c);
    const hookCtx = buildPageHookContext(c, actor?.id);
    const db = getDb(c.env.DB);
    const existing = await db.select().from(pages).where(eq(pages.id, id)).get();
    if (!existing) return c.json({ error: "Page not found" }, 404);

    const body = await c.req.json().catch(() => null);
    if (!body || typeof body !== "object") {
      return c.json({ error: "Payload JSON tidak valid" }, 400);
    }
    const initialSlug = body.slug !== undefined ? body.slug : existing.slug;

    const filteredUpdate = (await kernelHooks.applyFilters(
      "page:before_update",
      {
        id,
        title: body.title !== undefined ? body.title : existing.title,
        slug: initialSlug,
        body: body.body !== undefined ? body.body : existing.body,
        excerpt: body.excerpt !== undefined ? body.excerpt : existing.excerpt || "",
        metaTitle: body.meta_title !== undefined ? body.meta_title : existing.metaTitle || "",
        metaDescription:
          body.meta_description !== undefined
            ? body.meta_description
            : existing.metaDescription || "",
        status: body.status !== undefined ? body.status : existing.status,
        featuredImage:
          body.featured_image !== undefined
            ? body.featured_image
            : existing.featuredImage || "",
        layout: body.layout !== undefined ? body.layout : existing.layout || "standard",
      },
      { existing, user: actor, rawBody: body },
      hookCtx
    )) as any;

    const nextSlug = filteredUpdate?.slug ?? initialSlug;

    await db
      .update(pages)
      .set({
        title: filteredUpdate?.title ?? (body.title !== undefined ? body.title : existing.title),
        slug: nextSlug,
        body: filteredUpdate?.body ?? (body.body !== undefined ? body.body : existing.body),
        excerpt: filteredUpdate?.excerpt ?? (body.excerpt !== undefined ? body.excerpt : existing.excerpt || ""),
        metaTitle: filteredUpdate?.metaTitle ?? (body.meta_title !== undefined ? body.meta_title : existing.metaTitle || ""),
        metaDescription:
          filteredUpdate?.metaDescription ??
          (body.meta_description !== undefined
            ? body.meta_description
            : existing.metaDescription || ""),
        status: filteredUpdate?.status ?? (body.status !== undefined ? body.status : existing.status),
        featuredImage:
          filteredUpdate?.featuredImage ??
          (body.featured_image !== undefined
            ? body.featured_image
            : existing.featuredImage || ""),
        layout: filteredUpdate?.layout ?? (body.layout !== undefined ? body.layout : existing.layout || "standard"),
        updatedAt: nowIso(),
      })
      .where(eq(pages.id, id))
      .run();

    await purgePageCaches(c.env, [existing.slug, nextSlug]);
    await kernelHooks.doAction(
      "page:after_update",
      {
        id,
        slug: nextSlug || undefined,
        title: filteredUpdate?.title ?? existing.title ?? undefined,
        type: "page",
        status: filteredUpdate?.status ?? existing.status ?? undefined,
        authorId: actor?.id,
      },
      hookCtx
    );
    return c.json({ success: true, message: "Page Updated" });
  } catch (e: any) {
    if (e instanceof HookFilterError || e?.name === "HookFilterError") {
      return c.json({ error: e.message }, 400);
    }
    if (String(e?.message || "").includes("UNIQUE constraint failed")) {
      return c.json({ error: "Slug halaman sudah digunakan." }, 409);
    }
    return c.json({ error: e.message }, 500);
  }
});

// 5A. DELETE BY PARAM /:id (RBAC: Minimal Editor)
pagesRouter.delete("/:id", requireMinRole("editor"), async c => {
  const id = parseInt(String(c.req.param("id") || ""), 10);
  if (isNaN(id)) return c.json({ error: "Invalid ID" }, 400);
  try {
    const actor = await resolveVerifiedUser(c);
    const hookCtx = buildPageHookContext(c, actor?.id);
    const db = getDb(c.env.DB);
    const existing = await db.select({ slug: pages.slug }).from(pages).where(eq(pages.id, id)).get();
    if (!existing) return c.json({ error: "Page not found" }, 404);

    await db.delete(pages).where(eq(pages.id, id)).run();
    await purgePageCaches(c.env, [existing.slug]);
    await kernelHooks.doAction(
      "page:after_delete",
      { id, slug: existing.slug || undefined, type: "page", actorId: actor?.id },
      hookCtx
    );
    return c.json({ success: true, message: "Page Deleted" });
  } catch (e: any) {
    return c.json({ error: e.message }, 500);
  }
});

// 5B. DELETE LEGACY BODY/QUERY (RBAC: Minimal Editor)
pagesRouter.delete("/", requireMinRole("editor"), async c => {
  try {
    const actor = await resolveVerifiedUser(c);
    const hookCtx = buildPageHookContext(c, actor?.id);
    let id;
    try {
      const body = await c.req.json();
      id = body.id;
    } catch (e) {
      id = c.req.query("id");
    }
    const numId = parseInt(String(id || ""), 10);
    if (isNaN(numId)) return c.json({ error: "ID required" }, 400);

    const db = getDb(c.env.DB);
    const existing = await db.select({ slug: pages.slug }).from(pages).where(eq(pages.id, numId)).get();
    await db
      .delete(pages)
      .where(eq(pages.id, numId))
      .run();

    await purgePageCaches(c.env, [existing?.slug]);
    await kernelHooks.doAction(
      "page:after_delete",
      { id: numId, slug: existing?.slug || undefined, type: "page", actorId: actor?.id },
      hookCtx
    );
    return c.json({ success: true, message: "Page Deleted" });
  } catch (e: any) {
    return c.json({ error: e.message }, 500);
  }
});

export default pagesRouter;

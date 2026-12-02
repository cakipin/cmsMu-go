import { Hono } from "hono";
import { getDb, posts, postTags, comments, nowIso } from "@cmsmu/db";
import { kernelHooks, HookFilterError } from "@cmsmu/core";
import { eq, desc, inArray, and, or } from "drizzle-orm";
import {
  resolveVerifiedUser,
  requireMinRole,
  ROLE_HIERARCHY,
} from "../../middleware/rbac";
import { purgePublicHtmlCache } from "../public/helpers";
import { clearSearchRamCache } from "../public/routes/search.router";
import { clearTagRamCache } from "../public/routes/taxonomy.router";
import { invalidatePublicApiCache } from "../public/public-api.router";

const postsRouter = new Hono<{ Bindings: any }>();

async function purgePostCaches(env: any, slugs?: Array<string | null | undefined>) {
  await purgePublicHtmlCache(env, { slugs });
  clearSearchRamCache();
  clearTagRamCache();
  await invalidatePublicApiCache(env, "posts:");
  await invalidatePublicApiCache(env, "meta:categories");
}

function buildPostHookContext(c: any, actorId?: number | string) {
  let waitUntil: ((p: Promise<unknown>) => void) | undefined;
  try {
    const ec = c.executionCtx;
    if (ec && typeof ec.waitUntil === "function") {
      waitUntil = (p: Promise<unknown>) => ec.waitUntil(p);
    }
  } catch {}
  return { actorId, waitUntil };
}

function normalizeTagSlug(raw: string): string {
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

/**
 * Sinkronisasi tabel relasional `post_tags` untuk menjamin pencarian tag berbasis index seek (ERR-001).
 */
async function syncPostTags(dbBinding: any, postId: number, rawTags: string): Promise<void> {
  if (!dbBinding || !postId) return;
  try {
    const db = getDb(dbBinding);
    await db.delete(postTags).where(eq(postTags.postId, postId)).run();
    const slugs = Array.from(
      new Set(
        String(rawTags || "")
          .split(",")
          .map(normalizeTagSlug)
          .filter(Boolean)
      )
    ).slice(0, 20);
    if (slugs.length > 0) {
      const nowIso = new Date().toISOString();
      await db
        .insert(postTags)
        .values(slugs.map(tagSlug => ({ postId, tagSlug, createdAt: nowIso })))
        .run();
    }
  } catch {
    // Non-fatal jika tabel post_tags belum dibuat pada lingkungan minimal
  }
}

// 1. GET ALL POSTS (Context-Aware: Back-Office vs Public Draft Leak Protection)
postsRouter.get("/", async c => {
  try {
    const db = getDb(c.env.DB);
    const page = Math.max(1, parseInt(c.req.query("page") || "1", 10) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(c.req.query("limit") || "50", 10) || 50));
    const offset = (page - 1) * limit;
    const requestedStatus = c.req.query("status")?.toLowerCase();
    const requestedCategory = c.req.query("category")?.trim();

    // Verifikasi identitas pemanggil (jika membawa Authorization atau Cookie)
    const user = await resolveVerifiedUser(c);
    const userLevel = user ? ROLE_HIERARCHY[user.role] || 10 : 0;

    const conditions: any[] = [];

    if (userLevel >= ROLE_HIERARCHY.editor) {
      // Editor / Admin / Superadmin: Boleh melihat seluruh status atau filter spesifik
      c.header("Cache-Control", "private, no-cache, no-store, must-revalidate");
      c.header("Vary", "Authorization, Cookie", { append: true });
      if (requestedStatus) {
        conditions.push(eq(posts.status, requestedStatus));
      }
    } else if (userLevel >= ROLE_HIERARCHY.author) {
      // Author: Boleh melihat post published + draft miliknya sendiri (dan hormati filter ?status=)
      c.header("Cache-Control", "private, no-cache, no-store, must-revalidate");
      c.header("Vary", "Authorization, Cookie", { append: true });
      if (requestedStatus === "draft" || requestedStatus === "curated") {
        conditions.push(and(eq(posts.authorId, user!.id), eq(posts.status, requestedStatus)));
      } else if (requestedStatus === "publish") {
        conditions.push(eq(posts.status, "publish"));
      } else {
        conditions.push(or(eq(posts.status, "publish"), eq(posts.authorId, user!.id)));
      }
    } else {
      // Publik / Subscriber: Terkunci MUTLAK HANYA post 'publish'
      c.header(
        "Cache-Control",
        "public, max-age=60, s-maxage=180, stale-while-revalidate=300"
      );
      c.header("Vary", "Authorization, Cookie", { append: true });
      conditions.push(eq(posts.status, "publish"));
    }

    if (requestedCategory) {
      conditions.push(eq(posts.category, requestedCategory));
    }

    const whereCondition =
      conditions.length > 1 ? and(...conditions) : conditions[0];

    let query = db
      .select({
        id: posts.id,
        title: posts.title,
        slug: posts.slug,
        excerpt: posts.excerpt,
        meta_title: posts.metaTitle,
        meta_description: posts.metaDescription,
        status: posts.status,
        category: posts.category,
        tags: posts.tags,
        featured_image: posts.featuredImage,
        author: posts.author,
        author_id: posts.authorId,
        allow_comments: posts.allowComments,
        is_premium: posts.isPremium,
        views: posts.views,
        type: posts.type,
        video_url: posts.videoUrl,
        created_at: posts.createdAt,
      })
      .from(posts);

    if (whereCondition) {
      query = query.where(whereCondition) as any;
    }

    const results = await query
      .orderBy(desc(posts.createdAt))
      .limit(limit)
      .offset(offset);

    return c.json(results || []);
  } catch (e: any) {
    return c.json({ error: e.message }, 500);
  }
});

// 1b. GET CATEGORIES LIST (Real DB Categories)
postsRouter.get("/categories/list", async c => {
  try {
    const db = c.env.DB;
    const rows = await db
      .prepare(
        "SELECT DISTINCT category FROM posts WHERE status = 'publish' AND category IS NOT NULL AND TRIM(category) != '' ORDER BY category ASC LIMIT 50"
      )
      .all();
    const cats = (rows.results || [])
      .map((r: any) => r.category.trim())
      .filter(Boolean);
    c.header("Cache-Control", "public, max-age=300, s-maxage=600, stale-while-revalidate=1200");
    return c.json(cats);
  } catch (e: any) {
    return c.json([]);
  }
});

// 2. GET SINGLE POST (Draft Protected)
postsRouter.get("/:id", async c => {
  const id = parseInt(c.req.param("id"), 10);
  if (isNaN(id)) return c.json({ error: "Invalid ID" }, 400);

  try {
    const db = getDb(c.env.DB);
    const post = await db.select().from(posts).where(eq(posts.id, id)).get();
    if (!post) return c.json({ error: "Post not found" }, 404);

    // Jika post berstatus selain 'publish', wajib diverifikasi izin editorialnya
    if (post.status !== "publish") {
      const user = await resolveVerifiedUser(c);
      const userLevel = user ? ROLE_HIERARCHY[user.role] || 10 : 0;

      const isEditorOrHigher = userLevel >= ROLE_HIERARCHY.editor;
      const isOwnerAuthor =
        userLevel >= ROLE_HIERARCHY.author &&
        post.authorId !== null &&
        user?.id === post.authorId;

      if (!isEditorOrHigher && !isOwnerAuthor) {
        return c.json({ error: "Post not found" }, 404);
      }
      c.header("Cache-Control", "private, no-cache, no-store, must-revalidate");
      c.header("Vary", "Authorization, Cookie", { append: true });
    } else {
      c.header(
        "Cache-Control",
        "public, max-age=180, s-maxage=600, stale-while-revalidate=1200"
      );
      c.header("Vary", "Authorization, Cookie", { append: true });
    }

    return c.json({
      ...post,
      meta_title: post.metaTitle,
      meta_description: post.metaDescription,
      og_image: post.ogImage || "",
      featured_image: post.featuredImage,
      featured_image_caption: post.featuredImageCaption || "",
      featured_image_alt: post.featuredImageAlt || "",
      allow_comments: post.allowComments,
      type: post.type || "post",
      video_url: post.videoUrl || "",
      created_at: post.createdAt,
      updated_at: post.updatedAt,
      author_id: post.authorId,
    });
  } catch (e: any) {
    return c.json({ error: e.message }, 500);
  }
});

// Helper Function for SEO Tags
function generateTags(title: string): string {
  const stopwords = new Set([
    "dan", "di", "ke", "dari", "yang", "untuk", "dengan", "pada", "adalah", "ini", "itu",
    "atau", "dalam", "akan", "sebagai", "tidak", "juga", "oleh", "karena", "saat", "sudah",
    "telah", "bisa", "menjadi", "lagi", "serta", "bagi", "tentang", "atas", "bahwa", "bila",
    "jika", "maka", "namun", "tetapi", "saja", "ada", "hingga", "kepada", "kami", "kita",
    "lebih", "paling", "baru", "hari", "tahun", "banyak", "beberapa", "suatu", "sebuah",
  ]);
  const cleanTitle = (title || "").toLowerCase().replace(/[^a-z0-9\s]/g, "");
  const words = cleanTitle
    .split(/\s+/)
    .filter(w => w.length > 2 && !stopwords.has(w));
  return [...new Set(words)].slice(0, 6).join(", ");
}

function getYoutubeThumbnail(url?: string): string {
  if (!url) return "";
  const str = url.trim();
  let videoId = "";
  if (str.includes("youtu.be/")) {
    videoId = str.split("youtu.be/")[1]?.split("?")[0]?.split("/")[0] || "";
  } else if (str.includes("shorts/")) {
    videoId = str.split("shorts/")[1]?.split("?")[0]?.split("/")[0] || "";
  } else if (str.includes("embed/")) {
    videoId = str.split("embed/")[1]?.split("?")[0]?.split("/")[0] || "";
  } else if (str.includes("v=")) {
    const match = str.match(/[?&]v=([a-zA-Z0-9_-]+)/);
    if (match && match[1]) videoId = match[1];
  }
  if (videoId) {
    return `https://img.youtube.com/vi/${videoId}/hqdefault.jpg`;
  }
  return "";
}

// 3. CREATE POST (RBAC: Minimal Author)
postsRouter.post("/", requireMinRole("author"), async c => {
  try {
    const user = await resolveVerifiedUser(c);
    if (!user) return c.json({ error: "Unauthorized" }, 401);

    const body = await c.req.json().catch(() => null);
    if (!body || typeof body !== "object") {
      return c.json({ error: "Payload JSON tidak valid" }, 400);
    }
    const now = nowIso();
    const hookCtx = buildPostHookContext(c, user.id);

    const userLevel = ROLE_HIERARCHY[user.role] || 10;
    const isEditorOrHigher = userLevel >= ROLE_HIERARCHY.editor;

    // Author biasa hanya boleh membuat status 'draft'. Hanya editor+ yang boleh mem-publish langsung.
    let status = (body.status || "draft").toLowerCase();
    if (!isEditorOrHigher) {
      status = "draft";
    } else {
      if (status.includes("pub")) status = "publish";
      else if (status.includes("cura") || status.includes("kura")) status = "curated";
      else status = "draft";
    }

    const initialTitle = (body.title || "").trim() || "Untitled";
    const initialTags =
      body.tags && body.tags.trim() !== ""
        ? body.tags
        : generateTags(initialTitle);

    let initialImage = body.featured_image || "";
    if (!initialImage && (body.type === "video" || body.video_url)) {
      initialImage = getYoutubeThumbnail(body.video_url);
    }

    const authorId = !isEditorOrHigher
      ? user.id
      : body.author_id
        ? parseInt(body.author_id, 10)
        : user.id;

    const authorName = !isEditorOrHigher
      ? (user.name || user.username)
      : (body.author || user.name || user.username);

    const db = getDb(c.env.DB);
    const initialSlug = body.slug || `post-${Date.now().toString(36)}`;

    // Filter Hook (Fail-Fast sebelum mutasi D1 — PRD FR-01)
    const filteredInsert = (await kernelHooks.applyFilters(
      "content:before_insert",
      {
        title: initialTitle,
        slug: initialSlug,
        body: body.body || "",
        excerpt: body.excerpt || "",
        metaTitle: body.meta_title || "",
        metaDescription: body.meta_description || "",
        status,
        category: body.category || "Uncategorized",
        tags: initialTags,
        featuredImage: initialImage,
        author: authorName,
        authorId,
        type: body.type || "post",
        videoUrl: body.video_url || "",
      },
      { user, rawBody: body },
      hookCtx
    )) as any;

    const finalTitle = String(filteredInsert?.title || initialTitle);
    const createdSlug = String(filteredInsert?.slug || initialSlug);
    const finalTags = String(filteredInsert?.tags ?? initialTags);
    const finalImage = String(filteredInsert?.featuredImage ?? initialImage);
    const finalStatus = !isEditorOrHigher
      ? "draft"
      : String(filteredInsert?.status || status);

    const result = await db
      .insert(posts)
      .values({
        title: finalTitle,
        slug: createdSlug,
        body: filteredInsert?.body ?? (body.body || ""),
        excerpt: filteredInsert?.excerpt ?? (body.excerpt || ""),
        metaTitle: filteredInsert?.metaTitle ?? (body.meta_title || ""),
        metaDescription: filteredInsert?.metaDescription ?? (body.meta_description || ""),
        ogImage: filteredInsert?.ogImage ?? (body.og_image || ""),
        status: finalStatus,
        category: filteredInsert?.category ?? (body.category || "Uncategorized"),
        tags: finalTags,
        featuredImage: finalImage,
        featuredImageCaption:
          filteredInsert?.featuredImageCaption ?? (body.featured_image_caption || ""),
        featuredImageAlt:
          filteredInsert?.featuredImageAlt ?? (body.featured_image_alt || ""),
        author: filteredInsert?.author ?? authorName,
        authorId: filteredInsert?.authorId ?? authorId,
        allowComments:
          body.allow_comments !== undefined ? (body.allow_comments ? 1 : 0) : 1,
        isPremium: body.is_premium ? 1 : 0,
        type: filteredInsert?.type ?? (body.type || "post"),
        videoUrl: filteredInsert?.videoUrl ?? (body.video_url || ""),
        createdAt: body.created_at || now,
        updatedAt: now,
      })
      .returning({ id: posts.id });

    const createdId = result[0]?.id;
    if (createdId) {
      await syncPostTags(c.env.DB, createdId, finalTags);
    }
    await purgePostCaches(c.env, [createdSlug]);

    // Action Hooks (Isolated Non-Blocking — kegagalan plugin tidak membatalkan mutasi D1)
    const hookPayload = {
      id: createdId,
      slug: createdSlug,
      title: finalTitle,
      type: filteredInsert?.type ?? (body.type || "post"),
      status: finalStatus,
      authorId,
    };
    await kernelHooks.doAction("content:after_insert", hookPayload, hookCtx);
    if (finalStatus === "publish") {
      await kernelHooks.doAction("content:after_publish", hookPayload, hookCtx);
    }

    return c.json({
      success: true,
      message: "Post Created",
      id: createdId,
      slug: createdSlug,
      status: finalStatus,
    });
  } catch (e: any) {
    if (e instanceof HookFilterError || e?.name === "HookFilterError") {
      return c.json({ error: e.message }, 400);
    }
    if (String(e?.message || "").includes("UNIQUE constraint failed")) {
      return c.json(
        { error: "Slug sudah digunakan, ganti judul atau slug." },
        409
      );
    }
    return c.json({ error: e.message }, 500);
  }
});

// 4. UPDATE POST (RBAC: Author hanya untuk draft miliknya, Editor+ untuk semua)
postsRouter.put("/:id", requireMinRole("author"), async c => {
  const id = parseInt(String(c.req.param("id") || ""), 10);
  if (isNaN(id)) return c.json({ error: "Invalid ID" }, 400);

  try {
    const user = await resolveVerifiedUser(c);
    if (!user) return c.json({ error: "Unauthorized" }, 401);

    const db = getDb(c.env.DB);
    const existing = await db.select().from(posts).where(eq(posts.id, id)).get();
    if (!existing) return c.json({ error: "Post tidak ditemukan" }, 404);

    const userLevel = ROLE_HIERARCHY[user.role] || 10;
    const isEditorOrHigher = userLevel >= ROLE_HIERARCHY.editor;

    // Kebijakan kepemilikan author:
    if (!isEditorOrHigher) {
      if (existing.authorId !== user.id) {
        return c.json(
          { error: "Akses ditolak: Anda hanya dapat mengubah draft milik Anda sendiri." },
          403
        );
      }
      if (existing.status === "publish") {
        return c.json(
          { error: "Akses ditolak: Artikel yang telah dipublikasikan hanya dapat diubah oleh Editor." },
          403
        );
      }
    }

    const body = await c.req.json().catch(() => null);
    if (!body || typeof body !== "object") {
      return c.json({ error: "Payload JSON tidak valid" }, 400);
    }
    const hookCtx = buildPostHookContext(c, user.id);

    let status = (body.status || existing.status || "draft").toLowerCase();
    if (!isEditorOrHigher) {
      status = "draft"; // Author tidak boleh mengubah status ke publish
    } else {
      if (status.includes("pub")) status = "publish";
      else if (status.includes("cura") || status.includes("kura")) status = "curated";
      else status = "draft";
    }

    const initialTags =
      body.tags !== undefined
        ? String(body.tags || "").trim()
        : existing.tags || "";

    let initialImage = body.featured_image !== undefined ? body.featured_image : existing.featuredImage;
    if (!initialImage && (body.type === "video" || body.video_url)) {
      initialImage = getYoutubeThumbnail(body.video_url);
    }

    const initialSlug = body.slug !== undefined ? body.slug : existing.slug;
    const initialTitle = body.title !== undefined ? body.title : existing.title;

    const filteredUpdate = (await kernelHooks.applyFilters(
      "content:before_update",
      {
        id,
        title: initialTitle,
        slug: initialSlug,
        body: body.body !== undefined ? body.body : existing.body,
        excerpt: body.excerpt !== undefined ? body.excerpt : existing.excerpt,
        metaTitle: body.meta_title !== undefined ? body.meta_title : existing.metaTitle,
        metaDescription: body.meta_description !== undefined ? body.meta_description : existing.metaDescription,
        status,
        category: body.category !== undefined ? body.category : existing.category,
        tags: initialTags,
        featuredImage: initialImage,
        type: body.type || existing.type,
        videoUrl: body.video_url !== undefined ? body.video_url : existing.videoUrl,
      },
      { existing, user, rawBody: body },
      hookCtx
    )) as any;

    const nextSlug = filteredUpdate?.slug ?? initialSlug;
    const finalTags = String(filteredUpdate?.tags ?? initialTags);
    const finalStatus = !isEditorOrHigher
      ? "draft"
      : String(filteredUpdate?.status || status);

    await db
      .update(posts)
      .set({
        title: filteredUpdate?.title ?? initialTitle,
        slug: nextSlug,
        body: filteredUpdate?.body ?? (body.body !== undefined ? body.body : existing.body),
        excerpt: filteredUpdate?.excerpt ?? (body.excerpt !== undefined ? body.excerpt : existing.excerpt),
        metaTitle: filteredUpdate?.metaTitle ?? (body.meta_title !== undefined ? body.meta_title : existing.metaTitle),
        metaDescription: filteredUpdate?.metaDescription ?? (body.meta_description !== undefined ? body.meta_description : existing.metaDescription),
        ogImage:
          filteredUpdate?.ogImage ??
          (body.og_image !== undefined ? body.og_image : existing.ogImage),
        status: finalStatus,
        category: filteredUpdate?.category ?? (body.category !== undefined ? body.category : existing.category),
        tags: finalTags,
        featuredImage: filteredUpdate?.featuredImage ?? initialImage,
        featuredImageCaption:
          filteredUpdate?.featuredImageCaption ??
          (body.featured_image_caption !== undefined
            ? body.featured_image_caption
            : existing.featuredImageCaption),
        featuredImageAlt:
          filteredUpdate?.featuredImageAlt ??
          (body.featured_image_alt !== undefined
            ? body.featured_image_alt
            : existing.featuredImageAlt),
        allowComments:
          body.allow_comments !== undefined
            ? (body.allow_comments ? 1 : 0)
            : existing.allowComments,
        isPremium: body.is_premium !== undefined ? (body.is_premium ? 1 : 0) : existing.isPremium,
        type: filteredUpdate?.type ?? (body.type || existing.type),
        videoUrl: filteredUpdate?.videoUrl ?? (body.video_url !== undefined ? body.video_url : existing.videoUrl),
        createdAt:
          typeof body.created_at === "string" && body.created_at.trim()
            ? body.created_at.trim()
            : existing.createdAt,
        updatedAt: nowIso(),
      })
      .where(eq(posts.id, id))
      .run();

    await syncPostTags(c.env.DB, id, finalTags);
    await purgePostCaches(c.env, [existing.slug, nextSlug]);

    const hookPayload = {
      id,
      slug: nextSlug || undefined,
      title: filteredUpdate?.title ?? initialTitle ?? undefined,
      type: filteredUpdate?.type ?? (body.type || existing.type) ?? "post",
      status: finalStatus,
      authorId: existing.authorId ?? user.id,
    };
    await kernelHooks.doAction("content:after_update", hookPayload, hookCtx);
    if (existing.status !== "publish" && finalStatus === "publish") {
      await kernelHooks.doAction("content:after_publish", hookPayload, hookCtx);
    }

    return c.json({
      success: true,
      message: "Post Updated",
      id,
      slug: nextSlug,
      status: finalStatus,
    });
  } catch (e: any) {
    if (e instanceof HookFilterError || e?.name === "HookFilterError") {
      return c.json({ error: e.message }, 400);
    }
    if (String(e?.message || "").includes("UNIQUE constraint failed")) {
      return c.json(
        { error: "Slug sudah digunakan, ganti judul atau slug." },
        409
      );
    }
    return c.json({ error: e.message }, 500);
  }
});

// 5. DELETE POST (RBAC: Minimal Editor)
postsRouter.delete("/:id", requireMinRole("editor"), async c => {
  const idParam = String(c.req.param("id") || "");
  const db = getDb(c.env.DB);

  try {
    const actor = await resolveVerifiedUser(c);
    const hookCtx = buildPostHookContext(c, actor?.id);

    // SUPPORT BULK DELETE (Dipisahkan koma, dibatasi maksimal 50 ID per request)
    if (idParam.includes(",")) {
      const ids = Array.from(
        new Set(
          idParam
            .split(",")
            .map(i => parseInt(i.trim(), 10))
            .filter(i => Number.isInteger(i) && i > 0)
        )
      );
      if (ids.length > 50) {
        return c.json(
          { error: "Maksimal 50 artikel per permintaan bulk delete." },
          400
        );
      }
      let slugsToPurge: string[] = [];
      let deletedRows: Array<{ id: number; slug: string | null }> = [];
      if (ids.length > 0) {
        const existingRows = await db
          .select({ id: posts.id, slug: posts.slug })
          .from(posts)
          .where(inArray(posts.id, ids))
          .all();
        deletedRows = existingRows || [];
        slugsToPurge = deletedRows.map((r: any) => r.slug).filter(Boolean);
        await db.delete(comments).where(inArray(comments.postId, ids)).run().catch(() => {});
        await db.delete(postTags).where(inArray(postTags.postId, ids)).run().catch(() => {});
        await db.delete(posts).where(inArray(posts.id, ids)).run();
      }
      await purgePostCaches(c.env, slugsToPurge);
      for (const row of deletedRows) {
        await kernelHooks.doAction(
          "content:after_delete",
          { id: row.id, slug: row.slug || undefined, type: "post", actorId: actor?.id },
          hookCtx
        );
      }
      return c.json({ success: true, message: "Bulk Deleted" });
    }

    const id = parseInt(idParam, 10);
    if (isNaN(id)) return c.json({ error: "Invalid ID" }, 400);

    const existing = await db.select({ slug: posts.slug }).from(posts).where(eq(posts.id, id)).get();
    await db.delete(comments).where(eq(comments.postId, id)).run().catch(() => {});
    await db.delete(postTags).where(eq(postTags.postId, id)).run().catch(() => {});
    await db.delete(posts).where(eq(posts.id, id)).run();
    await purgePostCaches(c.env, [existing?.slug]);
    await kernelHooks.doAction(
      "content:after_delete",
      { id, slug: existing?.slug || undefined, type: "post", actorId: actor?.id },
      hookCtx
    );

    return c.json({ success: true, message: "Deleted" });
  } catch (e: any) {
    return c.json({ error: e.message }, 500);
  }
});

// 6. TAXONOMY MANAGEMENT (CATEGORY & TAGS - RBAC: Minimal Editor)
postsRouter.post(
  "/taxonomy/rename-category",
  requireMinRole("editor"),
  async c => {
    try {
      const body = await c.req.json().catch(() => null);
      if (!body || typeof body !== "object") {
        return c.json({ error: "Payload JSON tidak valid" }, 400);
      }
      const oldName = String(body.oldName || "").trim();
      const newName = String(body.newName || "").trim();

      if (!oldName || !newName) {
        return c.json({ error: "Nama kategori lama dan baru wajib diisi" }, 400);
      }

      const db = getDb(c.env.DB);
      await db
        .update(posts)
        .set({ category: newName, updatedAt: new Date().toISOString() })
        .where(eq(posts.category, oldName))
        .run();

      await purgePostCaches(c.env);

      return c.json({
        success: true,
        message: `Kategori berhasil diubah dari '${oldName}' menjadi '${newName}'`,
      });
    } catch (e: any) {
      return c.json({ error: e.message }, 500);
    }
  }
);

postsRouter.post(
  "/taxonomy/delete-category",
  requireMinRole("editor"),
  async c => {
    try {
      const body = await c.req.json().catch(() => null);
      if (!body || typeof body !== "object") {
        return c.json({ error: "Payload JSON tidak valid" }, 400);
      }
      const name = String(body.name || "").trim();

      if (!name || name === "Uncategorized") {
        return c.json(
          { error: "Kategori tidak valid atau tidak bisa dihapus" },
          400
        );
      }

      const db = getDb(c.env.DB);
      await db
        .update(posts)
        .set({ category: "Uncategorized", updatedAt: new Date().toISOString() })
        .where(eq(posts.category, name))
        .run();

      await purgePostCaches(c.env);

      return c.json({
        success: true,
        message: `Kategori '${name}' berhasil dihapus (artikel dialihkan ke Uncategorized)`,
      });
    } catch (e: any) {
      return c.json({ error: e.message }, 500);
    }
  }
);

postsRouter.post("/taxonomy/rename-tag", requireMinRole("editor"), async c => {
  try {
    const body = await c.req.json().catch(() => null);
    if (!body || typeof body !== "object") {
      return c.json({ error: "Payload JSON tidak valid" }, 400);
    }
    const oldTag = String(body.oldTag || body.oldName || "").trim();
    const newTag = String(body.newTag || body.newName || "").trim();

    if (!oldTag || !newTag) {
      return c.json({ error: "Tag lama dan baru wajib diisi" }, 400);
    }

    const db = getDb(c.env.DB);
    const oldSlug = normalizeTagSlug(oldTag);
    const newSlug = normalizeTagSlug(newTag);
    if (oldSlug && newSlug && oldSlug !== newSlug) {
      // Hapus duplikasi sebelum rename agar post yang sudah memiliki newSlug tidak mendapat baris ganda
      await c.env.DB.prepare(
        `DELETE FROM post_tags
         WHERE tag_slug = ?
           AND post_id IN (SELECT post_id FROM post_tags WHERE tag_slug = ?)`
      )
        .bind(oldSlug, newSlug)
        .run()
        .catch(() => {});
      await db
        .update(postTags)
        .set({ tagSlug: newSlug })
        .where(eq(postTags.tagSlug, oldSlug))
        .run()
        .catch(() => {});
    }

    // Bounded query + D1 batch update (cegah unbounded select & N+1 write loop)
    const allPosts = await db
      .select({ id: posts.id, tags: posts.tags })
      .from(posts)
      .limit(500)
      .all();

    const nowIso = new Date().toISOString();
    const batchUpdates: any[] = [];
    for (const p of allPosts) {
      if (!p.tags) continue;
      const tagArr = p.tags.split(",").map((t: string) => t.trim());
      if (tagArr.includes(oldTag)) {
        const updatedArr = tagArr.map((t: string) =>
          t === oldTag ? newTag : t
        );
        const uniqueArr = Array.from(new Set(updatedArr)).filter(Boolean);
        batchUpdates.push(
          db
            .update(posts)
            .set({ tags: uniqueArr.join(","), updatedAt: nowIso })
            .where(eq(posts.id, p.id))
        );
      }
    }

    for (let i = 0; i < batchUpdates.length; i += 50) {
      await db.batch(batchUpdates.slice(i, i + 50) as any);
    }
    await purgePostCaches(c.env);

    return c.json({
      success: true,
      message: `Tag berhasil diperbarui di ${batchUpdates.length} artikel`,
      updatedCount: batchUpdates.length,
    });
  } catch (e: any) {
    return c.json({ error: e.message }, 500);
  }
});

postsRouter.post("/taxonomy/delete-tag", requireMinRole("editor"), async c => {
  try {
    const body = await c.req.json().catch(() => null);
    if (!body || typeof body !== "object") {
      return c.json({ error: "Payload JSON tidak valid" }, 400);
    }
    const tag = String(body.tag || body.name || "").trim();

    if (!tag) {
      return c.json({ error: "Tag wajib diisi" }, 400);
    }

    const db = getDb(c.env.DB);
    const delSlug = normalizeTagSlug(tag);
    if (delSlug) {
      await db
        .delete(postTags)
        .where(eq(postTags.tagSlug, delSlug))
        .run()
        .catch(() => {});
    }

    const allPosts = await db
      .select({ id: posts.id, tags: posts.tags })
      .from(posts)
      .limit(500)
      .all();

    const nowIso = new Date().toISOString();
    const batchUpdates: any[] = [];
    for (const p of allPosts) {
      if (!p.tags) continue;
      const tagArr = p.tags.split(",").map((t: string) => t.trim());
      if (tagArr.includes(tag)) {
        const updatedArr = tagArr.filter((t: string) => t !== tag);
        batchUpdates.push(
          db
            .update(posts)
            .set({ tags: updatedArr.join(","), updatedAt: nowIso })
            .where(eq(posts.id, p.id))
        );
      }
    }

    for (let i = 0; i < batchUpdates.length; i += 50) {
      await db.batch(batchUpdates.slice(i, i + 50) as any);
    }
    await purgePostCaches(c.env);

    return c.json({
      success: true,
      message: `Tag '${tag}' berhasil dihapus dari ${batchUpdates.length} artikel`,
      updatedCount: batchUpdates.length,
    });
  } catch (e: any) {
    return c.json({ error: e.message }, 500);
  }
});

export default postsRouter;

import { Hono } from "hono";
import { eq, desc, and } from "drizzle-orm";
import { getDb } from "@cmsmu/db";
import { comments, users, posts, notifications } from "@cmsmu/db";
import {
  resolveVerifiedUser,
  requireMinRole,
  requireAuthMiddleware,
} from "../../middleware/rbac";
import { invalidatePublicApiCache } from "../public/public-api.router";

const commentsRouter = new Hono<{ Bindings: any }>();

// ================================================================
// STATIC ROUTES FIRST (must be before /:postId or /:id)
// ================================================================

// 1. GET /api/comments/pending - All pending comments for admin/editor (RBAC: Minimal Editor)
commentsRouter.get("/pending", requireMinRole("editor"), async c => {
  try {
    const db = getDb(c.env.DB);
    const results = await db
      .select({
        id: comments.id,
        post_id: comments.postId,
        user_id: comments.userId,
        content: comments.content,
        status: comments.status,
        created_at: comments.createdAt,
        user_name: users.name,
        user_avatar: users.avatar,
        user_role: users.role,
        post_title: posts.title,
      })
      .from(comments)
      .innerJoin(users, eq(comments.userId, users.id))
      .innerJoin(posts, eq(comments.postId, posts.id))
      .where(eq(comments.status, "pending"))
      .orderBy(desc(comments.createdAt))
      .limit(100)
      .all();

    c.header("Cache-Control", "private, no-cache, no-store, must-revalidate");
    return c.json(results || []);
  } catch (e: any) {
    return c.json({ error: e.message }, 500);
  }
});

// 2. GET /api/comments/all - All comments (approved + disabled + pending) for admin/editor (RBAC: Minimal Editor)
commentsRouter.get("/all", requireMinRole("editor"), async c => {
  try {
    const db = getDb(c.env.DB);
    const results = await db
      .select({
        id: comments.id,
        post_id: comments.postId,
        user_id: comments.userId,
        content: comments.content,
        status: comments.status,
        created_at: comments.createdAt,
        user_name: users.name,
        user_avatar: users.avatar,
        user_role: users.role,
        post_title: posts.title,
      })
      .from(comments)
      .innerJoin(users, eq(comments.userId, users.id))
      .innerJoin(posts, eq(comments.postId, posts.id))
      .orderBy(desc(comments.createdAt))
      .limit(100)
      .all();

    c.header("Cache-Control", "private, no-cache, no-store, must-revalidate");
    return c.json(results || []);
  } catch (e: any) {
    return c.json({ error: e.message }, 500);
  }
});

// 3. POST /api/comments - Submit a new comment (Anti-Impersonation: User ID Strictly from Verified JWT)
commentsRouter.post("/", requireAuthMiddleware, async c => {
  try {
    const authUser = await resolveVerifiedUser(c);
    if (!authUser) {
      return c.json({ error: "Autentikasi diperlukan untuk mengirim komentar." }, 401);
    }

    const body = await c.req.json().catch(() => null);
    if (!body || typeof body !== "object") {
      return c.json({ error: "Payload JSON komentar tidak valid." }, 400);
    }
    const postId = Number(body.post_id || body.postId);
    const content = String(body.content || "").trim();

    if (!postId || isNaN(postId)) {
      return c.json({ error: "ID artikel (post_id) wajib valid." }, 400);
    }

    if (!content || content.length < 2) {
      return c.json({ error: "Isi komentar minimal 2 karakter." }, 400);
    }

    if (content.length > 2000) {
      return c.json({ error: "Isi komentar melebihi batas maksimal 2000 karakter." }, 400);
    }

    const db = getDb(c.env.DB);

    // Verifikasi artikel target berstatus publish dan membuka komentar
    const postRecord = await db
      .select({ id: posts.id, title: posts.title, status: posts.status, allowComments: posts.allowComments })
      .from(posts)
      .where(eq(posts.id, postId))
      .get();

    if (!postRecord || postRecord.status !== "publish") {
      return c.json({ error: "Artikel tidak ditemukan atau belum dipublikasikan." }, 404);
    }

    if (postRecord.allowComments !== 1) {
      return c.json({ error: "Kolom komentar telah dinonaktifkan pada artikel ini." }, 403);
    }

    // 🛡️ Anti-Impersonasi: Gunakan selalu identitas JWT yang terverifikasi, bukan body.user_id
    const verifiedUserId = authUser.id;

    await db
      .insert(comments)
      .values({
        postId: postId,
        userId: verifiedUserId,
        content: content,
        status: "pending",
        createdAt: new Date().toISOString(),
      })
      .run();

    try {
      await db
        .insert(notifications)
        .values({
          title: "Komentar Baru",
          message: `${authUser.name || authUser.username} mengirim komentar baru di artikel "${postRecord.title}".`,
          type: "warning",
          link: "comments",
        })
        .run();
    } catch (e) {
      // Ignore notification error
    }

    return c.json({
      success: true,
      message: "Komentar berhasil dikirim dan sedang menunggu moderasi editor.",
    });
  } catch (e: any) {
    return c.json({ error: e.message }, 500);
  }
});

// ================================================================
// DYNAMIC ROUTES WITH STATIC SUFFIX SECOND (RBAC: Minimal Editor)
// ================================================================

// 4. PUT /api/comments/:id/approve (RBAC: Minimal Editor)
commentsRouter.put("/:id/approve", requireMinRole("editor"), async c => {
  const id = Number(c.req.param("id"));
  if (isNaN(id)) return c.json({ error: "Invalid ID" }, 400);

  try {
    const db = getDb(c.env.DB);
    const existing = await db.select({ id: comments.id }).from(comments).where(eq(comments.id, id)).get();
    if (!existing) return c.json({ error: "Komentar tidak ditemukan" }, 404);

    await db
      .update(comments)
      .set({ status: "approved" })
      .where(eq(comments.id, id))
      .run();
    await invalidatePublicApiCache(c.env, "posts:comments:");
    return c.json({ success: true, message: "Komentar disetujui" });
  } catch (e: any) {
    return c.json({ error: e.message }, 500);
  }
});

// 5. PUT /api/comments/:id/disable (RBAC: Minimal Editor)
commentsRouter.put("/:id/disable", requireMinRole("editor"), async c => {
  const id = Number(c.req.param("id"));
  if (isNaN(id)) return c.json({ error: "Invalid ID" }, 400);

  try {
    const db = getDb(c.env.DB);
    const existing = await db.select({ id: comments.id }).from(comments).where(eq(comments.id, id)).get();
    if (!existing) return c.json({ error: "Komentar tidak ditemukan" }, 404);

    await db
      .update(comments)
      .set({ status: "disabled" })
      .where(eq(comments.id, id))
      .run();
    await invalidatePublicApiCache(c.env, "posts:comments:");
    return c.json({ success: true, message: "Komentar dinonaktifkan" });
  } catch (e: any) {
    return c.json({ error: e.message }, 500);
  }
});

// 6. PATCH /api/comments/:id (RBAC: Minimal Editor)
commentsRouter.patch("/:id", requireMinRole("editor"), async c => {
  const id = Number(c.req.param("id"));
  if (isNaN(id)) return c.json({ error: "Invalid ID" }, 400);

  try {
    const body = await c.req.json().catch(() => null);
    const content = body?.content;
    if (!content || String(content).trim() === "") {
      return c.json({ error: "Konten tidak boleh kosong" }, 400);
    }

    const db = getDb(c.env.DB);
    const existing = await db.select({ id: comments.id }).from(comments).where(eq(comments.id, id)).get();
    if (!existing) return c.json({ error: "Komentar tidak ditemukan" }, 404);

    await db
      .update(comments)
      .set({ content: String(content).trim() })
      .where(eq(comments.id, id))
      .run();
    await invalidatePublicApiCache(c.env, "posts:comments:");

    return c.json({ success: true, message: "Komentar diperbarui" });
  } catch (e: any) {
    return c.json({ error: e.message }, 500);
  }
});

// 7. DELETE /api/comments/:id (RBAC: Minimal Editor)
commentsRouter.delete("/:id", requireMinRole("editor"), async c => {
  const id = Number(c.req.param("id"));
  if (isNaN(id)) return c.json({ error: "Invalid ID" }, 400);

  try {
    const db = getDb(c.env.DB);
    const existing = await db.select({ id: comments.id }).from(comments).where(eq(comments.id, id)).get();
    if (!existing) return c.json({ error: "Komentar tidak ditemukan" }, 404);

    await db.delete(comments).where(eq(comments.id, id)).run();
    await invalidatePublicApiCache(c.env, "posts:comments:");
    return c.json({ success: true, message: "Komentar dihapus" });
  } catch (e: any) {
    return c.json({ error: e.message }, 500);
  }
});

// ================================================================
// LAST: Generic post comments (by post ID)
// ================================================================

// 8. GET /api/comments/:postId - Public: approved comments for a post (Guarded by status='publish' & allowComments)
commentsRouter.get("/:postId", async c => {
  const postId = Number(c.req.param("postId"));
  if (isNaN(postId)) return c.json({ error: "Invalid Post ID" }, 400);

  try {
    const db = getDb(c.env.DB);

    // Cek artikel
    const postRecord = await db
      .select({ id: posts.id, status: posts.status, allowComments: posts.allowComments })
      .from(posts)
      .where(eq(posts.id, postId))
      .get();

    if (!postRecord || postRecord.status !== "publish" || postRecord.allowComments !== 1) {
      return c.json([]);
    }

    const results = await db
      .select({
        id: comments.id,
        post_id: comments.postId,
        user_id: comments.userId,
        content: comments.content,
        status: comments.status,
        created_at: comments.createdAt,
        user_name: users.name,
        user_avatar: users.avatar,
        user_role: users.role,
      })
      .from(comments)
      .innerJoin(users, eq(comments.userId, users.id))
      .where(and(eq(comments.postId, postId), eq(comments.status, "approved")))
      .orderBy(desc(comments.createdAt))
      .limit(100)
      .all();

    c.header("Cache-Control", "public, max-age=60, s-maxage=120, stale-while-revalidate=300");
    return c.json(results || []);
  } catch (e: any) {
    return c.json({ error: e.message }, 500);
  }
});

export { commentsRouter };
export default commentsRouter;

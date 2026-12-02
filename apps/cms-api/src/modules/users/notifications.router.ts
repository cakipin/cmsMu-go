import { Hono } from "hono";
import { getDb } from "@cmsmu/db";
import { notifications } from "@cmsmu/db";
import { eq, desc, and, or, isNull } from "drizzle-orm";
import { requireMinRole, resolveVerifiedUser } from "../../middleware/rbac";

type Bindings = {
  DB: D1Database;
};

const notificationsRouter = new Hono<{ Bindings: Bindings }>();

// 🔒 RBAC Guard: Notifikasi redaksi & sistem hanya untuk minimal Editor
notificationsRouter.use("*", requireMinRole("editor"));

// 1. GET ALL UNREAD NOTIFICATIONS (Scoped to own user_id or global system broadcast)
notificationsRouter.get("/", async c => {
  try {
    if (!c.env.DB) return c.json({ success: true, data: [] });
    const authUser = await resolveVerifiedUser(c);
    if (!authUser) return c.json({ error: "Autentikasi diperlukan" }, 401);

    const db = getDb(c.env.DB);
    const results = await db
      .select({
        id: notifications.id,
        title: notifications.title,
        message: notifications.message,
        type: notifications.type,
        link: notifications.link,
        created_at: notifications.createdAt,
      })
      .from(notifications)
      .where(
        and(
          eq(notifications.read, 0),
          or(
            isNull(notifications.userId),
            eq(notifications.userId, authUser.id)
          )
        )
      )
      .orderBy(desc(notifications.createdAt))
      .limit(20);

    return c.json({ success: true, data: results || [] });
  } catch (e: any) {
    return c.json({ success: true, data: [] });
  }
});

// 2. MARK NOTIFICATION AS READ (Scoped: Own notifications; global broadcast only acked by Admin+)
notificationsRouter.post("/read", async c => {
  try {
    const authUser = await resolveVerifiedUser(c);
    if (!authUser) return c.json({ error: "Autentikasi diperlukan" }, 401);

    const body = await c.req.json().catch(() => ({}));
    const db = getDb(c.env.DB);
    const isAdmin = authUser.role === "admin" || authUser.role === "superadmin";
    const ownerScope = isAdmin
      ? or(isNull(notifications.userId), eq(notifications.userId, authUser.id))
      : eq(notifications.userId, authUser.id);

    if (body.id !== undefined && body.id !== null) {
      const targetId = Number(body.id);
      if (!Number.isInteger(targetId) || targetId <= 0) {
        return c.json({ success: false, error: "ID notifikasi tidak valid" }, 400);
      }
      await db
        .update(notifications)
        .set({ read: 1 })
        .where(and(eq(notifications.id, targetId), ownerScope))
        .run();
    } else {
      await db
        .update(notifications)
        .set({ read: 1 })
        .where(ownerScope)
        .run();
    }

    return c.json({ success: true });
  } catch (e: any) {
    return c.json({ success: false, error: e.message }, 500);
  }
});

export default notificationsRouter;

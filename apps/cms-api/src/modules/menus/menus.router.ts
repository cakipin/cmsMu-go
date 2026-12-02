import { Hono } from "hono";
import { eq, asc } from "drizzle-orm";
import { getDb } from "@cmsmu/db";
import { menus } from "@cmsmu/db";
import { requireMinRole } from "../../middleware/rbac";
import { purgePublicHtmlCache } from "../public/helpers";
import { invalidatePublicApiCache } from "../public/public-api.router";

const menusRouter = new Hono<{ Bindings: any }>();

function isSafeMenuUrl(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith("/") || trimmed.startsWith("#")) return true;
  if (/^(https?:|mailto:|tel:)/i.test(trimmed)) return true;
  return false;
}

async function purgeMenuCaches(env: any) {
  await purgePublicHtmlCache(env);
  await invalidatePublicApiCache(env, "meta:menus");
}

// 1. GET ALL MENUS (Public, Bounded Limit)
menusRouter.get("/", async c => {
  try {
    const db = getDb(c.env.DB);
    const results = await db.select().from(menus).orderBy(asc(menus.orderNum)).limit(100);

    const mapped = (results || []).map((m: any) => ({
      id: m.id,
      label: m.label,
      url: m.url,
      order_num: m.orderNum,
      parent_id: m.parentId,
      orderNum: m.orderNum,
      parentId: m.parentId,
    }));

    c.header("Cache-Control", "public, max-age=300, s-maxage=600, stale-while-revalidate=1200");
    return c.json({ success: true, data: mapped });
  } catch (e: any) {
    return c.json({ success: true, data: [] });
  }
});

// 2. ADD / CREATE MENU (RBAC: Minimal Editor)
menusRouter.post("/", requireMinRole("editor"), async c => {
  try {
    const body = await c.req.json().catch(() => null);
    if (!body || typeof body !== "object") {
      return c.json({ success: false, error: "Payload JSON tidak valid" }, 400);
    }
    const label = String(body.label || "").trim().slice(0, 120);
    const url = String(body.url || "").trim().slice(0, 500);
    if (!label || !url) {
      return c.json({ success: false, error: "Label dan URL menu wajib diisi" }, 400);
    }
    if (!isSafeMenuUrl(url)) {
      return c.json(
        { success: false, error: "Protokol URL menu tidak diizinkan (gunakan /, #, https://, http://, mailto:, atau tel:)" },
        400
      );
    }

    const db = getDb(c.env.DB);
    const parentId = body.parent_id || body.parentId || null;
    const orderNum = Number(
      body.order_num !== undefined ? body.order_num : body.orderNum || 0
    );

    const newId = crypto.randomUUID();
    await db
      .insert(menus)
      .values({
        id: newId,
        label,
        url,
        orderNum: isNaN(orderNum) ? 0 : orderNum,
        parentId: parentId ? String(parentId) : null,
      })
      .run();

    await purgeMenuCaches(c.env);
    return c.json({ success: true, id: newId, message: "Menu saved" });
  } catch (e: any) {
    return c.json({ success: false, error: e.message }, 500);
  }
});

// 3. EDIT / UPDATE MENU (RBAC: Minimal Editor)
menusRouter.put("/:id", requireMinRole("editor"), async c => {
  try {
    const id = String(c.req.param("id") || "").trim();
    const body = await c.req.json().catch(() => null);
    if (!body || typeof body !== "object") {
      return c.json({ success: false, error: "Payload JSON tidak valid" }, 400);
    }
    const db = getDb(c.env.DB);

    const targetId = id || String(body.id || "").trim();
    if (!targetId) return c.json({ success: false, error: "Invalid menu ID" }, 400);

    const existing = await db.select().from(menus).where(eq(menus.id, targetId)).get();
    if (!existing) return c.json({ success: false, error: "Menu tidak ditemukan" }, 404);

    const rawParentId =
      body.parent_id !== undefined
        ? body.parent_id
        : body.parentId !== undefined
          ? body.parentId
          : existing.parentId;
    const cleanParentId = rawParentId ? String(rawParentId).trim() : null;
    if (cleanParentId === targetId) {
      return c.json({ success: false, error: "Menu tidak boleh menjadi induk dirinya sendiri" }, 400);
    }
    if (cleanParentId) {
      const allMenus = await db
        .select({ id: menus.id, parentId: menus.parentId })
        .from(menus)
        .limit(200);
      const parentMap = new Map<string, string | null>();
      for (const m of allMenus || []) {
        parentMap.set(String(m.id), m.parentId ? String(m.parentId) : null);
      }
      const visited = new Set<string>([targetId]);
      let cursor: string | null = cleanParentId;
      while (cursor) {
        if (visited.has(cursor)) {
          return c.json(
            { success: false, error: "Hierarki menu tidak valid (terdeteksi siklus induk-anak)" },
            400
          );
        }
        visited.add(cursor);
        cursor = parentMap.get(cursor) ?? null;
      }
    }

    const label = body.label !== undefined ? String(body.label).trim().slice(0, 120) : existing.label;
    const url = body.url !== undefined ? String(body.url).trim().slice(0, 500) : existing.url;
    if (!label || !url) {
      return c.json({ success: false, error: "Label dan URL menu tidak boleh kosong" }, 400);
    }
    if (!isSafeMenuUrl(url)) {
      return c.json(
        { success: false, error: "Protokol URL menu tidak diizinkan (gunakan /, #, https://, http://, mailto:, atau tel:)" },
        400
      );
    }

    const orderNum = Number(
      body.order_num !== undefined
        ? body.order_num
        : body.orderNum !== undefined
          ? body.orderNum
          : existing.orderNum || 0
    );

    await db
      .update(menus)
      .set({
        label,
        url,
        orderNum: isNaN(orderNum) ? 0 : orderNum,
        parentId: cleanParentId,
      })
      .where(eq(menus.id, targetId))
      .run();

    await purgeMenuCaches(c.env);
    return c.json({ success: true, message: "Menu updated" });
  } catch (e: any) {
    return c.json({ success: false, error: e.message }, 500);
  }
});

// 4. DELETE MENU (RBAC: Minimal Editor — Promosikan sub-menu anak ke root agar tidak hilang permanen)
menusRouter.delete("/:id", requireMinRole("editor"), async c => {
  const id = String(c.req.param("id") || "").trim();
  if (!id) return c.json({ success: false, error: "Invalid menu ID" }, 400);
  try {
    const db = getDb(c.env.DB);
    const existing = await db.select({ id: menus.id }).from(menus).where(eq(menus.id, id)).get();
    if (!existing) return c.json({ success: false, error: "Menu tidak ditemukan" }, 404);

    // Reparent semua sub-menu anak ke top-level (parentId = null) sebelum menghapus induknya
    await db.update(menus).set({ parentId: null }).where(eq(menus.parentId, id)).run();
    await db.delete(menus).where(eq(menus.id, id)).run();
    await purgeMenuCaches(c.env);
    return c.json({ success: true, message: "Menu deleted" });
  } catch (e: any) {
    return c.json({ success: false, error: e.message }, 500);
  }
});

export default menusRouter;

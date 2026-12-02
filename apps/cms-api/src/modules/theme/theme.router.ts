import { Hono } from "hono";
import { availableThemes } from "../../themes/registry";
import { getDb } from "@cmsmu/db";
import { themes } from "@cmsmu/db";
import { eq } from "drizzle-orm";
import {
  invalidateActiveThemeCache,
  purgePublicHtmlCache,
} from "../public/helpers";
import { requireMinRole } from "../../middleware/rbac";

const theme = new Hono<{ Bindings: any }>();

function buildThemePreviewDataUri(name: string): string {
  const safeLabel = String(name || "Theme")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .slice(0, 40);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="400" viewBox="0 0 600 400"><rect width="600" height="400" fill="#1e293b"/><rect x="24" y="24" width="552" height="48" rx="8" fill="#0f172a"/><circle cx="48" cy="48" r="7" fill="#ef4444"/><circle cx="70" cy="48" r="7" fill="#f59e0b"/><circle cx="92" cy="48" r="7" fill="#10b981"/><text x="300" y="220" text-anchor="middle" fill="#f8fafc" font-family="system-ui,sans-serif" font-size="28" font-weight="700">${safeLabel}</text></svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

// GET: List Themes (Auto-reconcile with discovered themes in codebase - RBAC: Minimal Editor)
theme.get("/", requireMinRole("editor"), async c => {
  try {
    const db = getDb(c.env.DB);
    let dbThemes = await db
      .select({ id: themes.id, active: themes.active })
      .from(themes)
      .limit(100);

    // Auto-reconcile: Daftarkan tema baru yang ada di kode ke database D1 secara idempotent
    const missingThemes = availableThemes.filter(
      t => !dbThemes?.some((d: any) => d.id === t.id)
    );

    if (missingThemes.length > 0) {
      const hasActive = dbThemes?.some((d: any) => d.active === 1);
      for (const t of missingThemes) {
        try {
          const shouldBeDefaultActive = t.id === "default" && !hasActive;
          await db
            .insert(themes)
            .values({
              id: t.id,
              name: t.name,
              description: t.description || "",
              author: t.author || "",
              version: t.version || "",
              active: shouldBeDefaultActive ? 1 : 0,
            })
            .run();
        } catch (insertErr) {
          // Ignore if already inserted concurrently
        }
      }

      dbThemes = await db
        .select({ id: themes.id, active: themes.active })
        .from(themes)
        .limit(100);
    }

    let data = availableThemes.map(t => {
      const dbEntry = dbThemes?.find((d: any) => d.id === t.id);
      return {
        ...t,
        active: dbEntry ? dbEntry.active === 1 : false,
        deleted: dbEntry ? dbEntry.active === -1 : false,
        thumbnail: buildThemePreviewDataUri(t.name),
      };
    });

    data = data.filter(t => !t.deleted);

    c.header("Cache-Control", "private, no-cache, no-store, must-revalidate");
    return c.json({ success: true, data });
  } catch (e: any) {
    return c.json({ success: false, error: e.message }, 500);
  }
});

// POST: Activate Theme (RBAC: Minimal Admin — Validasi tema sebelum deaktivasi massal)
theme.post("/activate", requireMinRole("admin"), async c => {
  try {
    const body = await c.req.json().catch(() => null);
    if (!body || typeof body !== "object") {
      return c.json({ success: false, message: "Payload JSON tidak valid" }, 400);
    }
    const targetId = String(body.theme_id || body.themeId || "").trim();

    if (!targetId)
      return c.json({ success: false, message: "ID Tema kosong" }, 400);

    const db = getDb(c.env.DB);

    // 1. Validasi keberadaan tema target TERLEBIH DAHULU sebelum menonaktifkan tema aktif
    const exists = await db
      .select({ id: themes.id })
      .from(themes)
      .where(eq(themes.id, targetId))
      .get();
    const registryInfo = availableThemes.find(t => t.id === targetId);

    if (!exists && !registryInfo) {
      return c.json(
        { success: false, message: "Tema tidak ditemukan di registry" },
        404
      );
    }

    // 2. Matikan semua tema dulu (Set active = 0) lalu aktifkan target
    await db.update(themes).set({ active: 0 }).run();

    if (!exists && registryInfo) {
      await db
        .insert(themes)
        .values({
          id: registryInfo.id,
          name: registryInfo.name,
          description: registryInfo.description || "",
          author: registryInfo.author || "",
          version: registryInfo.version || "",
          active: 1,
        })
        .run();
    } else {
      await db
        .update(themes)
        .set({ active: 1 })
        .where(eq(themes.id, targetId))
        .run();
    }

    // Invalidate in-memory theme cache & KV HTML Cache Epoch so new theme renders immediately
    invalidateActiveThemeCache();
    await purgePublicHtmlCache(c.env);

    return c.json({ success: true, message: "Tema Berhasil Diaktifkan!" });
  } catch (e: any) {
    console.error(e);
    return c.json({ success: false, error: e.message }, 500);
  }
});

// DELETE: Delete Theme (RBAC: Minimal Admin)
theme.delete("/:id", requireMinRole("admin"), async c => {
  try {
    const id = String(c.req.param("id") || "").trim();
    if (!id) return c.json({ success: false, message: "Invalid theme ID" }, 400);
    const db = getDb(c.env.DB);

    // Check if theme is active
    const activeCheck = await db
      .select({ active: themes.active })
      .from(themes)
      .where(eq(themes.id, id))
      .get();
    if (activeCheck && activeCheck.active === 1) {
      return c.json(
        {
          success: false,
          message: "Tidak bisa menghapus tema yang sedang aktif",
        },
        400
      );
    }

    // Insert or replace with active = -1 (soft delete)
    const info = availableThemes.find(t => t.id === id);
    if (info) {
      await db.delete(themes).where(eq(themes.id, id)).run();
      await db
        .insert(themes)
        .values({
          id: info.id,
          name: info.name,
          description: info.description || "",
          author: info.author || "",
          version: info.version || "",
          active: -1,
        })
        .run();
    }

    return c.json({ success: true, message: "Tema berhasil dihapus" });
  } catch (e: any) {
    return c.json({ success: false, error: e.message }, 500);
  }
});

export default theme;

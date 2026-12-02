import { Hono } from "hono";
import { getDb } from "@cmsmu/db";
import { plugins as pluginsTable } from "@cmsmu/db";
import { eq } from "drizzle-orm";
import { availablePlugins, invalidatePluginCache } from "../../plugins";
import { requireMinRole } from "../../middleware/rbac";
import { assertSafeWebhookTargetUrl } from "@cmsmu/core";

const plugins = new Hono<{ Bindings: any }>();

const systemPlugins = [
  {
    id: "sso-muhammadiyah",
    name: "Single Sign-On (Muhammadiyah ID SSO)",
    description:
      "Integrasi autentikasi identitas digital terpadu warga persyarikatan berbasis OAuth 2.0 Muhammadiyah ID.",
    author: "Majelis Pustaka dan Informasi",
    version: "1.2.0",
    active: 0,
  },
  {
    id: "ota",
    name: "Over-The-Air Update Engine (OTA)",
    description:
      "Modul distribusi pembaruan sistem, manifest rilis, dan push update ke seluruh instance pengguna CMSMu tanpa downtime.",
    author: "CMSMu Core Team",
    version: "1.0.0",
    active: 0,
  },
];

// GET: Read-Only Active Status Map (RBAC: Minimal Author agar sidebar Editor/Author akurat tanpa 403)
plugins.get("/status", requireMinRole("author"), async c => {
  try {
    const db = getDb(c.env.DB);
    const rows = await db
      .select({ id: pluginsTable.id, active: pluginsTable.active })
      .from(pluginsTable)
      .limit(100);
    c.header("Cache-Control", "private, no-cache, no-store, must-revalidate");
    return c.json({
      success: true,
      data: (rows || []).map((r: any) => ({
        id: r.id,
        active: Number(r.active) === 1 ? 1 : 0,
      })),
    });
  } catch (e: any) {
    return c.json({ success: false, error: e.message }, 500);
  }
});

// GET: List Plugins (RBAC: Minimal Admin)
plugins.get("/", requireMinRole("admin"), async c => {
  try {
    const db = getDb(c.env.DB);
    let results = await db.select().from(pluginsTable).limit(100);

    // Gabungkan plugin sistem dengan plugin yang terdeteksi otomatis dari kode
    // Opt-in ketat: hanya content-plugin (Core CMS Publishing) yang default active=1
    const allDiscovered = [
      ...systemPlugins,
      ...availablePlugins.map(p => ({
        id: p.id,
        name: p.name,
        description: p.description || "",
        author: p.author || "CMSMu Core Team",
        version: p.version || "1.0.0",
        active: p.id === "content-plugin" ? 1 : 0,
      })),
    ];

    // Auto-reconcile: daftarkan plugin baru ke D1 jika belum tercatat di tabel
    const missing = allDiscovered.filter(
      p => !results?.some((r: any) => r.id === p.id)
    );

    if (missing.length > 0) {
      for (const p of missing) {
        try {
          await db
            .insert(pluginsTable)
            .values({
              id: p.id,
              name: p.name,
              description: p.description,
              author: p.author,
              version: p.version,
              active: p.active ?? 0,
            })
            .run();
        } catch (insertErr) {
          // Ignore if concurrently inserted
        }
      }
      results = await db.select().from(pluginsTable).limit(100);
    }

    c.header("Cache-Control", "private, no-cache, no-store, must-revalidate");
    return c.json({ success: true, data: results || [] });
  } catch (e: any) {
    return c.json({ success: false, error: e.message }, 500);
  }
});

// POST: Toggle Plugin Status (Activate/Deactivate - RBAC: Minimal Admin)
plugins.post("/toggle", requireMinRole("admin"), async c => {
  try {
    const body = await c.req.json().catch(() => null);
    if (!body || typeof body !== "object") {
      return c.json({ success: false, message: "Payload JSON tidak valid" }, 400);
    }
    const targetId = String(body.plugin_id || body.pluginId || body.id || "").trim();
    const active = body.active ? 1 : 0;

    if (!targetId)
      return c.json({ success: false, message: "ID Plugin kosong" }, 400);

    const db = getDb(c.env.DB);
    const existing = await db
      .select({ id: pluginsTable.id })
      .from(pluginsTable)
      .where(eq(pluginsTable.id, targetId))
      .get();
    if (!existing) {
      return c.json({ success: false, message: `Plugin '${targetId}' tidak ditemukan` }, 404);
    }

    const result = await db
      .update(pluginsTable)
      .set({ active })
      .where(eq(pluginsTable.id, targetId))
      .run();

    invalidatePluginCache();

    if (result.success) {
      return c.json({
        success: true,
        message: `Plugin ${active ? "berhasil diaktifkan" : "berhasil dinonaktifkan"}!`,
      });
    }

    return c.json(
      { success: false, message: "Gagal mengupdate status plugin" },
      400
    );
  } catch (e: any) {
    console.error(e);
    return c.json({ success: false, error: e.message }, 500);
  }
});

// POST: Toggle with param :id (RBAC: Minimal Admin)
plugins.post("/toggle/:id", requireMinRole("admin"), async c => {
  try {
    const targetId = String(c.req.param("id") || "").trim();
    if (!targetId) return c.json({ success: false, error: "Invalid plugin ID" }, 400);
    const body = await c.req.json().catch(() => ({}));
    const active = body.active !== undefined ? (body.active ? 1 : 0) : 1;

    const db = getDb(c.env.DB);
    const existing = await db
      .select({ id: pluginsTable.id })
      .from(pluginsTable)
      .where(eq(pluginsTable.id, targetId))
      .get();
    if (!existing) {
      return c.json({ success: false, message: `Plugin '${targetId}' tidak ditemukan` }, 404);
    }

    const result = await db
      .update(pluginsTable)
      .set({ active })
      .where(eq(pluginsTable.id, targetId))
      .run();

    invalidatePluginCache();

    if (result.success) {
      return c.json({
        success: true,
        message: `Plugin ${active ? "berhasil diaktifkan" : "berhasil dinonaktifkan"}!`,
      });
    }
    return c.json(
      { success: false, message: "Gagal mengupdate status plugin" },
      400
    );
  } catch (e: any) {
    return c.json({ success: false, error: e.message }, 500);
  }
});

// POST: Upload or Import Plugin (RBAC: Minimal Admin + SSRF Guard)
plugins.post("/upload", requireMinRole("admin"), async c => {
  try {
    const contentType = c.req.header("content-type") || "";
    let pluginData: {
      id: string;
      name: string;
      description?: string;
      author?: string;
      version?: string;
      active?: number;
    } | null = null;

    if (contentType.includes("multipart/form-data")) {
      const formData = await c.req.formData();
      const file = formData.get("file") as File | null;
      const manifestField = formData.get("manifest") as string | null;

      if (manifestField) {
        try {
          pluginData = JSON.parse(manifestField);
        } catch (_) {}
      }

      if (!pluginData && file) {
        const fileName = file.name.toLowerCase();
        if (fileName.endsWith(".json")) {
          const text = await file.text();
          pluginData = JSON.parse(text);
        } else if (fileName.endsWith(".zip")) {
          return c.json(
            {
              success: false,
              error:
                "Cloudflare Workers tidak mengeksekusi berkas .zip secara dinamis di runtime. Pasang plugin melalui repositori / CLI (`pnpm cmsmu ext:create`) lalu deploy ulang, atau unggah manifest .json yang sesuai plugin terpasang.",
            },
            422
          );
        }
      }
    } else {
      const body = await c.req.json().catch(() => ({}));
      if (body.url_source) {
        // 🛡️ SSRF Guard: Validasi target URL agar tidak menarget loopback atau private subnet
        assertSafeWebhookTargetUrl(body.url_source);

        const fetchRes = await fetch(body.url_source, {
          redirect: "error",
          signal: AbortSignal.timeout(5000),
        });
        if (!fetchRes.ok) {
          return c.json(
            {
              success: false,
              error: `Gagal mengunduh manifest dari URL (HTTP ${fetchRes.status})`,
            },
            400
          );
        }
        pluginData = await fetchRes.json();
      } else {
        pluginData = body;
      }
    }

    if (!pluginData || !pluginData.id || !pluginData.name) {
      return c.json(
        {
          success: false,
          error:
            'Manifest plugin tidak valid. Atribut "id" dan "name" wajib diisi.',
        },
        400
      );
    }

    const cleanId = String(pluginData.id)
      .toLowerCase()
      .replace(/[^a-z0-9_-]/g, "-");
    const db = getDb(c.env.DB);

    const existingList = await db
      .select()
      .from(pluginsTable)
      .where(eq(pluginsTable.id, cleanId))
      .limit(1);
    if (existingList && existingList.length > 0) {
      await db
        .update(pluginsTable)
        .set({
          name: pluginData.name,
          description: pluginData.description || "",
          author: pluginData.author || "CMSMu Contributor",
          version: pluginData.version || "1.0.0",
          active:
            pluginData.active !== undefined ? (pluginData.active ? 1 : 0) : 1,
        })
        .where(eq(pluginsTable.id, cleanId))
        .run();
    } else {
      await db
        .insert(pluginsTable)
        .values({
          id: cleanId,
          name: pluginData.name,
          description: pluginData.description || "",
          author: pluginData.author || "CMSMu Contributor",
          version: pluginData.version || "1.0.0",
          active:
            pluginData.active !== undefined ? (pluginData.active ? 1 : 0) : 1,
        })
        .run();
    }

    invalidatePluginCache();

    return c.json({
      success: true,
      message: `Plugin "${pluginData.name}" berhasil diinstal dan diintegrasikan ke sistem!`,
      data: {
        id: cleanId,
        name: pluginData.name,
        version: pluginData.version || "1.0.0",
      },
    });
  } catch (e: any) {
    return c.json(
      { success: false, error: e.message || "Gagal memproses unggah plugin" },
      500
    );
  }
});

// POST: Add / Register new plugin (RBAC: Minimal Admin)
plugins.post("/", requireMinRole("admin"), async c => {
  try {
    const body = await c.req.json().catch(() => null);
    if (!body || !body.id || !body.name) {
      return c.json(
        { success: false, error: "ID dan Nama Plugin wajib diisi" },
        400
      );
    }
    const db = getDb(c.env.DB);
    await db
      .insert(pluginsTable)
      .values({
        id: String(body.id)
          .toLowerCase()
          .replace(/[^a-z0-9_-]/g, "-"),
        name: body.name,
        description: body.description || "",
        author: body.author || "CMSMu Contributor",
        version: body.version || "1.0.0",
        active: body.active ? 1 : 0,
      })
      .run();

    invalidatePluginCache();

    return c.json({
      success: true,
      message: "Plugin baru berhasil didaftarkan",
    });
  } catch (e: any) {
    return c.json({ success: false, error: e.message }, 500);
  }
});

// DELETE: Delete Plugin (RBAC: Minimal Admin)
plugins.delete("/:id", requireMinRole("admin"), async c => {
  try {
    const id = String(c.req.param("id") || "").trim();
    if (!id) return c.json({ success: false, error: "Invalid plugin ID" }, 400);
    if (id === "ota" || id === "content-plugin") {
      return c.json(
        {
          success: false,
          message: `Plugin '${id}' adalah komponen inti sistem CMSMu dan tidak dapat dihapus.`,
        },
        403
      );
    }
    const db = getDb(c.env.DB);
    const existing = await db
      .select({ id: pluginsTable.id })
      .from(pluginsTable)
      .where(eq(pluginsTable.id, id))
      .get();
    if (!existing) {
      return c.json({ success: false, message: `Plugin '${id}' tidak ditemukan` }, 404);
    }
    await db.delete(pluginsTable).where(eq(pluginsTable.id, id)).run();

    invalidatePluginCache();

    return c.json({
      success: true,
      message: "Plugin berhasil dihapus dari sistem",
    });
  } catch (e: any) {
    return c.json({ success: false, error: e.message }, 500);
  }
});

export default plugins;

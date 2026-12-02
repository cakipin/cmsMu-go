import { Hono } from "hono";
import type { Bindings } from "../../types";
import { requireMinRole } from "../../middleware/rbac";
import { getDb } from "@cmsmu/db";
import { settings as settingsTable } from "@cmsmu/db";
import {
  clearGlobalDataCache,
  purgePublicHtmlCache,
  getPublicKv,
} from "../public/helpers";
import { invalidatePublicApiCache } from "../public/public-api.router";
import { clearSearchRamCache } from "../public/routes/search.router";
import { invalidatePluginCache, isPluginActive } from "../../plugins";

const settings = new Hono<{ Bindings: Bindings }>();

// 1. GET ALL SETTINGS (Endpoint Publik: Teredaksi Ketat dari Segala Kunci Rahasia, Bounded)
settings.get("/", async c => {
  try {
    const db = getDb(c.env.DB);
    const results = await db.select().from(settingsTable).limit(200);

    // Hanya redaksi kredensial & konfigurasi internal sensitif (biarkan sso_client_id publik OAuth 2.0 tetap terbaca oleh tombol SSO login)
    const sensitivePattern =
      /(secret|token|password|private_key|api_key|webhook|cf_api|sso_client_secret|deploy_hook|access_key|admin_email|ga_client|ga_private|ga4_|extensions_registry)/i;
    const data: Record<string, string> = {};

    if (results) {
      results.forEach((row: any) => {
        if (row.key && !sensitivePattern.test(row.key)) {
          data[row.key] = row.value;
        }
      });
    }

    // Sertakan status aktif addon SSO (fail-closed) agar halaman login otomatis menyembunyikan tombol SSO saat nonaktif
    const ssoActive = await isPluginActive(c.env.DB, "sso-muhammadiyah");
    data.sso_plugin_active = ssoActive ? "true" : "false";

    c.header("Cache-Control", "public, max-age=120, s-maxage=300, stale-while-revalidate=600");
    return c.json({ success: true, data });
  } catch (e: any) {
    console.error("GET Settings Error:", e);
    return c.json({ error: e.message }, 500);
  }
});

// 2. GET ALL SETTINGS (RBAC: Minimal Admin — Mengembalikan seluruh settings termasuk konfigurasi rahasia)
settings.get("/admin", requireMinRole("admin"), async c => {
  try {
    const db = getDb(c.env.DB);
    const results = await db.select().from(settingsTable).limit(200);

    const data: Record<string, string> = {};
    if (results) {
      results.forEach((row: any) => {
        data[row.key] = row.value;
      });
    }

    c.header("Cache-Control", "private, no-cache, no-store, must-revalidate");
    return c.json({ success: true, data });
  } catch (e: any) {
    console.error("GET Settings Admin Error:", e);
    return c.json({ error: e.message }, 500);
  }
});

// 3. SAVE SETTINGS (RBAC: Minimal Admin)
settings.post("/", requireMinRole("admin"), async c => {
  try {
    const body = await c.req.json().catch(() => null);
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return c.json({ error: "Payload JSON settings tidak valid" }, 400);
    }

    const db = getDb(c.env.DB);
    const batchData: { key: string; value: string }[] = [];

    for (const key in body) {
      let val = body[key];
      if (typeof val !== "string") {
        val = JSON.stringify(val);
      }
      batchData.push({ key, value: val });
    }

    if (batchData.length > 0) {
      const statements = batchData.map(item =>
        db
          .insert(settingsTable)
          .values(item)
          .onConflictDoUpdate({
            target: settingsTable.key,
            set: { value: item.value },
          })
      );
      await db.batch(statements as any);
    }

    // Bersihkan Global Data Cache & HTML KV Cache Epoch saat settings diperbarui
    await purgePublicHtmlCache(c.env);
    clearSearchRamCache();
    await invalidatePublicApiCache(c.env, "meta:settings");

    return c.json({ success: true, message: "Settings saved" });
  } catch (e: any) {
    console.error("SAVE Settings Error:", e);
    return c.json({ error: e.message }, 500);
  }
});

// 4. PURGE CACHE (RBAC: Minimal Admin — Anti-50-Subrequest Crash via Epoch Bump)
settings.post("/purge-cache", requireMinRole("admin"), async c => {
  try {
    let clearedCount = 0;
    const kv = getPublicKv(c.env);

    // 1. O(1) Global HTML Cache Invalidation via Epoch Bump + Global Data & Theme RAM Reset
    const nextEpoch = await purgePublicHtmlCache(c.env);
    clearSearchRamCache();
    invalidatePluginCache();
    await invalidatePublicApiCache(c.env);

    // 2. Bounded Cleanup untuk legacy KV HTML keys (maksimal 25 delete agar tidak menabrak batas 50 subrequest Worker)
    if (kv && typeof kv.list === "function") {
      try {
        const listResult: any = await kv.list({ prefix: "cmsmu:html:", limit: 30 });
        const keysToDelete = (listResult?.keys || [])
          .map((k: any) => k?.name)
          .filter((name: string) => name && name !== "cmsmu:html:epoch")
          .slice(0, 25);
        if (keysToDelete.length > 0) {
          await Promise.allSettled(
            keysToDelete.map((name: string) => kv.delete(name).catch(() => {}))
          );
          clearedCount = keysToDelete.length;
        }
      } catch (listErr) {
        console.warn("[Purge Cache KV list warning]:", listErr);
      }
    }

    await clearGlobalDataCache(kv);

    return c.json({
      success: true,
      message: `Seluruh cache HTML & sistem berhasil dibersihkan (epoch=${nextEpoch}, ${clearedCount} entri KV lama dihapus).`,
      cleared: clearedCount,
      epoch: nextEpoch,
    });
  } catch (e: any) {
    console.error("Purge Cache Error:", e);
    return c.json({ success: false, error: e.message }, 500);
  }
});

export default settings;

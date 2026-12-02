/**
 * 📊 ANALYTICS PLUGIN ROUTER (/api/plugins/analytics/*)
 * Mengelola endpoint konfigurasi kredensial Google Analytics 4 dan Cloudflare Analytics
 * Otoritas: @expert-developer & @security-auditor
 */

import { Hono } from "hono";
import type { Bindings } from "../../types";
import statsRouter, { clearStatsMemoryCaches } from "../../modules/stats/stats.router";
import { requireMinRole } from "../../middleware/rbac";

export const analyticsPluginRouter = new Hono<{
  Bindings: Bindings;
}>();

const MASK_PLACEHOLDER = "••••••••••••••••";

/**
 * 1. GET /api/plugins/analytics/settings (RBAC: Admin)
 * Mengambil status dan kredensial aktif dengan masking kunci rahasia
 */
analyticsPluginRouter.get("/settings", requireMinRole("admin"), async c => {
  const env = c.env as any;
  let ga4PropertyId = env.GA4_PROPERTY_ID || "";
  let gaClientEmail = env.GA_CLIENT_EMAIL || env.GOOGLE_CLIENT_EMAIL || "";
  let hasGaPrivateKey = Boolean(env.GA_PRIVATE_KEY || env.GOOGLE_PRIVATE_KEY);

  let cfApiToken = env.CLOUDFLARE_API_TOKEN || "";
  let cfZoneId = env.CLOUDFLARE_ZONE_ID || "";
  let cfAccountId = env.CLOUDFLARE_ACCOUNT_ID || "";
  let hasCfApiToken = Boolean(cfApiToken);

  try {
    const { results } = await env.DB.prepare(
      `SELECT key, value FROM options WHERE key IN (
        'ga4_property_id', 'ga_client_email', 'ga_private_key',
        'cf_api_token', 'cf_zone_id', 'cf_account_id'
      )`
    ).all();

    for (const r of (results || []) as any[]) {
      if (r.key === "ga4_property_id" && r.value) ga4PropertyId = r.value;
      if (r.key === "ga_client_email" && r.value) gaClientEmail = r.value;
      if (r.key === "ga_private_key" && r.value) hasGaPrivateKey = true;
      if (r.key === "cf_api_token" && r.value) hasCfApiToken = true;
      if (r.key === "cf_zone_id" && r.value) cfZoneId = r.value;
      if (r.key === "cf_account_id" && r.value) cfAccountId = r.value;
    }
  } catch (err: any) {
    console.warn("[Analytics Plugin] Gagal membaca options:", err.message);
  }

  return c.json({
    success: true,
    data: {
      ga4_property_id: ga4PropertyId,
      ga_client_email: gaClientEmail,
      has_ga_private_key: hasGaPrivateKey,
      ga_private_key_masked: hasGaPrivateKey ? MASK_PLACEHOLDER : "",
      cf_zone_id: cfZoneId,
      cf_account_id: cfAccountId,
      has_cf_api_token: hasCfApiToken,
      cf_api_token_masked: hasCfApiToken ? MASK_PLACEHOLDER : "",
    },
  });
});

/**
 * 2. POST /api/plugins/analytics/settings (RBAC: Admin)
 * Menyimpan atau memperbarui kredensial ke tabel options
 */
analyticsPluginRouter.post("/settings", requireMinRole("admin"), async c => {
  const env = c.env as any;
  const user = c.get("user" as any);

  // Pastikan hak akses admin / superadmin
  if (user && user.role !== "admin" && user.role !== "superadmin") {
    return c.json({ success: false, error: "Akses ditolak. Hanya admin yang diizinkan." }, 403);
  }

  try {
    const body = await c.req.json().catch(() => null);
    if (!body || typeof body !== "object") {
      return c.json({ success: false, error: "Payload JSON tidak valid" }, 400);
    }
    const upsertStmt = env.DB.prepare(
      `INSERT INTO options (key, value) VALUES (?, ?) 
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`
    );

    const updates: Promise<any>[] = [];

    // GA4 Property ID
    if (body.ga4_property_id !== undefined) {
      updates.push(upsertStmt.bind("ga4_property_id", String(body.ga4_property_id).trim()).run());
    }

    // GA Client Email
    if (body.ga_client_email !== undefined) {
      updates.push(upsertStmt.bind("ga_client_email", String(body.ga_client_email).trim()).run());
    }

    // GA Private Key (Hanya simpan jika diisi dan bukan placeholder)
    if (body.ga_private_key && body.ga_private_key !== MASK_PLACEHOLDER) {
      let rawKey = String(body.ga_private_key).trim();
      // Unescape newline jika dimasukkan sebagai literal \n
      if (rawKey.includes("\\n") && !rawKey.includes("\n")) {
        rawKey = rawKey.replace(/\\n/g, "\n");
      }
      updates.push(upsertStmt.bind("ga_private_key", rawKey).run());
    }

    // Cloudflare API Token
    if (body.cf_api_token && body.cf_api_token !== MASK_PLACEHOLDER) {
      updates.push(upsertStmt.bind("cf_api_token", String(body.cf_api_token).trim()).run());
    }

    // Cloudflare Zone ID
    if (body.cf_zone_id !== undefined) {
      updates.push(upsertStmt.bind("cf_zone_id", String(body.cf_zone_id).trim()).run());
    }

    // Cloudflare Account ID
    if (body.cf_account_id !== undefined) {
      updates.push(upsertStmt.bind("cf_account_id", String(body.cf_account_id).trim()).run());
    }

    await Promise.all(updates);

    // Bersihkan RAM & KV cache agar kredensial & data baru langsung aktif seketika
    clearStatsMemoryCaches();
    const kv = env.CACHE || env.cmsmu_cache || env.SESSION;
    if (kv && typeof kv.delete === "function") {
      await Promise.allSettled([
        kv.delete("cmsmu:stats:ga4"),
        kv.delete("cmsmu:stats:cloudflare"),
        kv.delete("cmsmu:stats:history"),
        kv.delete("cmsmu:stats:history:ga4"),
        kv.delete("cmsmu:stats:realtime"),
      ]);
    }

    return c.json({
      success: true,
      message: "Pengaturan API Google Analytics & Cloudflare berhasil disimpan.",
    });
  } catch (err: any) {
    console.error("[Analytics Plugin] Gagal menyimpan pengaturan:", err.message);
    return c.json(
      {
        success: false,
        error: err.message || "Gagal menyimpan pengaturan analitik",
      },
      500
    );
  }
});

export const analyticsRouter = statsRouter;
export default analyticsPluginRouter;

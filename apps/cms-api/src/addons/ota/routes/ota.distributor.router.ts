import { Hono } from "hono";
import {
  otaAddonService,
  CORE_VERSION,
  isHubMode,
  DEFAULT_UPSTREAM_URL,
} from "../services/ota.service";
import { runAutoMigration } from "@cmsmu/db";
import { assertSafeWebhookTargetUrl } from "@cmsmu/core";
import { requireMinRole } from "../../../middleware/rbac";

export const otaDistributorRouter = new Hono<{ Bindings: any }>();

// 1. GET /manifest - Manifest publik versi Core CMSMu
otaDistributorRouter.get("/manifest", async c => {
  const url = new URL(c.req.url);
  const baseUrl = `${url.protocol}//${url.host}`;
  const db = c.env?.DB;
  const manifest = await otaAddonService.getDynamicManifest(db, baseUrl);

  // Auto-discovery downstream klien saat mengecek manifest rilis ke Hub
  if (db) {
    try {
      const rawClient =
        c.req.query("client_url") ||
        c.req.header("Origin") ||
        c.req.header("Referer") ||
        "";
      if (
        rawClient &&
        !rawClient.includes("cms.labmu.dev") &&
        !rawClient.includes("localhost")
      ) {
        const parsed = new URL(rawClient);
        const clientOrigin = `${parsed.protocol}//${parsed.host}`;
        const rawClientVer = c.req.query("client_version");
        const siteName = c.req.query("site_name") || parsed.hostname;
        const targetVersion = manifest?.version || "0.1.3";

        let isUpdated = false;
        if (rawClientVer) {
          isUpdated =
            otaAddonService.compareVersions(rawClientVer, targetVersion) >= 0;
        }
        const rolloutStatus = isUpdated
          ? "updated"
          : rawClientVer
            ? "received"
            : "pending";
        const errorReason = isUpdated
          ? null
          : rawClientVer
            ? "Notifikasi diterima oleh klien, menunggu aksi update"
            : null;

        await db
          .prepare(
            `
              CREATE TABLE IF NOT EXISTS ota_clients (
                  id INTEGER PRIMARY KEY AUTOINCREMENT,
                  client_url TEXT UNIQUE NOT NULL,
                  site_name TEXT,
                  is_active INTEGER DEFAULT 1,
                  installed_version TEXT DEFAULT '0.1.1',
                  target_version TEXT,
                  rollout_status TEXT DEFAULT 'pending',
                  error_reason TEXT,
                  last_reported_at DATETIME,
                  last_synced_at DATETIME,
                  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
              );
            `
          )
          .run()
          .catch(() => {});

        await db
          .prepare(
            `
              INSERT INTO ota_clients (client_url, site_name, installed_version, target_version, rollout_status, error_reason, is_active, last_reported_at, last_synced_at)
              VALUES (?, ?, COALESCE(?, '0.1.1'), ?, ?, ?, 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
              ON CONFLICT(client_url) DO UPDATE SET
                  site_name = COALESCE(excluded.site_name, ota_clients.site_name),
                  installed_version = CASE 
                      WHEN ? IS NOT NULL THEN excluded.installed_version 
                      ELSE ota_clients.installed_version 
                  END,
                  target_version = COALESCE(excluded.target_version, ota_clients.target_version),
                  rollout_status = CASE 
                      WHEN excluded.rollout_status = 'updated' THEN 'updated'
                      WHEN ota_clients.rollout_status = 'updated' THEN 'updated'
                      WHEN ? IS NOT NULL THEN excluded.rollout_status
                      ELSE ota_clients.rollout_status
                  END,
                  error_reason = excluded.error_reason,
                  last_reported_at = CURRENT_TIMESTAMP
            `
          )
          .bind(
            clientOrigin,
            siteName,
            rawClientVer,
            targetVersion,
            rolloutStatus,
            errorReason,
            rawClientVer,
            rawClientVer
          )
          .run()
          .catch(() => {});
      }
    } catch (_) {}
  }

  return c.json(manifest);
});

// 2. GET /mode - Mendeteksi mode operasional instans (Hub vs Client)
otaDistributorRouter.get("/mode", async c => {
  const url = new URL(c.req.url);
  const host = url.host;
  const isHub = isHubMode(host);
  return c.json({
    success: true,
    data: {
      mode: isHub ? "hub" : "client",
      isHub,
      host,
      upstreamUrl: DEFAULT_UPSTREAM_URL,
      version: CORE_VERSION,
    },
  });
});

// 3. GET /releases - Riwayat rilis pembaruan di Hub
otaDistributorRouter.get("/releases", async c => {
  try {
    const db = c.env?.DB;
    const releases = await otaAddonService.getAllReleases(db);
    return c.json({ success: true, data: releases });
  } catch (err: any) {
    return c.json({ success: false, error: err.message }, 500);
  }
});

// 4. POST /releases/clear - Bersihkan riwayat log rilis (RBAC: Admin)
otaDistributorRouter.post("/releases/clear", requireMinRole("admin"), async c => {
  try {
    const db = c.env?.DB;
    if (!db)
      return c.json(
        { success: false, error: "Database binding (DB) tidak ditemukan." },
        500
      );
    const body = await c.req.json().catch(() => ({}));
    const clearAll = !!body.all;

    if (clearAll) {
      await db
        .prepare("DELETE FROM ota_releases")
        .run()
        .catch(() => {});
    } else {
      await db
        .prepare("DELETE FROM ota_releases WHERE is_active = 0")
        .run()
        .catch(() => {});
    }

    return c.json({
      success: true,
      message: clearAll
        ? "Seluruh riwayat rilis berhasil dikosongkan."
        : "Log riwayat rilis arsip berhasil dibersihkan.",
    });
  } catch (err: any) {
    return c.json({ success: false, error: err.message }, 500);
  }
});

// 5. POST /push - Push rilis pembaruan baru ke pengguna CMSMu (RBAC: Admin)
otaDistributorRouter.post("/push", requireMinRole("admin"), async c => {
  try {
    const db = c.env?.DB;
    if (!db) {
      return c.json(
        { success: false, error: "Database binding (DB) tidak ditemukan." },
        500
      );
    }
    const body = await c.req.json().catch(() => ({}));
    const { version, changelog, channel } = body;

    if (!version || typeof version !== "string" || !version.trim()) {
      return c.json(
        {
          success: false,
          error: "Nomor versi pembaruan wajib diisi (misal: 0.1.1)",
        },
        400
      );
    }

    const cleanVersion = version.trim().replace(/^v/, "");
    const today = new Date().toISOString().split("T")[0];
    const releaseChannel = channel || "stable";
    const releaseChangelog = (
      changelog || "Pembaruan core engine dan peningkatan stabilitas CMSMu."
    ).trim();
    const releaseId = `rel-${Date.now()}`;

    await db
      .prepare(
        `
          CREATE TABLE IF NOT EXISTS ota_releases (
              id TEXT PRIMARY KEY,
              version TEXT NOT NULL,
              build_date TEXT NOT NULL,
              changelog TEXT,
              channel TEXT DEFAULT 'stable',
              is_active INTEGER DEFAULT 1,
              created_at DATETIME DEFAULT CURRENT_TIMESTAMP
          );
        `
      )
      .run();

    try {
      await db
        .prepare("UPDATE ota_releases SET is_active = 0 WHERE channel = ?")
        .bind(releaseChannel)
        .run();
    } catch (e) {}

    await db
      .prepare(
        `
          INSERT INTO ota_releases (id, version, build_date, changelog, channel, is_active)
          VALUES (?, ?, ?, ?, ?, 1)
        `
      )
      .bind(releaseId, cleanVersion, today, releaseChangelog, releaseChannel)
      .run();

    try {
      await db
        .prepare(
          `
            CREATE TABLE IF NOT EXISTS notifications (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id INTEGER,
                title TEXT NOT NULL,
                message TEXT NOT NULL,
                type TEXT DEFAULT 'info',
                link TEXT,
                read INTEGER DEFAULT 0,
                is_read INTEGER DEFAULT 0,
                created_at DATETIME DEFAULT CURRENT_TIMESTAMP
            );
          `
        )
        .run();

      const notifTitle = `Pembaruan CMSMu v${cleanVersion} Tersedia! 🚀`;
      const notifMsg = `Versi baru (${releaseChannel}) telah dirilis: ${releaseChangelog}`;
      await db
        .prepare(
          `
            INSERT INTO notifications (title, message, type, link, read, is_read)
            VALUES (?, ?, 'warning', '/admin/settings', 0, 0)
          `
        )
        .bind(notifTitle, notifMsg)
        .run();
    } catch (notifErr) {}

    let downstreamClients: string[] = [];
    try {
      await db
        .prepare(
          `
            CREATE TABLE IF NOT EXISTS ota_clients (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                client_url TEXT UNIQUE NOT NULL,
                site_name TEXT,
                is_active INTEGER DEFAULT 1,
                last_synced_at DATETIME,
                created_at DATETIME DEFAULT CURRENT_TIMESTAMP
            );
          `
        )
        .run();

      const clientRows = await db
        .prepare("SELECT client_url FROM ota_clients WHERE is_active = 1")
        .all();
      if (clientRows && clientRows.results) {
        downstreamClients = clientRows.results
          .map((r: any) => r.client_url)
          .filter(Boolean);
      }
    } catch (dbClientErr) {}

    for (const clientUrl of downstreamClients) {
      try {
        const targetNotifyUrl = `${clientUrl.replace(/\/+$/, "")}/api/addons/ota/webhook-notify`;
        assertSafeWebhookTargetUrl(targetNotifyUrl);
        fetch(targetNotifyUrl, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            version: cleanVersion,
            changelog: releaseChangelog,
            channel: releaseChannel,
          }),
        }).catch(() => {});
      } catch (e) {}
    }

    return c.json({
      success: true,
      message: `Pembaruan CMSMu v${cleanVersion} (${releaseChannel}) berhasil di-push ke seluruh pengguna!`,
      data: {
        id: releaseId,
        version: cleanVersion,
        buildDate: today,
        channel: releaseChannel,
        changelog: releaseChangelog,
      },
    });
  } catch (err: any) {
    return c.json({ success: false, error: err.message }, 500);
  }
});

// 6. POST /webhook-notify - Menerima sinyal push update seketika dari Hub ke Klien
otaDistributorRouter.post("/webhook-notify", async c => {
  try {
    const db = c.env?.DB;
    if (!db) {
      return c.json(
        { success: false, error: "Database binding tidak ditemukan" },
        500
      );
    }

    const body = await c.req.json().catch(() => ({}));
    const { version, changelog, channel } = body;

    if (!version || typeof version !== "string") {
      return c.json({ success: false, error: "Versi rilis tidak valid" }, 400);
    }

    const cleanVersion = version.trim().replace(/^v/, "");
    const releaseChangelog = (
      changelog || "Pembaruan core engine CMSMu telah dirilis."
    ).trim();

    let isAutoUpdate = true;
    try {
      const confRow: any = await db
        .prepare(
          "SELECT value FROM settings WHERE key = 'ota_auto_update' LIMIT 1"
        )
        .first();
      if (confRow && (confRow.value === "0" || confRow.value === "false")) {
        isAutoUpdate = false;
      }
    } catch (e) {}

    let autoApplied = false;
    if (isAutoUpdate) {
      try {
        await runAutoMigration(db);
        autoApplied = true;
      } catch (migErr) {}
    }

    const notifMsg = autoApplied
      ? `Pembaruan CMSMu v${cleanVersion} telah berhasil diterapkan secara otomatis!`
      : releaseChangelog;
    const injected = await otaAddonService.injectLocalNotification(
      db,
      cleanVersion,
      notifMsg
    );

    return c.json({
      success: true,
      message: injected
        ? `Notifikasi pembaruan v${cleanVersion} berhasil diterima${autoApplied ? " & diterapkan otomatis" : ""}!`
        : `Notifikasi v${cleanVersion} sudah aktif sebelumnya.`,
      data: {
        version: cleanVersion,
        changelog: releaseChangelog,
        channel: channel || "stable",
        notified: injected,
        autoApplied,
      },
    });
  } catch (err: any) {
    return c.json({ success: false, error: err.message }, 500);
  }
});

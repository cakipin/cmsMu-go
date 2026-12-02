import { Hono } from "hono";
import {
  otaAddonService,
  CORE_VERSION,
  isHubMode,
  DEFAULT_UPSTREAM_URL,
} from "../services/ota.service";
import { runAutoMigration } from "@cmsmu/db";
import { assertSafeWebhookTargetUrl, timingSafeEqualString } from "@cmsmu/core";
import { requireMinRole } from "../../../middleware/rbac";

export const otaDistributorRouter = new Hono<{ Bindings: any }>();

async function computeOtaHmacHex(secret: string, payload: string): Promise<string> {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, encoder.encode(payload));
  return Array.from(new Uint8Array(sig))
    .map(b => b.toString(16).padStart(2, "0"))
    .join("");
}

// 1. GET /manifest - Manifest publik versi Core CMSMu (Read-Only D1)
otaDistributorRouter.get("/manifest", async c => {
  const url = new URL(c.req.url);
  const baseUrl = `${url.protocol}//${url.host}`;
  const db = c.env?.DB;
  const manifest = await otaAddonService.getDynamicManifest(db, baseUrl);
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
        .prepare("SELECT client_url FROM ota_clients WHERE is_active = 1 LIMIT 40")
        .all();
      if (clientRows && clientRows.results) {
        downstreamClients = clientRows.results
          .map((r: any) => r.client_url)
          .filter(Boolean);
      }
    } catch (dbClientErr) {}

    const fanoutBody = JSON.stringify({
      version: cleanVersion,
      changelog: releaseChangelog,
      channel: releaseChannel,
    });
    const otaSecret = String(c.env?.OTA_WEBHOOK_SECRET || c.env?.WEBHOOK_SECRET || "").trim();
    const fanoutSignature = otaSecret
      ? await computeOtaHmacHex(otaSecret, fanoutBody)
      : "";

    const fanoutPromise = Promise.allSettled(
      downstreamClients.map(async clientUrl => {
        try {
          const targetNotifyUrl = `${clientUrl.replace(/\/+$/, "")}/api/addons/ota/webhook-notify`;
          assertSafeWebhookTargetUrl(targetNotifyUrl);
          const headers: Record<string, string> = {
            "Content-Type": "application/json",
          };
          if (fanoutSignature) {
            headers["X-CMSMu-Signature"] = `sha256=${fanoutSignature}`;
          }
          await fetch(targetNotifyUrl, {
            method: "POST",
            redirect: "error",
            signal: AbortSignal.timeout(4000),
            headers,
            body: fanoutBody,
          });
        } catch (_) {}
      })
    );
    try {
      const ctx = (c as any)?.executionCtx;
      if (ctx && typeof ctx.waitUntil === "function") {
        ctx.waitUntil(fanoutPromise);
      } else {
        await fanoutPromise;
      }
    } catch (_) {}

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

// 6. POST /webhook-notify - Menerima sinyal push update seketika dari Hub ke Klien (HMAC Fail-Closed)
otaDistributorRouter.post("/webhook-notify", async c => {
  try {
    const db = c.env?.DB;
    if (!db) {
      return c.json(
        { success: false, error: "Database binding tidak ditemukan" },
        500
      );
    }

    const expectedSecret = String(
      c.env?.OTA_WEBHOOK_SECRET || c.env?.WEBHOOK_SECRET || ""
    ).trim();
    if (!expectedSecret) {
      return c.json(
        {
          success: false,
          error:
            "OTA_WEBHOOK_SECRET / WEBHOOK_SECRET belum dikonfigurasi (Fail-Closed).",
        },
        503
      );
    }

    const rawBody = await c.req.text();
    const incomingSig = (
      c.req.header("X-CMSMu-Signature") ||
      c.req.header("X-Webhook-Signature") ||
      ""
    ).trim();
    if (!incomingSig) {
      return c.json(
        { success: false, error: "Unauthorized: Signature OTA tidak ditemukan." },
        401
      );
    }
    const cleanIncoming = incomingSig.replace(/^sha256=/i, "");
    const expectedSig = await computeOtaHmacHex(expectedSecret, rawBody);
    if (!timingSafeEqualString(cleanIncoming, expectedSig)) {
      return c.json(
        { success: false, error: "Unauthorized: Signature OTA tidak valid." },
        401
      );
    }

    let body: any = {};
    try {
      body = JSON.parse(rawBody);
    } catch {
      return c.json({ success: false, error: "Payload JSON tidak valid" }, 400);
    }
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

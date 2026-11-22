import { Hono } from "hono";
import {
  otaAddonService,
  CORE_VERSION,
  CORE_BUILD_DATE,
  isHubMode,
  DEFAULT_UPSTREAM_URL,
  DEFAULT_UPDATED_COMPONENTS,
} from "../services/ota.service";
import { runAutoMigration, getMigrationStatus } from "@cmsmu/db";
import { assertSafeWebhookTargetUrl } from "@cmsmu/core";
import { requireMinRole } from "../../../middleware/rbac";

export const otaClientRouter = new Hono<{ Bindings: any }>();

// 1. GET /check-update - Pengecekan status versi oleh klien CMSMu
otaClientRouter.get("/check-update", async c => {
  try {
    const db = c.env?.DB;
    const reqUrl = new URL(c.req.url);
    const activeIds = [
      "2026_01_01_001_core_tables",
      "2026_02_15_002_plugins_and_addons",
      "2026_09_21_003_ota_and_comments",
      "2026_09_23_004_pages_schema_alignment",
      "2026_10_18_005_pages_views_column",
    ];
    let migrationInfo = await getMigrationStatus(db);
    const countActiveApplied = (info: any) =>
      Array.isArray(info?.history)
        ? info.history.filter((h: any) => activeIds.includes(h.id)).length
        : 0;
    if (
      db &&
      isHubMode(reqUrl.host) &&
      countActiveApplied(migrationInfo) < migrationInfo.totalMigrations
    ) {
      try {
        await runAutoMigration(db);
        migrationInfo = await getMigrationStatus(db);
      } catch (_) {}
    }
    const matchedApplied = countActiveApplied(migrationInfo);
    migrationInfo = {
      ...migrationInfo,
      appliedCount: matchedApplied,
      status:
        matchedApplied >= migrationInfo.totalMigrations ? "synced" : "pending",
    };

    let currentInstalledVersion = CORE_VERSION;
    if (db) {
      try {
        const verRow: any = await db
          .prepare(
            "SELECT value FROM settings WHERE key = 'installed_core_version' LIMIT 1"
          )
          .first();
        if (verRow && verRow.value && verRow.value.trim()) {
          const dbVer = verRow.value.trim();
          if (otaAddonService.compareVersions(CORE_VERSION, dbVer) >= 0) {
            currentInstalledVersion = CORE_VERSION;
            if (CORE_VERSION !== dbVer) {
              await db
                .prepare(
                  "UPDATE settings SET value = ? WHERE key = 'installed_core_version'"
                )
                .bind(CORE_VERSION)
                .run()
                .catch(() => {});
            }
          } else {
            currentInstalledVersion = dbVer;
          }
        } else {
          await db
            .prepare(
              "INSERT INTO settings (key, value) VALUES ('installed_core_version', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value"
            )
            .bind(CORE_VERSION)
            .run()
            .catch(() => {});
        }
      } catch (_) {}
    }
    const clientVersion =
      c.req.query("client_version") || currentInstalledVersion;

    const url = new URL(c.req.url);
    const baseUrl = `${url.protocol}//${url.host}`;
    const isHub = isHubMode(url.host);

    let latestVersion = CORE_VERSION;
    let changelog = "Pembaruan sistem CMSMu.";
    let channel: "stable" | "beta" = "stable";
    let hasCoreUpdate = false;

    let hasDeployHook = false;
    if (db) {
      try {
        const hookRow: any = await db
          .prepare(
            "SELECT value FROM settings WHERE key = 'ota_deploy_hook_url' LIMIT 1"
          )
          .first();
        hasDeployHook = !!(hookRow && hookRow.value && hookRow.value.trim());
      } catch (_) {}
    }

    let upstreamManifest: any = null;
    let upstreamSource: string = "hub";

    if (isHub) {
      const latestManifest = await otaAddonService.getDynamicManifest(
        db,
        baseUrl
      );
      latestVersion = latestManifest.version || CORE_VERSION;
      changelog = latestManifest.changelog || changelog;
      channel = latestManifest.channel || "stable";
      hasCoreUpdate =
        otaAddonService.compareVersions(latestVersion, clientVersion) > 0;
      upstreamManifest = latestManifest;
    } else {
      const checkResult =
        await otaAddonService.checkUpstreamUpdate(clientVersion);
      latestVersion = checkResult.upstreamVersion;
      hasCoreUpdate = checkResult.hasUpdate;
      changelog = checkResult.changelog;
      channel = checkResult.channel;
      upstreamSource = checkResult.source || "hub";
      upstreamManifest = checkResult.manifest;

      if (db) {
        try {
          const rolloutStatus = hasCoreUpdate ? "received" : "updated";
          const errorReason = hasCoreUpdate
            ? "Pembaruan tersedia di Upstream Hub, menunggu instalasi"
            : null;

          let siteName = url.host;
          try {
            const nameRow: any = await db
              .prepare(
                "SELECT value FROM settings WHERE key = 'site_title' OR key = 'site_name' LIMIT 1"
              )
              .first();
            if (nameRow?.value) siteName = nameRow.value;
          } catch (_) {}

          const payload = otaAddonService.createRolloutPayload(
            baseUrl,
            siteName,
            clientVersion,
            latestVersion,
            rolloutStatus,
            errorReason
          );

          const reportPromise = fetch(
            `${DEFAULT_UPSTREAM_URL}/api/addons/ota/clients/report-status`,
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(payload),
            }
          ).catch(() => {});

          if (
            (c as any).executionCtx &&
            typeof (c as any).executionCtx.waitUntil === "function"
          ) {
            (c as any).executionCtx.waitUntil(reportPromise);
          } else {
            await reportPromise;
          }
        } catch (_) {}
      }
    }

    const hasDbPending =
      migrationInfo.appliedCount < migrationInfo.totalMigrations;

    return c.json({
      success: true,
      data: {
        coreVersion: currentInstalledVersion,
        latestVersion,
        clientVersion,
        channel,
        changelog,
        hasCoreUpdate,
        hasDbPending,
        isHub,
        dbSchema: migrationInfo,
        manifest: upstreamManifest,
        source: upstreamSource,
        hasDeployHook,
        upToDate: !hasCoreUpdate && !hasDbPending,
      },
    });
  } catch (err: any) {
    return c.json({ success: false, error: err.message }, 500);
  }
});

// 2. POST /apply-update - Terapkan migrasi database otomatis dan picu pembaruan kode (RBAC: Admin)
otaClientRouter.post("/apply-update", requireMinRole("admin"), async c => {
  const url = new URL(c.req.url);
  const baseUrl = `${url.protocol}//${url.host}`;
  const db = c.env?.DB;
  const body = await c.req.json().catch(() => ({}));
  const isManual = !!body.manual || !!body.force;

  let siteName = url.host;
  if (db) {
    try {
      const nameRow: any = await db
        .prepare(
          "SELECT value FROM settings WHERE key = 'site_title' OR key = 'site_name' LIMIT 1"
        )
        .first();
      if (nameRow?.value) siteName = nameRow.value;
    } catch (_) {}
  }

  let targetVersion = CORE_VERSION;
  try {
    const upstream = await otaAddonService.checkUpstreamUpdate(CORE_VERSION);
    if (upstream && upstream.upstreamVersion) {
      targetVersion = upstream.upstreamVersion;
    }
  } catch (_) {}

  try {
    const migrationResult = await runAutoMigration(db);

    if (db && targetVersion) {
      try {
        await db
          .prepare(
            `CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT);`
          )
          .run()
          .catch(() => {});
        await db
          .prepare(
            `
              INSERT INTO settings (key, value) VALUES ('installed_core_version', ?)
              ON CONFLICT(key) DO UPDATE SET value = excluded.value
            `
          )
          .bind(targetVersion)
          .run();

        if (!isHubMode(url.host)) {
          const bundleRes =
            await otaAddonService.fetchMasterBundle(DEFAULT_UPSTREAM_URL);
          if (bundleRes.success && bundleRes.script) {
            await otaAddonService.saveBundleToD1(
              db,
              targetVersion,
              bundleRes.script
            );
          }
        }
      } catch (_) {}
    }

    const deployHookInfo = await otaAddonService.getDeployHook(db);
    let deployTriggered = false;

    if (deployHookInfo.configured && deployHookInfo.hookUrl) {
      const deployRes = await otaAddonService.triggerDeployHook(
        deployHookInfo.hookUrl,
        (c as any).executionCtx
      );
      deployTriggered = deployRes.success;
    }

    if (!isHubMode(url.host)) {
      try {
        const rolloutStatus = "updated";
        const errorReason = deployTriggered
          ? null
          : !deployHookInfo.configured
            ? "Migrasi D1 selesai, Deploy Hook belum dipasang"
            : null;

        const payload = otaAddonService.createRolloutPayload(
          baseUrl,
          siteName,
          targetVersion,
          targetVersion,
          rolloutStatus,
          errorReason
        );

        const reportPromise = fetch(
          `${DEFAULT_UPSTREAM_URL}/api/addons/ota/clients/report-status`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
          }
        ).catch(() => {});

        if (
          (c as any).executionCtx &&
          typeof (c as any).executionCtx.waitUntil === "function"
        ) {
          (c as any).executionCtx.waitUntil(reportPromise);
        } else {
          await reportPromise;
        }
      } catch (_) {}
    }

    let msg = "";
    let warning: string | undefined = undefined;

    if (deployTriggered) {
      msg = `Migrasi skema D1 selesai & Cloudflare Pages sedang melakukan build ulang sistem secara otomatis ke v${targetVersion}!`;
    } else if (deployHookInfo.configured) {
      msg = `Migrasi skema D1 selesai ke v${targetVersion}. Sinyal Deploy Hook gagal dikirimkan; periksa konektivitas webhook Cloudflare.`;
      warning =
        "Sinyal Deploy Hook Cloudflare gagal merespons. Periksa URL webhook Anda.";
    } else {
      if (migrationResult.appliedCount > 0) {
        msg = `Berhasil menerapkan ${migrationResult.appliedCount} migrasi skema database D1 untuk v${targetVersion}!`;
      } else {
        msg = `Skema database berhasil diselaraskan ke versi v${targetVersion}!`;
      }
      warning =
        "Deploy Hook belum dikonfigurasi. Kode backend serverless Worker memerlukan rebuild / deploy ulang manual di Cloudflare Pages agar fitur baru aktif sepenuhnya.";
    }

    return c.json({
      success: true,
      message: msg,
      warning,
      deployTriggered,
      hasDeployHook: deployHookInfo.configured,
      data: {
        coreVersion: targetVersion,
        schemaVersion: migrationResult.currentVersion,
        appliedCount: migrationResult.appliedCount,
        history: migrationResult.history,
        isManual,
        deployTriggered,
        hasDeployHook: deployHookInfo.configured,
        updatedComponents: DEFAULT_UPDATED_COMPONENTS,
      },
    });
  } catch (err: any) {
    if (!isHubMode(url.host)) {
      try {
        fetch(`${DEFAULT_UPSTREAM_URL}/api/addons/ota/clients/report-status`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            client_url: baseUrl,
            site_name: siteName,
            installed_version: CORE_VERSION,
            target_version: targetVersion,
            rollout_status: "failed",
            error_reason: err.message || "Gagal menerapkan pembaruan sistem",
          }),
        }).catch(() => {});
      } catch (_) {}
    }

    return c.json({ success: false, error: err.message }, 500);
  }
});

// 3. GET /bundle/admin.js - Melayani active runtime bundle JS dari D1
otaClientRouter.get("/bundle/admin.js", async c => {
  const db = c.env?.DB;
  try {
    const script = await otaAddonService.getActiveBundle(db);
    if (script) {
      return new Response(script, {
        status: 200,
        headers: {
          "Content-Type": "application/javascript; charset=utf-8",
          "Cache-Control": "public, max-age=300",
          "X-CMS-Version": CORE_VERSION,
        },
      });
    }
  } catch (_) {}
  return c.text("/* No active runtime bundle in D1 */", 200, {
    "Content-Type": "application/javascript; charset=utf-8",
  });
});

// 4. POST /sync-master - Sinkronisasi mandiri langsung dari Master OTA (RBAC: Admin)
otaClientRouter.post("/sync-master", requireMinRole("admin"), async c => {
  const db = c.env?.DB;
  const url = new URL(c.req.url);
  const baseUrl = `${url.protocol}//${url.host}`;

  let siteName = url.host;
  if (db) {
    try {
      const nameRow: any = await db
        .prepare(
          "SELECT value FROM settings WHERE key = 'site_title' OR key = 'site_name' LIMIT 1"
        )
        .first();
      if (nameRow?.value) siteName = nameRow.value;
    } catch (_) {}
  }

  try {
    let targetVersion = CORE_VERSION;
    let changelog = "";
    try {
      const upstream = await otaAddonService.checkUpstreamUpdate(CORE_VERSION);
      if (upstream && upstream.upstreamVersion) {
        targetVersion = upstream.upstreamVersion;
        changelog = upstream.changelog || "";
      }
    } catch (_) {}

    const migrationResult = await runAutoMigration(db);

    let bundleSynced = false;
    if (db && !isHubMode(url.host)) {
      const bundleRes =
        await otaAddonService.fetchMasterBundle(DEFAULT_UPSTREAM_URL);
      if (bundleRes.success && bundleRes.script) {
        await otaAddonService.saveBundleToD1(
          db,
          targetVersion,
          bundleRes.script
        );
        bundleSynced = true;
      }
    }

    if (db && targetVersion) {
      await db
        .prepare(
          `CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT);`
        )
        .run()
        .catch(() => {});
      await db
        .prepare(
          `
            INSERT INTO settings (key, value) VALUES ('installed_core_version', ?)
            ON CONFLICT(key) DO UPDATE SET value = excluded.value
          `
        )
        .bind(targetVersion)
        .run();
    }

    if (!isHubMode(url.host)) {
      fetch(`${DEFAULT_UPSTREAM_URL}/api/addons/ota/clients/report-status`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          client_url: baseUrl,
          site_name: siteName,
          installed_version: targetVersion,
          target_version: targetVersion,
          rollout_status: "updated",
          error_reason: null,
        }),
      }).catch(() => {});
    }

    return c.json({
      success: true,
      message: `Sistem berhasil disinkronkan mandiri dengan Master OTA ke versi v${targetVersion}!`,
      data: {
        targetVersion,
        changelog,
        bundleSynced,
        schemaVersion: migrationResult.currentVersion,
        appliedCount: migrationResult.appliedCount,
      },
    });
  } catch (err: any) {
    return c.json(
      {
        success: false,
        error: err.message || "Gagal menyinkronkan dengan Master OTA",
      },
      500
    );
  }
});

// 5. GET /config - Mengambil konfigurasi Auto-Update klien
otaClientRouter.get("/config", async c => {
  try {
    const db = c.env?.DB;
    if (!db) return c.json({ success: true, data: { auto_update: true } });
    const row: any = await db
      .prepare(
        "SELECT value FROM settings WHERE key = 'ota_auto_update' LIMIT 1"
      )
      .first();
    const autoUpdate = row ? row.value === "1" || row.value === "true" : true;
    return c.json({ success: true, data: { auto_update: autoUpdate } });
  } catch (e: any) {
    return c.json({ success: true, data: { auto_update: true } });
  }
});

// 6. POST /config - Mengubah status On/Off Auto-Update klien (RBAC: Admin)
otaClientRouter.post("/config", requireMinRole("admin"), async c => {
  try {
    const db = c.env?.DB;
    if (!db)
      return c.json(
        { success: false, error: "Database binding tidak ditemukan" },
        500
      );
    const body = await c.req.json().catch(() => ({}));
    const autoUpdate = !!body.auto_update;
    const valStr = autoUpdate ? "1" : "0";
    await db
      .prepare(
        `
          CREATE TABLE IF NOT EXISTS settings (
              key TEXT PRIMARY KEY,
              value TEXT
          );
        `
      )
      .run()
      .catch(() => {});

    await db
      .prepare(
        `
          INSERT INTO settings (key, value) VALUES ('ota_auto_update', ?)
          ON CONFLICT(key) DO UPDATE SET value = excluded.value
        `
      )
      .bind(valStr)
      .run();
    return c.json({
      success: true,
      message: `Pembaruan otomatis berhasil ${autoUpdate ? "diaktifkan" : "dinonaktifkan"}!`,
      data: { auto_update: autoUpdate },
    });
  } catch (e: any) {
    return c.json({ success: false, error: e.message }, 500);
  }
});

// 7. GET & POST /deploy-hook & /trigger-deploy (RBAC: Admin + Anti-SSRF)
otaClientRouter.get("/deploy-hook", requireMinRole("admin"), async c => {
  try {
    const db = c.env?.DB;
    if (!db) return c.json({ success: true, data: { configured: false } });
    const row: any = await db
      .prepare(
        "SELECT value FROM settings WHERE key = 'ota_deploy_hook_url' LIMIT 1"
      )
      .first();
    const configured = !!(row && row.value && row.value.trim());
    const hookUrl = configured ? row.value.trim() : "";
    const masked = configured
      ? hookUrl.substring(0, 20) + "..." + hookUrl.substring(hookUrl.length - 8)
      : "";
    return c.json({ success: true, data: { configured, masked } });
  } catch (e: any) {
    return c.json({ success: false, error: e.message }, 500);
  }
});

otaClientRouter.post("/deploy-hook", requireMinRole("admin"), async c => {
  try {
    const body = await c.req.json().catch(() => ({}));
    const hookUrl = (body.deploy_hook_url || "").trim();

    if (hookUrl) {
      try {
        assertSafeWebhookTargetUrl(hookUrl);
      } catch (ssrfErr: any) {
        return c.json(
          {
            success: false,
            error: ssrfErr?.message || "URL Deploy Hook tidak valid atau diblokir oleh SSRF Guard.",
          },
          400
        );
      }
    }

    const db = c.env?.DB;
    if (!db)
      return c.json(
        { success: false, error: "Database binding tidak ditemukan" },
        500
      );

    await db
      .prepare(
        `CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT);`
      )
      .run()
      .catch(() => {});
    await db
      .prepare(
        `
          INSERT INTO settings (key, value) VALUES ('ota_deploy_hook_url', ?)
          ON CONFLICT(key) DO UPDATE SET value = excluded.value
        `
      )
      .bind(hookUrl)
      .run();

    return c.json({
      success: true,
      message: hookUrl
        ? "Cloudflare Deploy Hook berhasil disimpan!"
        : "Deploy Hook dihapus.",
      data: { configured: !!hookUrl },
    });
  } catch (e: any) {
    return c.json({ success: false, error: e.message }, 500);
  }
});

otaClientRouter.post("/trigger-deploy", requireMinRole("admin"), async c => {
  try {
    const db = c.env?.DB;
    if (!db)
      return c.json(
        { success: false, error: "Database binding tidak ditemukan" },
        500
      );
    const deployHookInfo = await otaAddonService.getDeployHook(db);

    if (!deployHookInfo.configured || !deployHookInfo.hookUrl) {
      return c.json(
        {
          success: false,
          error:
            "Deploy Hook belum dikonfigurasi. Masukkan URL Deploy Hook Cloudflare Pages di formulir pengaturan.",
        },
        400
      );
    }

    try {
      assertSafeWebhookTargetUrl(deployHookInfo.hookUrl);
    } catch (ssrfErr: any) {
      return c.json(
        {
          success: false,
          error: ssrfErr?.message || "URL Deploy Hook tidak aman (SSRF Guard).",
        },
        400
      );
    }

    const deployRes = await otaAddonService.triggerDeployHook(
      deployHookInfo.hookUrl,
      (c as any).executionCtx
    );

    if (deployRes.success) {
      return c.json({
        success: true,
        message:
          "Sinyal Deploy Hook berhasil dikirim! Cloudflare Pages sedang melakukan proses build & deploy pembaruan kode terbaru di latar belakang.",
      });
    } else {
      return c.json(
        {
          success: false,
          error:
            deployRes.error ||
            "Deploy Hook gagal merespons. Pastikan URL Deploy Hook Cloudflare Anda valid.",
        },
        500
      );
    }
  } catch (e: any) {
    return c.json({ success: false, error: e.message }, 500);
  }
});

// 8. GET /status - Status engine OTA
otaClientRouter.get("/status", async c => {
  const db = c.env?.DB;
  const url = new URL(c.req.url);
  const baseUrl = `${url.protocol}//${url.host}`;
  const isHub = isHubMode(url.host);
  let migrationInfo = await getMigrationStatus(db);
  if (
    db &&
    isHub &&
    migrationInfo.appliedCount < migrationInfo.totalMigrations
  ) {
    try {
      await runAutoMigration(db);
      migrationInfo = await getMigrationStatus(db);
    } catch (_) {}
  }
  const manifest = await otaAddonService.getDynamicManifest(db, baseUrl);

  let currentCoreVersion = CORE_VERSION;
  if (db && !isHub) {
    try {
      const verRow: any = await db
        .prepare(
          "SELECT value FROM settings WHERE key = 'installed_core_version' LIMIT 1"
        )
        .first();
      if (verRow && verRow.value && verRow.value.trim()) {
        const dbVer = verRow.value.trim();
        if (otaAddonService.compareVersions(CORE_VERSION, dbVer) >= 0) {
          currentCoreVersion = CORE_VERSION;
          if (CORE_VERSION !== dbVer) {
            await db
              .prepare(
                "UPDATE settings SET value = ? WHERE key = 'installed_core_version'"
              )
              .bind(CORE_VERSION)
              .run()
              .catch(() => {});
          }
        } else {
          currentCoreVersion = dbVer;
        }
      } else {
        await db
          .prepare(
            "INSERT INTO settings (key, value) VALUES ('installed_core_version', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value"
          )
          .bind(CORE_VERSION)
          .run()
          .catch(() => {});
      }
    } catch (_) {}
  }

  const activeMigrationIds = new Set([
    "2026_01_01_001_core_tables",
    "2026_02_15_002_plugins_and_addons",
    "2026_09_21_003_ota_and_comments",
    "2026_09_23_004_pages_schema_alignment",
    "2026_10_18_005_pages_views_column",
  ]);
  const matchedAppliedCount = Array.isArray(migrationInfo.history)
    ? migrationInfo.history.filter((h: any) => activeMigrationIds.has(h.id))
        .length
    : Math.min(migrationInfo.appliedCount, migrationInfo.totalMigrations);
  const isDbSynced = matchedAppliedCount >= migrationInfo.totalMigrations;

  return c.json({
    success: true,
    data: {
      engine: "CMSMu Over-The-Air Update Engine (Plugin Addon)",
      role: isHub ? "hub" : "client",
      isHub,
      currentCoreVersion,
      activeManifestVersion: manifest.version,
      buildDate: CORE_BUILD_DATE,
      databaseIntegrity: {
        schemaVersion: isDbSynced
          ? CORE_VERSION
          : migrationInfo.currentSchemaVersion,
        status: isDbSynced ? "synced" : "pending",
        appliedMigrations: matchedAppliedCount,
        totalMigrations: migrationInfo.totalMigrations,
      },
    },
  });
});

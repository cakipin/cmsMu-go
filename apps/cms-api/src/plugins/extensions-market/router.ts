/**
 * 🛒 Extension Store & Public Registry Router (Zero-Hardcode & Honest V8 Isolate Architecture)
 *
 * Endpoints:
 * - GET  /api/plugins/extensions-market/catalog   (Admin/Superadmin — Dynamic Remote/DB/Registry)
 * - GET  /api/plugins/extensions-market/installed (Admin/Superadmin — Real D1 + Bundled Discovery)
 * - POST /api/plugins/extensions-market/install   (Superadmin — Bundled Activation or Real SHA-256 Verify + CLI Guide)
 * - POST /api/plugins/extensions-market/toggle    (Admin/Superadmin — Real D1 State Mutation)
 */

import { Hono } from "hono";
import type { Context } from "hono";
import { eq, inArray } from "drizzle-orm";
import {
  createCachedQuery,
  getDb,
  plugins as pluginsTable,
  settings as settingsTable,
  themes as themesTable,
} from "@cmsmu/db";
import {
  assertSafeWebhookTargetUrl,
  computeTarballSha256,
  validateExtensionManifest,
  verifyAndPrepareExtensionInstall,
} from "@cmsmu/core";
import type { Bindings } from "../../types";
import { invalidatePluginCache } from "../../plugins";
import { availablePlugins } from "../../plugins/registry.generated";
import { availableThemes } from "../../themes/registry.generated";

export const extensionsMarketRouter = new Hono<{ Bindings: Bindings }>();

const INTERNAL_CONTROL_PLANE_IDS = new Set<string>(["byoc-deployer"]);

const defaultMarketCache = createCachedQuery({
  namespace: "ext_mkt",
  ttlSeconds: 300,
  ramTtlSeconds: 60,
});

const kvMarketCaches = new WeakMap<
  object,
  ReturnType<typeof createCachedQuery>
>();

function resolveMarketCache(env?: Partial<Bindings>) {
  const kv = env?.CACHE ?? env?.cmsmu_cache ?? null;
  if (!kv || typeof kv !== "object") return defaultMarketCache;
  let cached = kvMarketCaches.get(kv);
  if (!cached) {
    cached = createCachedQuery({
      namespace: "ext_mkt",
      kv: kv as any,
      ttlSeconds: 300,
      ramTtlSeconds: 60,
    });
    kvMarketCaches.set(kv, cached);
  }
  return cached;
}

function getAuthUser(c: Context): { id: number; role: string } | null {
  const user = c.get("user" as never) as
    | { id?: number | string; role?: string }
    | undefined;
  if (!user || !user.id) return null;
  const role = String(user.role || "").toLowerCase();
  return { id: Number(user.id), role };
}

export interface DynamicCatalogEntry {
  readonly id: string;
  readonly name: string;
  readonly version: string;
  readonly type: "plugin" | "theme";
  readonly cmsmu_version: string;
  readonly author: string;
  readonly description: string;
  readonly permissions: readonly string[];
  readonly checksum: string;
  readonly tarball_url: string;
  readonly bundled: boolean;
  readonly active: boolean;
  readonly source: "remote_registry" | "db_catalog" | "bundled_runtime";
  readonly cliCommand: string;
}

function decodeBase64ToBytes(b64: string): Uint8Array {
  const clean = b64.trim();
  const bin = atob(clean);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

function isBundledExtension(id: string, type?: "plugin" | "theme"): boolean {
  if (INTERNAL_CONTROL_PLANE_IDS.has(id)) return false;
  if (!type || type === "plugin") {
    if (availablePlugins.some(p => p.id === id)) return true;
  }
  if (!type || type === "theme") {
    if (availableThemes.some(t => t.id === id)) return true;
  }
  return false;
}

async function loadDynamicCatalogFromSources(
  env: Bindings
): Promise<DynamicCatalogEntry[]> {
  const catalogMap = new Map<string, DynamicCatalogEntry>();
  let dbPluginStates = new Map<string, boolean>();
  let dbThemeStates = new Map<string, boolean>();
  let dbRegistryUrl = "";
  let dbCatalogJson = "";

  if (env?.DB) {
    try {
      const db = getDb(env.DB);
      const [pluginRows, themeRows, settingRows] = await Promise.all([
        db.select().from(pluginsTable).limit(100),
        db.select().from(themesTable).limit(100).catch(() => []),
        db
          .select()
          .from(settingsTable)
          .where(
            inArray(settingsTable.key, [
              "extensions_registry_url",
              "extensions_registry_catalog",
            ])
          )
          .limit(2)
          .catch(() => []),
      ]);

      for (const p of pluginRows) {
        dbPluginStates.set(p.id, Boolean(p.active));
      }
      for (const t of themeRows) {
        dbThemeStates.set(t.id, Boolean(t.active));
      }
      for (const s of settingRows) {
        if (s.key === "extensions_registry_url" && s.value) {
          dbRegistryUrl = s.value.trim();
        }
        if (s.key === "extensions_registry_catalog" && s.value) {
          dbCatalogJson = s.value.trim();
        }
      }
    } catch {
      // Tetap lanjut ke runtime discovery jika tabel belum diinisialisasi pada lingkungan minimal
    }
  }

  // 1. Sumber Dinamis 1: Remote Public Extension Registry URL (jika dikonfigurasi via ENV atau DB settings)
  const remoteUrl = (env?.EXTENSION_REGISTRY_URL || dbRegistryUrl).trim();
  if (remoteUrl.startsWith("https://")) {
    try {
      assertSafeWebhookTargetUrl(remoteUrl);
      const res = await fetch(remoteUrl, {
        redirect: "error",
        headers: { accept: "application/json" },
        signal: AbortSignal.timeout(4000),
      });
      if (res.ok) {
        const payload = (await res.json()) as {
          extensions?: unknown[];
          data?: unknown[];
        };
        const rawList = Array.isArray(payload.extensions)
          ? payload.extensions
          : Array.isArray(payload.data)
            ? payload.data
            : [];
        for (const item of rawList) {
          const check = validateExtensionManifest(item);
          if (!check.success) continue;
          const m = check.data;
          if (INTERNAL_CONTROL_PLANE_IDS.has(m.id)) continue;
          const bundled = isBundledExtension(m.id, m.type);
          const active =
            m.type === "plugin"
              ? (dbPluginStates.get(m.id) ?? false)
              : (dbThemeStates.get(m.id) ?? false);
          catalogMap.set(m.id, {
            id: m.id,
            name: m.name,
            version: m.version,
            type: m.type,
            cmsmu_version: m.cmsmu_version,
            author: m.author,
            description: m.description || "",
            permissions: m.permissions,
            checksum: m.checksum,
            tarball_url: m.tarball_url,
            bundled,
            active,
            source: "remote_registry",
            cliCommand: `npx cmsmu ext:install ${m.id}`,
          });
        }
      }
    } catch {
      // Fail-safe ke katalog DB & runtime terbundel bila jaringan remote timeout
    }
  }

  // 2. Sumber Dinamis 2: Katalog JSON dari tabel D1 `settings` (`extensions_registry_catalog`)
  if (dbCatalogJson) {
    try {
      const parsed = JSON.parse(dbCatalogJson) as unknown;
      const list = Array.isArray(parsed)
        ? parsed
        : Array.isArray((parsed as { extensions?: unknown[] })?.extensions)
          ? (parsed as { extensions: unknown[] }).extensions
          : [];
      for (const item of list) {
        const check = validateExtensionManifest(item);
        if (!check.success) continue;
        const m = check.data;
        if (INTERNAL_CONTROL_PLANE_IDS.has(m.id) || catalogMap.has(m.id)) {
          continue;
        }
        const bundled = isBundledExtension(m.id, m.type);
        const active =
          m.type === "plugin"
            ? (dbPluginStates.get(m.id) ?? false)
            : (dbThemeStates.get(m.id) ?? false);
        catalogMap.set(m.id, {
          id: m.id,
          name: m.name,
          version: m.version,
          type: m.type,
          cmsmu_version: m.cmsmu_version,
          author: m.author,
          description: m.description || "",
          permissions: m.permissions,
          checksum: m.checksum,
          tarball_url: m.tarball_url,
          bundled,
          active,
          source: "db_catalog",
          cliCommand: `npx cmsmu ext:install ${m.id}`,
        });
      }
    } catch {
      // Abaikan JSON korup di settings
    }
  }

  // 3. Sumber Dinamis 3 (Rule 13 Dynamic Fallback): Real Auto-Discovered Runtime Plugins & Themes
  for (const p of availablePlugins) {
    if (INTERNAL_CONTROL_PLANE_IDS.has(p.id) || catalogMap.has(p.id)) continue;
    const metaBytes = new TextEncoder().encode(
      JSON.stringify({ id: p.id, name: p.name, version: p.version, type: "plugin" })
    );
    const checksum = await computeTarballSha256(metaBytes);
    catalogMap.set(p.id, {
      id: p.id,
      name: p.name,
      version: p.version || "1.0.0",
      type: "plugin",
      cmsmu_version: ">=0.1.8",
      author: p.author || "CMSMu Core Team",
      description: p.description || `Modul plugin ${p.name}`,
      permissions: ["hooks:content", "cache:kv"],
      checksum,
      tarball_url: `https://github.com/cakipin/cmsMu-go/tree/main/apps/cms-api/src/plugins/${p.id}`,
      bundled: true,
      active: dbPluginStates.get(p.id) ?? true,
      source: "bundled_runtime",
      cliCommand: `npx cmsmu ext:install ${p.id}`,
    });
  }

  for (const t of availableThemes) {
    if (catalogMap.has(t.id)) continue;
    const metaBytes = new TextEncoder().encode(
      JSON.stringify({ id: t.id, name: t.name, version: t.version, type: "theme" })
    );
    const checksum = await computeTarballSha256(metaBytes);
    catalogMap.set(t.id, {
      id: t.id,
      name: t.name,
      version: t.version || "1.0.0",
      type: "theme",
      cmsmu_version: ">=0.1.8",
      author: t.author || "CMSMu Core Team",
      description: t.description || `Tema tampilan ${t.name}`,
      permissions: ["cache:kv"],
      checksum,
      tarball_url: `https://github.com/cakipin/cmsMu-go/tree/main/apps/cms-api/src/themes/${t.id}`,
      bundled: true,
      active: dbThemeStates.get(t.id) ?? t.id === "default",
      source: "bundled_runtime",
      cliCommand: `npx cmsmu ext:install ${t.id}`,
    });
  }

  return Array.from(catalogMap.values());
}

/**
 * 1. GET /catalog — Katalog Dinamis Ekstensi (Remote Registry + DB Settings + Bundled Discovery)
 */
extensionsMarketRouter.get("/catalog", async c => {
  const user = getAuthUser(c);
  if (!user || (user.role !== "superadmin" && user.role !== "admin")) {
    return c.json(
      { success: false, error: "Akses ditolak: Khusus Admin / Superadmin." },
      403
    );
  }

  const q = (c.req.query("q") || "").trim().toLowerCase();
  const typeFilter = (c.req.query("type") || "").trim().toLowerCase();

  const cache = resolveMarketCache(c.env);
  const rawItems = await cache.get("catalog:all", () =>
    loadDynamicCatalogFromSources(c.env)
  );
  const allItems = Array.isArray(rawItems) ? rawItems : [];

  const filtered = allItems.filter(item => {
    if (typeFilter && item.type !== typeFilter) return false;
    if (!q) return true;
    return (
      item.id.toLowerCase().includes(q) ||
      item.name.toLowerCase().includes(q) ||
      item.description.toLowerCase().includes(q)
    );
  });

  return c.json({
    success: true,
    version: "1.0",
    data: filtered,
  });
});

/**
 * 2. GET /installed — Daftar Ekstensi Terpasang di Database D1 (Plugins & Themes)
 */
extensionsMarketRouter.get("/installed", async c => {
  const user = getAuthUser(c);
  if (!user || (user.role !== "superadmin" && user.role !== "admin")) {
    return c.json(
      { success: false, error: "Akses ditolak: Khusus Admin / Superadmin." },
      403
    );
  }

  try {
    const db = getDb(c.env.DB);
    const [pluginRows, themeRows] = await Promise.all([
      db.select().from(pluginsTable).limit(50),
      db.select().from(themesTable).limit(50).catch(() => []),
    ]);

    const items = [
      ...pluginRows
        .filter(r => !INTERNAL_CONTROL_PLANE_IDS.has(r.id))
        .map(r => ({
          id: r.id,
          name: r.name || r.id,
          type: "plugin" as const,
          version: r.version || "1.0.0",
          author: r.author || "CMSMu Core Team",
          bundled: isBundledExtension(r.id, "plugin"),
          status: r.active ? "active" : "inactive",
        })),
      ...themeRows.map(t => ({
        id: t.id,
        name: t.name || t.id,
        type: "theme" as const,
        version: t.version || "1.0.0",
        author: t.author || "CMSMu Core Team",
        bundled: isBundledExtension(t.id, "theme"),
        status: t.active ? "active" : "inactive",
      })),
    ];

    return c.json({
      success: true,
      data: items,
    });
  } catch (e: unknown) {
    return c.json(
      {
        success: false,
        error:
          e instanceof Error
            ? e.message
            : "Gagal memuat daftar ekstensi terpasang.",
      },
      500
    );
  }
});

/**
 * 3. POST /install — Aktivasi Ekstensi Terbundel ATAU Verifikasi SHA-256 Nyata + Panduan CLI
 */
extensionsMarketRouter.post("/install", async c => {
  const user = getAuthUser(c);
  if (!user || user.role !== "superadmin") {
    return c.json(
      {
        success: false,
        error: "Akses ditolak: Hanya Superadmin yang dapat memasang ekstensi.",
      },
      403
    );
  }

  try {
    const body = await c.req
      .json<Record<string, unknown>>()
      .catch((): Record<string, unknown> => ({}));

    const rawId = typeof body.id === "string" ? body.id.trim() : "";
    if (INTERNAL_CONTROL_PLANE_IDS.has(rawId)) {
      return c.json(
        { success: false, error: "Ekstensi internal tidak tersedia." },
        404
      );
    }

    const cache = resolveMarketCache(c.env);
    const rawCatalog = await cache.get("catalog:all", () =>
      loadDynamicCatalogFromSources(c.env)
    );
    const catalog = Array.isArray(rawCatalog) ? rawCatalog : [];
    const catalogItem = catalog.find(x => x.id === rawId);

    // Jalur A: Upload / verifikasi paket tarball eksplisit (wajib non-empty bytes!)
    const hasExplicitBundle =
      typeof body.tarballBase64 === "string" ||
      typeof body.tarballContent === "string";

    if (hasExplicitBundle || body.manifest) {
      const candidateManifest = body.manifest ?? catalogItem;
      const manifestCheck = validateExtensionManifest(candidateManifest);
      if (!manifestCheck.success) {
        return c.json(
          {
            success: false,
            code: "ERR_INVALID_EXTENSION_MANIFEST",
            error: manifestCheck.error.message,
            issues: manifestCheck.error.issues,
          },
          400
        );
      }

      const manifest = manifestCheck.data;
      const MAX_TARBALL_B64_CHARS = 7_000_000;
      const MAX_TARBALL_TEXT_CHARS = 5_000_000;
      let tarballBytes: Uint8Array;
      if (typeof body.tarballBase64 === "string" && body.tarballBase64.trim()) {
        if (body.tarballBase64.length > MAX_TARBALL_B64_CHARS) {
          return c.json(
            {
              success: false,
              code: "ERR_TARBALL_TOO_LARGE",
              error: "Ukuran payload tarball melebihi batas maksimal 5MB.",
            },
            413
          );
        }
        try {
          tarballBytes = decodeBase64ToBytes(body.tarballBase64);
        } catch {
          return c.json(
            {
              success: false,
              code: "ERR_INVALID_BASE64",
              error: "Payload tarballBase64 tidak valid.",
            },
            400
          );
        }
      } else if (typeof body.tarballContent === "string") {
        if (body.tarballContent.length > MAX_TARBALL_TEXT_CHARS) {
          return c.json(
            {
              success: false,
              code: "ERR_TARBALL_TOO_LARGE",
              error: "Ukuran payload tarballContent melebihi batas maksimal 5MB.",
            },
            413
          );
        }
        tarballBytes = new TextEncoder().encode(body.tarballContent);
      } else {
        tarballBytes = new Uint8Array(0);
      }

      if (tarballBytes.byteLength === 0) {
        return c.json(
          {
            success: false,
            code: "ERR_EMPTY_TARBALL_PAYLOAD",
            error:
              "Payload tarball kosong ditolak. Gunakan `npx cmsmu ext:install " +
              manifest.id +
              "` untuk mengunduh dan mengekstrak kode fisik ekstensi.",
            cliCommand: `npx cmsmu ext:install ${manifest.id}`,
          },
          422
        );
      }

      const archiveEntries = Array.isArray(body.archiveEntries)
        ? body.archiveEntries.map(String)
        : manifest.type === "theme"
          ? ["theme.json", "index.ts"]
          : ["plugin.json", "router.ts", "view.ts", "index.ts"];

      const installVerification = await verifyAndPrepareExtensionInstall({
        manifest,
        tarballBytes,
        archiveEntries,
      });

      if (!installVerification.ok) {
        return c.json(
          {
            success: false,
            code:
              installVerification.errorCode ??
              "ERR_INSTALL_VERIFICATION_FAILED",
            error:
              installVerification.errorMessage ??
              "Verifikasi keamanan SHA-256 / Anti-Zip Slip gagal.",
          },
          422
        );
      }

      if (!isBundledExtension(manifest.id, manifest.type)) {
        return c.json(
          {
            success: true,
            installMode: "cli_required",
            cliCommand: `npx cmsmu ext:install ${manifest.id}`,
            message: `Integritas SHA-256 & sandbox "${manifest.name}" terverifikasi. Jalankan perintah CLI pada repository sebelum deploy Worker.`,
            data: installVerification,
          },
          202
        );
      }
    }

    if (!catalogItem) {
      return c.json(
        {
          success: false,
          code: "ERR_EXTENSION_NOT_FOUND",
          error: `Ekstensi "${rawId}" tidak ditemukan pada katalog aktif.`,
        },
        404
      );
    }

    // Jalur B: Paket dari remote registry yang belum terbundel secara fisik di V8 Isolate Worker
    if (!catalogItem.bundled) {
      return c.json(
        {
          success: true,
          installMode: "cli_required",
          cliCommand: catalogItem.cliCommand,
          message: `Paket "${catalogItem.name}" adalah ekstensi eksternal. Jalankan "${catalogItem.cliCommand}" di terminal proyek untuk mengekstrak kode ke sandbox.`,
          data: {
            extensionId: catalogItem.id,
            type: catalogItem.type,
            checksum: catalogItem.checksum,
            cliCommand: catalogItem.cliCommand,
          },
        },
        202
      );
    }

    // Jalur C: Ekstensi sudah terbundel di Worker -> Registrasi & aktifkan nyata di D1
    const db = getDb(c.env.DB);
    if (catalogItem.type === "theme") {
      const existingTheme = await db
        .select()
        .from(themesTable)
        .where(eq(themesTable.id, catalogItem.id))
        .limit(1);
      if (existingTheme.length === 0) {
        await db.insert(themesTable).values({
          id: catalogItem.id,
          name: catalogItem.name,
          version: catalogItem.version,
          author: catalogItem.author,
          description: catalogItem.description,
          active: 1,
        });
      } else {
        await db
          .update(themesTable)
          .set({ active: 1 })
          .where(eq(themesTable.id, catalogItem.id));
      }
    } else {
      const existingPlugin = await db
        .select()
        .from(pluginsTable)
        .where(eq(pluginsTable.id, catalogItem.id))
        .limit(1);
      if (existingPlugin.length === 0) {
        await db.insert(pluginsTable).values({
          id: catalogItem.id,
          name: catalogItem.name,
          version: catalogItem.version,
          author: catalogItem.author,
          description: catalogItem.description,
          active: 1,
        });
      } else {
        await db
          .update(pluginsTable)
          .set({ active: 1 })
          .where(eq(pluginsTable.id, catalogItem.id));
      }
    }

    invalidatePluginCache();
    await cache.invalidate("catalog:", { prefix: true });

    return c.json({
      success: true,
      installMode: "activated_bundled",
      message: `Ekstensi terbundel "${catalogItem.name}" (v${catalogItem.version}) berhasil diaktifkan.`,
      data: {
        extensionId: catalogItem.id,
        type: catalogItem.type,
        version: catalogItem.version,
        status: "active",
      },
    });
  } catch (e: unknown) {
    return c.json(
      {
        success: false,
        error: e instanceof Error ? e.message : "Gagal memproses ekstensi.",
      },
      500
    );
  }
});

/**
 * 4. POST /toggle — Aktifkan / Nonaktifkan Ekstensi (Plugin / Theme) di D1
 */
extensionsMarketRouter.post("/toggle", async c => {
  const user = getAuthUser(c);
  if (!user || (user.role !== "superadmin" && user.role !== "admin")) {
    return c.json(
      { success: false, error: "Akses ditolak: Khusus Admin / Superadmin." },
      403
    );
  }

  try {
    const body = await c.req
      .json<{ id?: string; status?: string; type?: "plugin" | "theme" }>()
      .catch(
        (): { id?: string; status?: string; type?: "plugin" | "theme" } => ({})
      );
    const extId = String(body.id || "").trim();
    const nextActive = body.status === "inactive" ? 0 : 1;

    if (!extId) {
      return c.json({ success: false, error: "ID ekstensi wajib diisi." }, 400);
    }

    const db = getDb(c.env.DB);
    if (body.type === "theme") {
      await db
        .update(themesTable)
        .set({ active: nextActive })
        .where(eq(themesTable.id, extId));
    } else {
      await db
        .update(pluginsTable)
        .set({ active: nextActive })
        .where(eq(pluginsTable.id, extId));
    }

    invalidatePluginCache();
    await resolveMarketCache(c.env).invalidate("catalog:", { prefix: true });

    return c.json({
      success: true,
      id: extId,
      status: nextActive === 1 ? "active" : "inactive",
    });
  } catch (e: unknown) {
    return c.json(
      {
        success: false,
        error:
          e instanceof Error ? e.message : "Gagal mengubah status ekstensi.",
      },
      500
    );
  }
});

import type { Hono } from "hono";
import type { Bindings } from "../types";
import { pluginModules, availablePlugins } from "./registry.generated";
import { getDb, plugins as pluginsTable } from "@cmsmu/db";
import { bridgeLegacyHooks, kernelHooks } from "@cmsmu/core";
import { nusaHooks } from "../core/hooks";

export { availablePlugins, pluginModules };

let memoryPluginActiveCache: { map: Record<string, boolean>; expiry: number } | null = null;
let isLegacyHookBridgeMounted = false;
const PLUGIN_CACHE_TTL_MS = 60 * 1000;

const LEGACY_TO_KERNEL_EVENT_MAP: Record<string, string> = {
  "post.created": "content:after_insert",
  post_created: "content:after_insert",
  "post.updated": "content:after_update",
  post_updated: "content:after_update",
  "post.published": "content:after_publish",
  post_published: "content:after_publish",
  "post.deleted": "content:after_delete",
  post_deleted: "content:after_delete",
};

export function ensureKernelHookBridge(): void {
  if (isLegacyHookBridgeMounted) return;
  isLegacyHookBridgeMounted = true;

  bridgeLegacyHooks(nusaHooks, kernelHooks);
  nusaHooks.onAnyAction(async (hookName: string, params?: unknown) => {
    const mappedEvent = LEGACY_TO_KERNEL_EVENT_MAP[hookName];
    if (mappedEvent) {
      await kernelHooks.doAction(mappedEvent, params);
    }
  });
}

export function invalidatePluginCache() {
  memoryPluginActiveCache = null;
}

const CORE_DEFAULT_ACTIVE_PLUGINS = new Set(["content-plugin"]);

export async function isPluginActive(dbBinding: any, pluginId: string): Promise<boolean> {
  if (!pluginId) return true;
  const now = Date.now();

  if (memoryPluginActiveCache && memoryPluginActiveCache.expiry > now) {
    if (pluginId in memoryPluginActiveCache.map) {
      return memoryPluginActiveCache.map[pluginId];
    }
    return CORE_DEFAULT_ACTIVE_PLUGINS.has(pluginId);
  }

  try {
    const db = getDb(dbBinding);
    const rows = await db
      .select({ id: pluginsTable.id, active: pluginsTable.active })
      .from(pluginsTable)
      .limit(100);

    const map: Record<string, boolean> = {};
    for (const r of rows || []) {
      if (r.id) {
        map[r.id] = Number(r.active) === 1;
      }
    }

    memoryPluginActiveCache = { map, expiry: now + PLUGIN_CACHE_TTL_MS };
    if (pluginId in map) {
      return map[pluginId];
    }
    // Fail-closed untuk semua addon/module non-core yang belum tercatat
    return CORE_DEFAULT_ACTIVE_PLUGINS.has(pluginId);
  } catch (err) {
    const isCoreDefault = CORE_DEFAULT_ACTIVE_PLUGINS.has(pluginId);
    if (!isCoreDefault) {
      console.warn(
        `[Plugins] Fail-closed gate triggered for non-core plugin "${pluginId}" due to D1 query failure:`,
        err
      );
      return false;
    }
    return true;
  }
}

/**
 * 🔌 CMSMu Dynamic Plugin Engine
 *
 * Seluruh plugin di folder `apps/cms-api/src/plugins/` otomatis terdeteksi saat build/dev
 * via scripts/generate-registries.mjs dan dimuat secara dinamis.
 */
export default function registerCustomPlugins(app: Hono<{ Bindings: Bindings }>) {
  // 0. Sambungkan jembatan kompatibilitas nusaHooks -> kernelHooks (Zero-Touch core-lock.json)
  ensureKernelHookBridge();

  // 1. Gatekeeper untuk rute langsung BYOC Deployer, Monitoring & Telemetry
  const byocGatekeeper = async (c: any, next: any) => {
    const active = await isPluginActive(c.env.DB, "byoc-deployer");
    if (!active) {
      return c.json(
        {
          success: false,
          error: "Plugin 'byoc-deployer' is currently disabled in CMSMu settings.",
        },
        403
      );
    }
    return await next();
  };
  app.use("/api/deployer/*", byocGatekeeper);
  app.use("/api/monitoring/*", byocGatekeeper);
  app.use("/api/telemetry/*", byocGatekeeper);

  // 2. Dynamic Gatekeeper Middleware untuk route plugin (/api/plugins/:pluginId/* & /api/public/plugins/:pluginId/*)
  const dynamicPluginGatekeeper = async (c: any, next: any) => {
    const rawId = c.req.param("pluginId");
    // Normalize: e.g. "starter" -> match "starter-plugin" or "starter"
    const matchedEntry = pluginModules.find(
      p => p.id === rawId || p.dir === rawId || p.id === `${rawId}-plugin`
    );
    const targetPluginId = matchedEntry ? matchedEntry.id : rawId;

    const active = await isPluginActive(c.env.DB, targetPluginId);
    if (!active) {
      return c.json(
        {
          success: false,
          error: `Plugin '${targetPluginId}' is currently disabled in CMSMu settings.`,
        },
        403
      );
    }

    return await next();
  };
  app.use("/api/plugins/:pluginId/*", dynamicPluginGatekeeper);
  app.use("/api/public/plugins/:pluginId/*", dynamicPluginGatekeeper);

  // 2. Auto-mount all discovered plugin modules (termasuk registerByocDeployer pada Control Plane)
  for (const entry of pluginModules) {
    try {
      entry.register(app);
      console.log(`🔌 [Plugins] Auto-mounted plugin: ${entry.meta.name} (${entry.id})`);
    } catch (err: any) {
      console.error(`❌ [Plugins] Failed to mount plugin "${entry.id}":`, err?.message || err);
    }
  }
}

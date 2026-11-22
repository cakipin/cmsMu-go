/**
 * 🔒 @cmsmu/core — Single Source of Truth: Full Core Lock Boundary Policy
 *
 * Mendefinisikan batas mutlak antara:
 * - ZONA A (IMMUTABLE LOCKED CORE): Seluruh kernel, database schema, security perimeter,
 *   modul built-in, default theme, dan 8 platform plugins bawaan.
 * - ZONA B (ZERO-TOUCH EXTENSIBLE ZONE): Plugin kustom (`apps/cms-api/src/plugins/<custom>/**`),
 *   tema kustom (`apps/cms-api/src/themes/<custom>/**`), `registry.generated.ts`,
 *   boilerplate (`starter`, `collections-demo`), serta aplikasi downstream berbasis `createCmsMuApp()`.
 *
 * 100% Edge/Workers/Browser compatible (zero `node:fs` dependency).
 */

import type { ExtensionType } from "./extension-protocol";

/**
 * Direktori Core Engine yang terkunci penuh (SHA-256 + Anti-Injection Guard).
 * Tidak ada berkas yang boleh dimodifikasi, dihapus, atau disisipkan di bawah prefiks ini
 * ketika menambahkan fitur atau modul kustom.
 */
export const LOCKED_CORE_PREFIXES: readonly string[] = Object.freeze([
  "packages/core/src/",
  "packages/db/src/",
  "packages/schema-sdui/src/",
  "apps/cms-api/src/core/",
  "apps/cms-api/src/middleware/",
  "apps/cms-api/src/storage/",
  "apps/cms-api/src/registry/",
  "apps/cms-api/src/services/",
  "apps/cms-api/src/addons/",
  "apps/cms-api/src/modules/",
  "apps/cms-api/src/themes/default/",
  "apps/cms-api/src/plugins/analytics/",
  "apps/cms-api/src/plugins/byoc-deployer/",
  "apps/cms-api/src/plugins/collections/",
  "apps/cms-api/src/plugins/content/",
  "apps/cms-api/src/plugins/extensions-market/",
  "apps/cms-api/src/plugins/hyperdrive-engine/",
  "apps/cms-api/src/plugins/queues/",
  "apps/cms-api/src/plugins/theme-editor/",
]);

/**
 * Berkas tunggal Core Engine di luar prefiks direktori yang ikut dikunci SHA-256.
 */
export const LOCKED_CORE_EXACT_FILES: readonly string[] = Object.freeze([
  "apps/cms-api/src/index.ts",
  "apps/cms-api/src/worker.ts",
  "apps/cms-api/src/types.ts",
  "apps/cms-api/src/migration.ts",
  "apps/cms-api/src/plugins/index.ts",
  "apps/cms-api/src/themes/types.ts",
  "apps/cms-api/src/themes/registry.ts",
  "apps/web/src/utils/honoHandler.ts",
]);

/**
 * Berkas metadata/guard pengunci yang dilarang ditimpa oleh ekstensi apa pun.
 */
export const LOCKED_CORE_GUARD_FILES: readonly string[] = Object.freeze([
  "core-lock.json",
  "scripts/verify-core-lock.mjs",
  "scripts/generate-registries.mjs",
]);

/**
 * ID plugin bawaan Core Platform yang dicadangkan (tidak boleh ditimpa oleh ekstensi pihak ketiga).
 */
export const RESERVED_CORE_PLUGIN_IDS = new Set<string>([
  "analytics",
  "analytics-plugin",
  "byoc-deployer",
  "collections",
  "collections-plugin",
  "content",
  "content-plugin",
  "extensions-market",
  "extensions-market-plugin",
  "hyperdrive-engine",
  "queues",
  "queues-plugin",
  "theme-editor",
  "theme-editor-plugin",
]);

/**
 * ID tema bawaan Core Platform yang dicadangkan.
 */
export const RESERVED_CORE_THEME_IDS = new Set<string>(["default"]);

/**
 * Normalisasi path relatif menjadi POSIX tanpa leading `./` atau `/`.
 */
export function normalizeRepoRelPath(rawPath: string): string {
  return String(rawPath ?? "")
    .replace(/\\/g, "/")
    .replace(/^\/+/, "")
    .replace(/^\.\//, "");
}

/**
 * Mengecek apakah suatu path relatif berada di dalam Zona A (Immutable Locked Core).
 */
export function isLockedCorePath(rawPath: string): boolean {
  const normalized = normalizeRepoRelPath(rawPath);
  if (!normalized) return false;

  if (
    LOCKED_CORE_EXACT_FILES.includes(normalized) ||
    LOCKED_CORE_GUARD_FILES.includes(normalized)
  ) {
    return true;
  }

  return LOCKED_CORE_PREFIXES.some(
    prefix => normalized === prefix.slice(0, -1) || normalized.startsWith(prefix)
  );
}

/**
 * Mengecek apakah ID ekstensi menabrak ID Core Platform yang dicadangkan.
 */
export function isReservedCoreExtensionId(
  type: ExtensionType,
  extensionId: string
): boolean {
  const cleanId = String(extensionId ?? "")
    .trim()
    .toLowerCase();
  if (!cleanId) return false;
  return type === "plugin"
    ? RESERVED_CORE_PLUGIN_IDS.has(cleanId)
    : RESERVED_CORE_THEME_IDS.has(cleanId);
}

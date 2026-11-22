/**
 * 🕒 CMSMu Canonical ISO-8601 Timestamp Utilities (`@cmsmu/db`)
 *
 * Memastikan seluruh mutasi Drizzle menggunakan UTC ISO-8601 deterministik
 * (menghindari evaluasi statis `default(String(Date.now()))` tanpa menyentuh `schema.ts` terkunci).
 */

const ISO_8601_PREFIX_REGEX = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/;

export function nowIso(): string {
  return new Date().toISOString();
}

export function isIsoTimestamp(value: unknown): boolean {
  return typeof value === "string" && ISO_8601_PREFIX_REGEX.test(value.trim());
}

export function withInsertTimestamps<T extends Record<string, unknown>>(
  data: T,
  explicitCreatedAt?: string
): T & { createdAt: string; updatedAt: string } {
  const ts = nowIso();
  return {
    ...data,
    createdAt:
      explicitCreatedAt && explicitCreatedAt.trim() !== ""
        ? explicitCreatedAt.trim()
        : ts,
    updatedAt: ts,
  };
}

export function withUpdateTimestamp<T extends Record<string, unknown>>(
  data: T
): T & { updatedAt: string } {
  return {
    ...data,
    updatedAt: nowIso(),
  };
}

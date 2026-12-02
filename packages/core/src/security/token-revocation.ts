/**
 * 🔒 CMSMu Core Zero-D1-Read Token Revocation Engine
 *
 * Mencabut seluruh JWT milik user tertentu (saat ganti password, ubah role, atau hapus akun)
 * menggunakan L1 RAM Isolate Cache (TTL 15s) + L2 Workers KV (`SESSION` / `CACHE`).
 * 0 D1 Rows Read & 0 D1 Rows Written!
 */

const RAM_CACHE_TTL_MS = 15_000;
const RAM_CACHE_MAX_ENTRIES = 2_000;
const KV_REVOCATION_TTL_SECONDS = 31 * 24 * 60 * 60; // 31 hari (> max JWT TTL)
const KV_PREFIX = "cmsmu:revoked_before:";

interface RamEntry {
  revokedBeforeMs: number;
  expiresAt: number;
}

const revocationRamCache = new Map<string, RamEntry>();

function getRevocationKv(env?: any): any {
  if (!env || typeof env !== "object") return null;
  return env.SESSION || env.CACHE || env.cmsmu_cache || null;
}

function setRamEntry(key: string, revokedBeforeMs: number): void {
  if (revocationRamCache.size >= RAM_CACHE_MAX_ENTRIES) {
    const oldestKey = revocationRamCache.keys().next().value;
    if (oldestKey !== undefined) revocationRamCache.delete(oldestKey);
  }
  revocationRamCache.set(key, {
    revokedBeforeMs,
    expiresAt: Date.now() + RAM_CACHE_TTL_MS,
  });
}

function getScopeKey(env: any, userId: number | string): string {
  // Pisahkan cache per KV atau DB instance (penting untuk isolasi multi-tenant & multi-test di Node)
  const scopeObj =
    getRevocationKv(env) ||
    (env && typeof env === "object" ? env.DB : null);
  if (scopeObj && typeof scopeObj === "object") {
    let scopeId = kvScopeIds.get(scopeObj);
    if (!scopeId) {
      scopeId = ++kvScopeSeq;
      kvScopeIds.set(scopeObj, scopeId);
    }
    return `${scopeId}:${String(userId)}`;
  }
  return `mem:${String(userId)}`;
}

const kvScopeIds = new WeakMap<object, number>();
let kvScopeSeq = 0;

/**
 * Mencabut seluruh token milik `userId` yang diterbitkan sebelum `revokedAtMs`.
 */
export async function revokeUserTokens(
  env: any,
  userId: number | string,
  revokedAtMs: number = Date.now()
): Promise<number> {
  if (userId === undefined || userId === null || String(userId).trim() === "") {
    return 0;
  }
  const tsMs = Number.isFinite(revokedAtMs) && revokedAtMs > 0 ? Math.floor(revokedAtMs) : Date.now();
  const scopeKey = getScopeKey(env, userId);
  setRamEntry(scopeKey, tsMs);

  const kv = getRevocationKv(env);
  if (kv && typeof kv.put === "function") {
    try {
      await kv.put(`${KV_PREFIX}${String(userId)}`, String(tsMs), {
        expirationTtl: KV_REVOCATION_TTL_SECONDS,
      });
    } catch (err) {
      console.warn("[TokenRevocation] KV put failed (RAM cache active):", err);
    }
  }
  return tsMs;
}

/**
 * Mengambil timestamp ms batas pencabutan terakhir untuk `userId` (0 bila belum pernah dicabut).
 */
export async function getUserRevokedBeforeMs(
  env: any,
  userId: number | string
): Promise<number> {
  if (userId === undefined || userId === null || String(userId).trim() === "") {
    return 0;
  }
  const now = Date.now();
  const scopeKey = getScopeKey(env, userId);
  const cached = revocationRamCache.get(scopeKey);
  if (cached && cached.expiresAt > now) {
    return cached.revokedBeforeMs;
  }

  const kv = getRevocationKv(env);
  if (kv && typeof kv.get === "function") {
    try {
      const raw = await kv.get(`${KV_PREFIX}${String(userId)}`);
      const parsed = raw ? Number(raw) : 0;
      const val = Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
      setRamEntry(scopeKey, val);
      return val;
    } catch {
      return 0;
    }
  }

  return 0;
}

/**
 * Memeriksa apakah token JWT milik `userId` telah dicabut.
 * Mendukung presisi milidetik (`iatMs`) sekaligus kompatibel penuh dengan JWT standar (`iat` detik).
 */
export async function isTokenRevoked(
  env: any,
  userId: number | string,
  tokenIatSec?: number,
  tokenIatMs?: number
): Promise<boolean> {
  const revokedBeforeMs = await getUserRevokedBeforeMs(env, userId);
  if (!revokedBeforeMs) return false;

  if (typeof tokenIatMs === "number" && Number.isFinite(tokenIatMs) && tokenIatMs > 0) {
    return tokenIatMs < revokedBeforeMs;
  }
  if (typeof tokenIatSec === "number" && Number.isFinite(tokenIatSec) && tokenIatSec > 0) {
    return tokenIatSec * 1000 <= revokedBeforeMs;
  }
  // Token tanpa klaim iat setelah user dicabut -> fail-closed
  return true;
}

/**
 * Reset L1 RAM cache (khusus pengujian unit/E2E).
 */
export function resetTokenRevocationRamCache(): void {
  revocationRamCache.clear();
}

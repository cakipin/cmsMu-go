import { sign, verify } from "hono/jwt";

export const ITERATIONS = 100_000;
export const DEFAULT_JWT_TTL_SECONDS = 60 * 60 * 24 * 7; // 7 hari

export const DEFAULT_JWT_SECRET =
  "cmsmu-core-secret-key-2026-auth-jwt-token-engine";

const PROHIBITED_WEAK_SECRETS = new Set([
  "labmu_rahasia",
  "default_secret",
  "secret",
  "admin",
]);

/**
 * Mengambil masa berlaku JWT (detik). Default 7 hari, dapat dikonfigurasi via `JWT_TTL_SECONDS`.
 */
export function getJwtTtlSeconds(env?: any): number {
  const raw = Number(
    env?.JWT_TTL_SECONDS || (globalThis as any).process?.env?.JWT_TTL_SECONDS
  );
  if (Number.isFinite(raw) && raw >= 300) {
    return Math.min(Math.floor(raw), 60 * 60 * 24 * 30);
  }
  return DEFAULT_JWT_TTL_SECONDS;
}

/**
 * Mengambil JWT_SECRET dengan fallback aman ke DEFAULT_JWT_SECRET
 * apabila belum dikonfigurasi di Cloudflare Pages environment (menjaga kompatibilitas Staging/cmsMu-go),
 * serta menolak kunci lemah yang diketahui publik.
 */
export function getJwtSecret(env?: any): string {
  const secret =
    env?.JWT_SECRET ||
    (globalThis as any).process?.env?.JWT_SECRET;

  const requireStrict =
    String(env?.CMSMU_STRICT_SECRETS || env?.REQUIRE_JWT_SECRET || "")
      .toLowerCase() === "true";

  if (!secret || typeof secret !== "string" || secret.trim() === "") {
    if (requireStrict) {
      throw new Error(
        "[SECURITY_MISSING_JWT_SECRET] Variabel JWT_SECRET wajib dikonfigurasi pada mode produksi ketat."
      );
    }
    console.warn(
      "⚠️ [SECURITY WARNING] Variabel JWT_SECRET belum dikonfigurasi di Cloudflare! Menggunakan DEFAULT_JWT_SECRET (segera set secret JWT_SECRET minimal 32 karakter acak)."
    );
    return DEFAULT_JWT_SECRET;
  }

  const cleanSecret = secret.trim();
  if (PROHIBITED_WEAK_SECRETS.has(cleanSecret) || cleanSecret.length < 16) {
    const isTest = (globalThis as any).process?.env?.NODE_ENV === "test";
    if (!isTest) {
      throw new Error(
        "[SECURITY_WEAK_SECRET] Variabel JWT_SECRET menggunakan nilai lemah atau default publik yang tidak aman!"
      );
    }
  }

  return cleanSecret;
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map(b => b.toString(16).padStart(2, "0"))
    .join("");
}

function hexToBytes(hex: string): Uint8Array {
  const cleanHex = hex.trim();
  const bytes = new Uint8Array(cleanHex.length / 2);
  for (let i = 0; i < cleanHex.length; i += 2) {
    bytes[i / 2] = parseInt(cleanHex.substring(i, i + 2), 16);
  }
  return bytes;
}

export function timingSafeEqual(a: string, b: string): boolean {
  if (typeof a !== "string" || typeof b !== "string") return false;
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

/**
 * SHA-256 Digest (Kompatibel untuk hashing legacy & verifikasi manifest)
 */
export async function sha256(
  message: string,
  salt: string = ""
): Promise<string> {
  const salted = salt ? `${message}:${salt}` : message;
  const msgBuffer = new TextEncoder().encode(salted);
  const hashBuffer = await crypto.subtle.digest("SHA-256", msgBuffer);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  return bytesToHex(new Uint8Array(hashArray));
}

/**
 * 🔒 PBKDF2 Password Hashing (Web Crypto API)
 * Format tersimpan: pbkdf2$sha256$100000$<salt_hex>$<hash_hex>
 */
export async function hashPasswordPbkdf2(
  password: string,
  saltHex?: string,
  iterations: number = ITERATIONS
): Promise<string> {
  const safeIters = Number.isInteger(iterations)
    ? Math.min(Math.max(iterations, 10_000), 500_000)
    : ITERATIONS;
  const salt = saltHex
    ? hexToBytes(saltHex)
    : crypto.getRandomValues(new Uint8Array(16));
  const enc = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey(
    "raw",
    enc.encode(password),
    { name: "PBKDF2" },
    false,
    ["deriveBits"]
  );
  const derivedBits = await crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      salt: salt as BufferSource,
      iterations: safeIters,
      hash: "SHA-256",
    },
    keyMaterial,
    256
  );
  const hashHex = bytesToHex(new Uint8Array(derivedBits));
  const currentSaltHex = bytesToHex(salt);
  return `pbkdf2$sha256$${safeIters}$${currentSaltHex}$${hashHex}`;
}

/**
 * Verifikasi password dengan dukungan migrasi transparan:
 * - PBKDF2 (format modern, menghormati jumlah iterasi tersimpan)
 * - SHA-256 (format lama -> tandai needsRehash)
 * - Plaintext warisan (HANYA untuk string non-hash — Anti Pass-the-Hash!)
 */
export async function verifyPassword(
  password: string,
  storedHash: string
): Promise<{ valid: boolean; needsRehash: boolean }> {
  if (!storedHash || !password) return { valid: false, needsRehash: false };

  // 1. Format PBKDF2 Modern
  if (storedHash.startsWith("pbkdf2$sha256$")) {
    const parts = storedHash.split("$");
    if (parts.length === 5) {
      const iters = parseInt(parts[2], 10);
      const saltHex = parts[3];
      const expectedHashHex = parts[4];
      if (!Number.isInteger(iters) || iters < 10_000 || !saltHex || !expectedHashHex) {
        return { valid: false, needsRehash: false };
      }
      const actualFull = await hashPasswordPbkdf2(password, saltHex, iters);
      const actualHashHex = actualFull.split("$")[4];
      const valid = timingSafeEqual(expectedHashHex, actualHashHex);
      const needsRehash = iters < ITERATIONS;
      return { valid, needsRehash };
    }
    return { valid: false, needsRehash: false };
  }

  // 2. Format SHA-256 Lama (64 hex chars)
  const isSha256Hex = /^[a-f0-9]{64}$/i.test(storedHash);
  if (isSha256Hex) {
    const legacyHashed = await sha256(password);
    if (timingSafeEqual(legacyHashed.toLowerCase(), storedHash.toLowerCase())) {
      return { valid: true, needsRehash: true };
    }
    // Anti Pass-the-Hash: JANGAN lanjut ke plaintext check untuk stored SHA-256 hash!
    return { valid: false, needsRehash: false };
  }

  // 3. Fallback Plaintext Warisan (HANYA untuk non-hash seed sangat lama)
  if (timingSafeEqual(storedHash, password)) {
    return { valid: true, needsRehash: true };
  }

  return { valid: false, needsRehash: false };
}

export async function generateUserToken(
  user: {
    id: number | string;
    username: string;
    name?: string | null;
    role?: string | null;
    avatar?: string | null;
  },
  secret: string = getJwtSecret(),
  ttlSeconds: number = DEFAULT_JWT_TTL_SECONDS
): Promise<string> {
  const nowMs = Date.now();
  const now = Math.floor(nowMs / 1000);
  const payload = {
    id: user.id,
    username: user.username,
    name: user.name || user.username,
    n: user.name || user.username,
    role: user.role || "subscriber",
    avatar: user.avatar || "",
    iat: now,
    iatMs: nowMs,
    exp: now + ttlSeconds,
  };
  return await sign(payload, secret, "HS256");
}

export async function verifyUserToken(
  token: string,
  secret: string = getJwtSecret()
): Promise<any> {
  return await verify(token, secret, "HS256");
}


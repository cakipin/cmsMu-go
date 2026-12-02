/**
 * 🔒 CMSMu Core Cryptographic Authentication Helper
 * Web Crypto API compliant for Cloudflare Workers & Node.js ESM.
 */

export const ITERATIONS = 100_000;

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

export async function sha256(message: string, salt: string = ""): Promise<string> {
  const salted = salt ? `${message}:${salt}` : message;
  const msgBuffer = new TextEncoder().encode(salted);
  const hashBuffer = await crypto.subtle.digest("SHA-256", msgBuffer);
  return bytesToHex(new Uint8Array(hashBuffer));
}

function utf8ToBase64Url(input: string): string {
  const bytes = new TextEncoder().encode(input);
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function base64UrlToUtf8(b64Url: string): string {
  const padded = b64Url.replace(/-/g, "+").replace(/_/g, "/");
  const padLen = (4 - (padded.length % 4)) % 4;
  const binary = atob(padded + "=".repeat(padLen));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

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

export async function signHmacSha256(secret: string, data: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(data));
  return bytesToHex(new Uint8Array(sig));
}

export async function verifyHmacSha256(secret: string, data: string, signatureHex: string): Promise<boolean> {
  const expected = await signHmacSha256(secret, data);
  return timingSafeEqual(expected, signatureHex);
}

export interface UserTokenPayload {
  id: number | string;
  username: string;
  n: string;
  role: string;
  avatar: string;
  iat: number;
  iatMs?: number;
  exp?: number;
}

const PROHIBITED_CORE_SECRETS = new Set([
  "labmu_rahasia",
  "default_secret",
  "secret",
  "admin",
  "cmsmu-hmac-core-token-key-2027",
  "cmsmu-core-secret-key-2026-auth-jwt-token-engine",
]);

function assertExplicitStrongSecret(secret?: string): string {
  const procEnv = (globalThis as any).process?.env || {};
  const resolved = secret ?? procEnv.JWT_SECRET ?? procEnv.SESSION_SECRET ?? "";
  const clean = typeof resolved === "string" ? resolved.trim() : "";
  if (!clean) {
    throw new Error("[SECURITY_MISSING_JWT_SECRET] Explicit signing secret is required.");
  }
  if (clean.length < 32 || PROHIBITED_CORE_SECRETS.has(clean)) {
    throw new Error("[SECURITY_WEAK_SECRET] Signing secret must be >= 32 random chars and non-default.");
  }
  return clean;
}

/**
 * Membuat token bertanda-tangan kriptografis HMAC-SHA256 (format: base64payload.signatureHex)
 * Fail-Closed: wajib menyertakan secret eksplisit atau `JWT_SECRET` env (>= 32 karakter).
 */
export async function generateUserToken(
  user: {
    id: number | string;
    username: string;
    name?: string | null;
    role?: string | null;
    avatar?: string | null;
  },
  secret?: string,
  ttlSeconds: number = 86400 * 7
): Promise<string> {
  const validSecret = assertExplicitStrongSecret(secret);
  const nowMs = Date.now();
  const nowSec = Math.floor(nowMs / 1000);
  const payload: UserTokenPayload = {
    id: user.id,
    username: user.username,
    n: user.name || user.username,
    role: user.role || "subscriber",
    avatar: user.avatar || "",
    iat: nowSec,
    iatMs: nowMs,
    exp: nowSec + ttlSeconds,
  };
  const b64 = utf8ToBase64Url(JSON.stringify(payload));
  const signature = await signHmacSha256(validSecret, b64);
  return `${b64}.${signature}`;
}

/**
 * Memverifikasi integritas dan masa berlaku token bertanda-tangan HMAC-SHA256.
 * Fail-Closed: wajib menyertakan secret eksplisit atau `JWT_SECRET` env (>= 32 karakter).
 */
export async function verifyUserToken(
  token: string,
  secret?: string
): Promise<UserTokenPayload | null> {
  const validSecret = assertExplicitStrongSecret(secret);
  try {
    if (!token || !token.includes(".")) return null;
    const [b64, signature] = token.trim().split(".");
    if (!b64 || !signature) return null;

    const isValid = await verifyHmacSha256(validSecret, b64, signature);
    if (!isValid) return null;

    const jsonStr = base64UrlToUtf8(b64);
    const payload = JSON.parse(jsonStr) as UserTokenPayload;
    if (!payload || !payload.id) return null;

    if (payload.exp && payload.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }

    return payload;
  } catch {
    return null;
  }
}

/**
 * 🛡️ CMSMu Core Outer Edge Security Perimeter (`wrapEdgeSecurity`)
 *
 * Membungkus entrypoint Cloudflare Worker (`worker.ts`) & Cloudflare Pages (`honoHandler.ts`)
 * secara ZERO-TOUCH terhadap berkas terkunci `apps/cms-api/src/index.ts` (`core-lock.json`):
 * 1. Exact-Match Dynamic CORS (menutup bypass `.includes()` + mendukung `env.ALLOWED_ORIGINS`)
 * 2. Sliding-Window Rate Limiter pada `POST /api/users/login` & `/api/users/register` (KV + RAM)
 * 3. Exact `/login` Substring Bypass Guard pada `/api/*`
 * 4. Optional Fail-Closed HMAC-SHA256 pada endpoint OTA client telemetry
 * 5. Perimeter Token Revocation Guard (menutup juga rute `authMiddleware`/`adminOnlyMiddleware` terkunci)
 */

import { sha256, verifyHmacSha256 } from "../services/auth/auth.helper";
import { isTokenRevoked } from "./token-revocation";

const DEFAULT_ALLOWED_EXACT_ORIGINS = new Set(["https://cms.labmu.dev"]);
const CMSMU_PAGES_HOST_REGEX = /^([a-z0-9-]+\.)?cmsmu\.pages\.dev$/i;
const RATE_LIMIT_WINDOW_SECONDS = 60;
const RATE_LIMIT_MAX_RAM_ENTRIES = 2_000;

interface RateLimitEntry {
  count: number;
  windowId: number;
}

const rateLimitRam = new Map<string, RateLimitEntry>();
const kvRlScopeIds = new WeakMap<object, number>();
let kvRlScopeSeq = 0;

function getRateLimitKv(env?: any): any {
  if (!env || typeof env !== "object") return null;
  return env.SESSION || env.CACHE || env.cmsmu_cache || null;
}

function getKvScopeTag(env: any): string {
  const kv = getRateLimitKv(env);
  if (kv && typeof kv === "object") {
    let id = kvRlScopeIds.get(kv);
    if (!id) {
      id = ++kvRlScopeSeq;
      kvRlScopeIds.set(kv, id);
    }
    return String(id);
  }
  return "mem";
}

/**
 * Validasi origin CORS secara exact URL origin (anti-substring bypass seperti `cms.labmu.dev.evil.com`).
 */
export function isAllowedCorsOrigin(
  originHeader: string | null | undefined,
  requestOrigin: string,
  env?: any
): boolean {
  if (!originHeader || typeof originHeader !== "string") return false;

  let parsed: URL;
  try {
    parsed = new URL(originHeader.trim());
  } catch {
    return false;
  }

  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return false;
  }

  const normalizedOrigin = parsed.origin;
  if (normalizedOrigin === requestOrigin) return true;
  if (DEFAULT_ALLOWED_EXACT_ORIGINS.has(normalizedOrigin)) return true;

  if (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1") {
    return true;
  }

  if (parsed.protocol === "https:" && CMSMU_PAGES_HOST_REGEX.test(parsed.hostname)) {
    return true;
  }

  const rawAllowed = String(env?.ALLOWED_ORIGINS || "").trim();
  if (rawAllowed) {
    for (const part of rawAllowed.split(",")) {
      const candidate = part.trim();
      if (!candidate) continue;
      try {
        if (new URL(candidate).origin === normalizedOrigin) {
          return true;
        }
      } catch {
        // Abaikan entri env yang tidak valid
      }
    }
  }

  return false;
}

function isPublicWildcardCorsPath(pathname: string, method: string): boolean {
  if (pathname.startsWith("/api/public/") || pathname === "/api/public") return true;
  if (pathname.startsWith("/uploads/")) return true;
  if ((method === "GET" || method === "HEAD") && pathname.startsWith("/api/posts")) {
    return true;
  }
  return false;
}

function extractRawTokenFromRequest(request: Request): string {
  const authHeader = request.headers.get("Authorization");
  if (authHeader) {
    const clean = authHeader.replace(/^Bearer\s+/i, "").trim();
    const lower = clean.toLowerCase();
    if (clean && lower !== "null" && lower !== "undefined") {
      return clean;
    }
  }
  const cookieHeader = request.headers.get("Cookie") || "";
  if (cookieHeader) {
    for (const part of cookieHeader.split(";")) {
      const p = part.trim();
      if (p.startsWith("labmu_token=")) {
        const rawCookie = p.slice(12);
        let val = "";
        try {
          val = decodeURIComponent(rawCookie).trim();
        } catch {
          return "";
        }
        const lower = val.toLowerCase();
        if (val && lower !== "null" && lower !== "undefined") {
          return val;
        }
      }
    }
  }
  return "";
}

function decodeJwtPayloadUnsafe(token: string): Record<string, any> | null {
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  try {
    const padded = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const padLen = (4 - (padded.length % 4)) % 4;
    const json = atob(padded + "=".repeat(padLen));
    const parsed = JSON.parse(json);
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

function stripSessionCookie(request: Request): Request {
  const cookieHeader = request.headers.get("Cookie") || "";
  if (!cookieHeader) return request;
  const filtered = cookieHeader
    .split(";")
    .map(p => p.trim())
    .filter(p => p && !p.startsWith("labmu_token="))
    .join("; ");
  const headers = new Headers(request.headers);
  if (filtered) headers.set("Cookie", filtered);
  else headers.delete("Cookie");
  return new Request(request, { headers });
}

/**
 * Sliding-window rate limiter untuk endpoint autentikasi sensitif (login/register).
 */
export async function checkAuthRateLimit(
  request: Request,
  env?: any
): Promise<{ allowed: boolean; remaining: number; retryAfterSeconds: number }> {
  const rawMax = Number(env?.AUTH_RATE_LIMIT_MAX || 10);
  const maxReq = Number.isFinite(rawMax) ? Math.min(Math.max(Math.floor(rawMax), 3), 1000) : 10;

  const rawIp =
    request.headers.get("cf-connecting-ip") ||
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    request.headers.get("x-real-ip") ||
    "unknown";

  const ipHash = (await sha256(rawIp, "cmsmu-rl-v1")).slice(0, 24);
  const windowId = Math.floor(Date.now() / (RATE_LIMIT_WINDOW_SECONDS * 1000));
  const ramKey = `${getKvScopeTag(env)}:${ipHash}`;
  const kvKey = `cmsmu:rl:auth:${ipHash}:${windowId}`;

  const kv = getRateLimitKv(env);
  let count = 0;

  if (kv && typeof kv.get === "function" && typeof kv.put === "function") {
    try {
      const existingRaw = await kv.get(kvKey);
      const existing = existingRaw ? Number(existingRaw) : 0;
      const ramCurrent = rateLimitRam.get(ramKey);
      const ramCount = ramCurrent && ramCurrent.windowId === windowId ? ramCurrent.count : 0;
      count = Math.max(Number.isFinite(existing) ? existing : 0, ramCount) + 1;
      await kv.put(kvKey, String(count), { expirationTtl: RATE_LIMIT_WINDOW_SECONDS * 2 });
    } catch {
      const prev = rateLimitRam.get(ramKey);
      count = prev && prev.windowId === windowId ? prev.count + 1 : 1;
    }
  } else {
    const prev = rateLimitRam.get(ramKey);
    count = prev && prev.windowId === windowId ? prev.count + 1 : 1;
  }

  if (rateLimitRam.size >= RATE_LIMIT_MAX_RAM_ENTRIES) {
    const oldest = rateLimitRam.keys().next().value;
    if (oldest !== undefined) rateLimitRam.delete(oldest);
  }
  rateLimitRam.set(ramKey, { count, windowId });

  return {
    allowed: count <= maxReq,
    remaining: Math.max(0, maxReq - count),
    retryAfterSeconds: RATE_LIMIT_WINDOW_SECONDS,
  };
}

export function resetEdgePerimeterState(): void {
  rateLimitRam.clear();
}

export type EdgeFetchHandler = (
  request: Request,
  env: any,
  ctx?: any
) => Promise<Response> | Response;

/**
 * Membungkus Hono/Worker fetch handler dengan perimeter keamanan Zero-Touch Core.
 */
export function wrapEdgeSecurity(handler: EdgeFetchHandler): EdgeFetchHandler {
  return async (request: Request, env: any, ctx?: any): Promise<Response> => {
    const reqUrl = new URL(request.url);
    const pathname = reqUrl.pathname;
    const method = request.method.toUpperCase();
    const origin = request.headers.get("Origin");

    // 1. Exact-Match Dynamic CORS untuk /api/* non-publik
    const isProtectedCorsApi =
      pathname.startsWith("/api/") && !isPublicWildcardCorsPath(pathname, method);
    const originAllowed = origin
      ? isAllowedCorsOrigin(origin, reqUrl.origin, env)
      : false;

    if (isProtectedCorsApi && origin) {
      if (!originAllowed && method === "OPTIONS") {
        return new Response(
          JSON.stringify({ success: false, error: "CORS origin not allowed" }),
          {
            status: 403,
            headers: { "Content-Type": "application/json", Vary: "Origin" },
          }
        );
      }
      if (originAllowed && method === "OPTIONS") {
        return new Response(null, {
          status: 204,
          headers: {
            "Access-Control-Allow-Origin": origin,
            "Access-Control-Allow-Credentials": "true",
            "Access-Control-Allow-Methods": "GET,POST,PUT,PATCH,DELETE,OPTIONS",
            "Access-Control-Allow-Headers":
              "Content-Type, Authorization, X-Requested-With, X-CMSMu-Signature",
            "Access-Control-Max-Age": "600",
            Vary: "Origin",
          },
        });
      }
    }

    // 2. Rate Limiter pada POST /api/users/login & POST /api/users/register
    if (
      method === "POST" &&
      (pathname === "/api/users/login" || pathname === "/api/users/register")
    ) {
      const rl = await checkAuthRateLimit(request, env);
      if (!rl.allowed) {
        return new Response(
          JSON.stringify({
            success: false,
            error: "Terlalu banyak percobaan autentikasi. Silakan coba lagi dalam 60 detik.",
          }),
          {
            status: 429,
            headers: {
              "Content-Type": "application/json",
              "Retry-After": String(rl.retryAfterSeconds),
              "X-RateLimit-Remaining": "0",
            },
          }
        );
      }
    }

    // 3. Exact `/login` Substring Bypass Guard (menutup `path.includes("/login")` di locked index.ts)
    if (
      pathname.startsWith("/api/") &&
      pathname.includes("/login") &&
      pathname !== "/api/users/login" &&
      pathname !== "/api/users/login/clear"
    ) {
      const rawToken = extractRawTokenFromRequest(request);
      if (!rawToken) {
        return new Response(
          JSON.stringify({ success: false, error: "Autentikasi diperlukan" }),
          { status: 401, headers: { "Content-Type": "application/json" } }
        );
      }
    }

    // 4. Optional Fail-Closed HMAC pada OTA Client Telemetry
    let forwardRequest = request;
    if (
      method === "POST" &&
      (pathname === "/api/addons/ota/clients/register" ||
        pathname === "/api/addons/ota/clients/heartbeat" ||
        pathname === "/api/addons/ota/clients/report-status") &&
      typeof env?.OTA_CLIENT_HMAC_SECRET === "string" &&
      env.OTA_CLIENT_HMAC_SECRET.trim().length > 0
    ) {
      const signature = (request.headers.get("X-CMSMu-Signature") || "").trim();
      const rawBody = await request.text();
      const valid =
        signature.length > 0 &&
        (await verifyHmacSha256(env.OTA_CLIENT_HMAC_SECRET.trim(), rawBody, signature));
      if (!valid) {
        return new Response(
          JSON.stringify({ success: false, error: "Tanda tangan HMAC OTA tidak valid" }),
          { status: 401, headers: { "Content-Type": "application/json" } }
        );
      }
      forwardRequest = new Request(request.url, {
        method: request.method,
        headers: request.headers,
        body: rawBody,
      });
    }

    // 5. Perimeter Token Revocation Guard (menutup juga rute locked authMiddleware/adminOnlyMiddleware)
    const skipRevocation =
      pathname === "/api/users/login" ||
      pathname === "/api/users/login/clear" ||
      pathname === "/api/users/logout" ||
      pathname === "/api/users/register" ||
      pathname === "/api/users/sso" ||
      pathname === "/api/health" ||
      pathname === "/admin/login" ||
      pathname === "/admin/sso/callback" ||
      pathname === "/login";

    const isPublicReadApi =
      pathname === "/api/users/sso/session" ||
      ((method === "GET" || method === "HEAD") &&
        (pathname.startsWith("/api/public/") ||
          pathname === "/api/public" ||
          pathname === "/api/settings" ||
          pathname === "/api/menus" ||
          pathname.startsWith("/api/comments/") ||
          pathname.startsWith("/api/posts") ||
          pathname.startsWith("/api/pages")));

    if (!skipRevocation && (pathname.startsWith("/api/") || pathname.startsWith("/admin"))) {
      const rawToken = extractRawTokenFromRequest(forwardRequest);
      if (rawToken) {
        const payload = decodeJwtPayloadUnsafe(rawToken);
        if (payload && payload.id !== undefined && payload.id !== null) {
          const revoked = await isTokenRevoked(
            env,
            payload.id,
            typeof payload.iat === "number" ? payload.iat : undefined,
            typeof payload.iatMs === "number" ? payload.iatMs : undefined
          );
          if (revoked) {
            if (pathname.startsWith("/api/") && !isPublicReadApi) {
              return new Response(
                JSON.stringify({
                  success: false,
                  error: "Sesi telah dicabut. Silakan masuk kembali.",
                }),
                { status: 401, headers: { "Content-Type": "application/json" } }
              );
            }
            forwardRequest = stripSessionCookie(forwardRequest);
          }
        }
      }
    }

    // Teruskan ke core handler
    const upstreamRes = await handler(forwardRequest, env, ctx);

    // 6. Sanitasi / injeksi header CORS pasca-response
    if (isProtectedCorsApi && origin) {
      const headers = new Headers(upstreamRes.headers);
      if (!originAllowed) {
        headers.delete("Access-Control-Allow-Origin");
        headers.delete("Access-Control-Allow-Credentials");
        headers.delete("Access-Control-Allow-Headers");
        headers.delete("Access-Control-Allow-Methods");
      } else {
        headers.set("Access-Control-Allow-Origin", origin);
        headers.set("Access-Control-Allow-Credentials", "true");
        headers.append("Vary", "Origin");
      }
      return new Response(upstreamRes.body, {
        status: upstreamRes.status,
        statusText: upstreamRes.statusText,
        headers,
      });
    }

    return upstreamRes;
  };
}

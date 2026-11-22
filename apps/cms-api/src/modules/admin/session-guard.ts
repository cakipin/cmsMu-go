import type { Context } from "hono";
import { getDb, plugins as pluginsTable } from "@cmsmu/db";
import { resolveVerifiedUser, type UserRole } from "../../middleware/rbac";
import { CORE_VERSION } from "../../addons/ota/services/ota.service";

export interface CmsBootstrapUser {
  id: number;
  username: string;
  name: string;
  email: string;
  role: UserRole;
  avatar: string;
}

export interface CmsBootstrapPayload {
  authenticated: boolean;
  coreVersion: string;
  user: CmsBootstrapUser | null;
  activePlugins: Record<string, boolean>;
}

export type AdminSsrSessionResult =
  | { ok: true; bootstrap: CmsBootstrapPayload }
  | { ok: false; response: Response };

export const ALLOWED_ADMIN_ROLES: ReadonlySet<UserRole> = new Set([
  "superadmin",
  "admin",
  "editor",
  "author",
]);

const ACTIVE_PLUGINS_TTL_MS = 15 * 1000;
const pluginMapCacheByDb = new WeakMap<
  object,
  { map: Record<string, boolean>; expiry: number }
>();

/**
 * Validasi ketat path redirect agar hanya menerima relative path same-origin (anti Open Redirect).
 */
export function sanitizeRelativeRedirectPath(rawPath: string): string {
  const candidate = String(rawPath || "").trim();
  if (
    !candidate ||
    !candidate.startsWith("/") ||
    candidate.startsWith("//") ||
    candidate.startsWith("/\\") ||
    /[\r\n\0]/.test(candidate)
  ) {
    return "/admin";
  }
  return candidate;
}

/**
 * Ambil peta status plugin aktif (fail-closed: hanya 'content-plugin' default aktif).
 * Dilindungi WeakMap RAM cache 15 detik per binding D1 agar nyaris 0 D1 read pada SSR berulang.
 */
export async function getActivePluginsMap(
  dbBinding: any
): Promise<Record<string, boolean>> {
  const fallback: Record<string, boolean> = { "content-plugin": true };
  if (!dbBinding || typeof dbBinding !== "object") {
    return fallback;
  }

  const now = Date.now();
  const cached = pluginMapCacheByDb.get(dbBinding);
  if (cached && cached.expiry > now) {
    return { ...cached.map };
  }

  try {
    const db = getDb(dbBinding);
    const rows = await db
      .select({ id: pluginsTable.id, active: pluginsTable.active })
      .from(pluginsTable)
      .limit(100);

    const map: Record<string, boolean> = {};
    for (const r of rows || []) {
      if (r && r.id) {
        map[String(r.id)] = Number(r.active) === 1;
      }
    }
    if (!("content-plugin" in map)) {
      map["content-plugin"] = true;
    }

    pluginMapCacheByDb.set(dbBinding, {
      map,
      expiry: now + ACTIVE_PLUGINS_TTL_MS,
    });
    return { ...map };
  } catch {
    return fallback;
  }
}

export function buildAnonymousBootstrap(): CmsBootstrapPayload {
  return {
    authenticated: false,
    coreVersion: CORE_VERSION,
    user: null,
    activePlugins: { "content-plugin": true },
  };
}

/**
 * Serialisasi aman untuk injeksi ke dalam <script> (anti </script> XSS breakout).
 * Tidak pernah menerima atau menyertakan JWT, password, maupun secret apa pun.
 */
export function serializeBootstrapPayload(
  bootstrap: CmsBootstrapPayload
): string {
  const safePayload: CmsBootstrapPayload = {
    authenticated: Boolean(bootstrap?.authenticated && bootstrap?.user),
    coreVersion: String(bootstrap?.coreVersion || CORE_VERSION),
    user: bootstrap?.user
      ? {
          id: Number(bootstrap.user.id),
          username: String(bootstrap.user.username || ""),
          name: String(
            bootstrap.user.name || bootstrap.user.username || "Admin"
          ),
          email: String(bootstrap.user.email || ""),
          role: bootstrap.user.role,
          avatar: String(bootstrap.user.avatar || ""),
        }
      : null,
    activePlugins:
      bootstrap?.activePlugins && typeof bootstrap.activePlugins === "object"
        ? bootstrap.activePlugins
        : { "content-plugin": true },
  };

  return JSON.stringify(safePayload)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

/**
 * SSR Edge Auth Gate untuk seluruh rute /admin/* (kecuali /admin/login & /admin/sso/callback).
 * - 0 D1 read untuk verifikasi sesi (murni verifikasi kriptografi HS256 cookie HttpOnly)
 * - Anonim / token invalid -> HTTP 302 /admin/login?redirect=... (0 HTML admin bocor)
 * - Non-staff (subscriber) -> HTTP 302 /@username
 * - Staff valid -> kembalikan payload bootstrap terverifikasi server
 */
export async function resolveAdminSsrSession(
  c: Context
): Promise<AdminSsrSessionResult> {
  c.header("Cache-Control", "private, no-store, no-cache, must-revalidate");
  c.header("Vary", "Cookie, Authorization", { append: true });

  const user = await resolveVerifiedUser(c);
  if (!user) {
    let rawTarget = c.req.path || "/admin";
    try {
      const parsedUrl = new URL(c.req.url);
      rawTarget = `${parsedUrl.pathname}${parsedUrl.search || ""}`;
    } catch {}
    const safeTarget = sanitizeRelativeRedirectPath(rawTarget);
    const loginUrl =
      safeTarget === "/admin"
        ? "/admin/login?redirect=%2Fadmin"
        : `/admin/login?redirect=${encodeURIComponent(safeTarget)}`;
    return {
      ok: false,
      response: c.redirect(loginUrl, 302),
    };
  }

  if (!ALLOWED_ADMIN_ROLES.has(user.role)) {
    const safeUser = encodeURIComponent(user.username || "me");
    return {
      ok: false,
      response: c.redirect(`/@${safeUser}`, 302),
    };
  }

  const activePlugins = await getActivePluginsMap((c.env as any)?.DB);

  return {
    ok: true,
    bootstrap: {
      authenticated: true,
      coreVersion: CORE_VERSION,
      user: {
        id: Number(user.id),
        username: String(user.username || ""),
        name: String(user.name || user.username || "Admin"),
        email: String(user.email || ""),
        role: user.role,
        avatar: String(user.avatar || ""),
      },
      activePlugins,
    },
  };
}

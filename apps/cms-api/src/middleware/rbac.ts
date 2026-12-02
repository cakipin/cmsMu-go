import type { Context, Next } from "hono";
import { verify } from "hono/jwt";
import { isTokenRevoked } from "@cmsmu/core";
import { getJwtSecret } from "../modules/users/auth.helper";

export type UserRole =
  | "subscriber"
  | "author"
  | "editor"
  | "admin"
  | "superadmin";

export const ROLE_HIERARCHY: Record<UserRole, number> = {
  subscriber: 10,
  author: 20,
  editor: 30,
  admin: 40,
  superadmin: 50,
};

const ROLE_ALIASES: Record<string, UserRole> = {
  subscriber: "subscriber",
  subscribe: "subscriber",
  subscriber_pro: "subscriber",
  pro: "subscriber",
  user: "subscriber",
  member: "subscriber",
  author: "author",
  penulis: "author",
  kontributor: "author",
  writer: "author",
  editor: "editor",
  redaktur: "editor",
  admin: "admin",
  administrator: "admin",
  superadmin: "superadmin",
  super_admin: "superadmin",
};

export function normalizeUserRole(rawRole: unknown): UserRole {
  const key = String(rawRole || "subscriber").toLowerCase().trim();
  if (key in ROLE_ALIASES) {
    return ROLE_ALIASES[key];
  }
  return key in ROLE_HIERARCHY ? (key as UserRole) : "subscriber";
}

export interface AuthUser {
  id: number;
  username: string;
  name: string;
  email?: string;
  role: UserRole;
  avatar?: string;
  [key: string]: any;
}

/**
 * Ekstraksi token dari Header Authorization (Bearer) atau Cookie (labmu_token)
 * Mengabaikan literal "null" / "undefined" agar fallback cookie HttpOnly tetap berfungsi.
 */
export function extractAuthToken(c: Context): string {
  const authHeader = c.req.header("Authorization");
  if (authHeader) {
    const clean = authHeader.replace(/^Bearer\s+/i, "").trim();
    const lower = clean.toLowerCase();
    if (clean && lower !== "null" && lower !== "undefined") {
      return clean;
    }
  }

  const cookieHeader = c.req.header("Cookie") || "";
  if (cookieHeader) {
    const parts = cookieHeader.split(";");
    for (let i = 0; i < parts.length; i++) {
      const p = parts[i].trim();
      if (p.indexOf("labmu_token=") === 0) {
        let cookieVal = "";
        try {
          cookieVal = decodeURIComponent(p.substring(12)).trim();
        } catch {
          return "";
        }
        const lower = cookieVal.toLowerCase();
        if (cookieVal && lower !== "null" && lower !== "undefined") {
          return cookieVal;
        }
      }
    }
  }

  return "";
}

/**
 * Resolusi identitas pengguna terverifikasi secara aman menggunakan signature HS256
 */
export async function resolveVerifiedUser(c: Context): Promise<AuthUser | null> {
  // Cek apakah sudah ada di context sebelumnya (misal dari authMiddleware global)
  const existing = c.get("user" as never) as AuthUser | undefined;
  if (existing && existing.id && existing.role) {
    const revoked = await isTokenRevoked(
      c.env,
      existing.id,
      typeof existing.iat === "number" ? existing.iat : undefined,
      typeof existing.iatMs === "number" ? existing.iatMs : undefined
    );
    if (revoked) {
      c.set("user" as never, undefined as never);
      return null;
    }
    const normalizedRole = normalizeUserRole(existing.role);
    if (existing.role !== normalizedRole) {
      const normalizedUser: AuthUser = { ...existing, role: normalizedRole };
      c.set("user" as never, normalizedUser as never);
      return normalizedUser;
    }
    return existing;
  }

  const token = extractAuthToken(c);
  if (!token) return null;

  try {
    const secret = getJwtSecret(c.env);
    const payload = (await verify(token, secret, "HS256")) as any;

    if (!payload || typeof payload !== "object" || !payload.id) {
      return null;
    }

    const revoked = await isTokenRevoked(
      c.env,
      payload.id,
      typeof payload.iat === "number" ? payload.iat : undefined,
      typeof payload.iatMs === "number" ? payload.iatMs : undefined
    );
    if (revoked) {
      return null;
    }

    const role = normalizeUserRole(payload.role);

    const user: AuthUser = {
      id: Number(payload.id),
      username: String(payload.username || ""),
      name: String(payload.name || payload.n || payload.username || "User"),
      email: payload.email ? String(payload.email) : "",
      role,
      avatar: payload.avatar || payload.a || "",
      iat: typeof payload.iat === "number" ? payload.iat : undefined,
      iatMs: typeof payload.iatMs === "number" ? payload.iatMs : undefined,
    };

    c.set("user" as never, user as never);
    return user;
  } catch {
    return null;
  }
}

/**
 * Middleware Autentikasi Opsional (Context-Aware Reader)
 * Jika caller membawa token valid, pasang context `user`.
 * Selalu pasang header `Vary: Authorization, Cookie` agar CDN tidak menyajikan draft editorial ke publik.
 */
export const optionalAuthMiddleware = async (c: Context, next: Next) => {
  c.header("Vary", "Authorization, Cookie", { append: true });
  await resolveVerifiedUser(c);
  await next();
};

/**
 * Middleware Autentikasi Wajib (Minimal login apa saja)
 */
export const requireAuthMiddleware = async (c: Context, next: Next) => {
  const user = await resolveVerifiedUser(c);
  if (!user) {
    return c.json(
      {
        success: false,
        error: "Autentikasi diperlukan. Silakan masuk terlebih dahulu.",
      },
      401
    );
  }
  await next();
};

/**
 * Middleware RBAC berbasis Hierarki Peran Minimal (misal: "editor" mencakup editor, admin, superadmin)
 */
export function requireMinRole(minRole: UserRole) {
  const minLevel = ROLE_HIERARCHY[minRole] || 10;

  return async (c: Context, next: Next) => {
    const user = await resolveVerifiedUser(c);
    if (!user) {
      return c.json(
        {
          success: false,
          error: "Autentikasi diperlukan. Token tidak ditemukan atau telah kedaluwarsa.",
        },
        401
      );
    }

    const userLevel = ROLE_HIERARCHY[user.role] || 10;
    if (userLevel < minLevel) {
      return c.json(
        {
          success: false,
          error: `Akses ditolak: Operasi ini memerlukan peran minimal '${minRole}'.`,
          currentRole: user.role,
        },
        403
      );
    }

    await next();
  };
}

/**
 * Middleware RBAC berbasis Daftar Peran Tertentu (Exact Allowed Roles)
 */
export function requireRoles(allowedRoles: UserRole[]) {
  return async (c: Context, next: Next) => {
    const user = await resolveVerifiedUser(c);
    if (!user) {
      return c.json(
        {
          success: false,
          error: "Autentikasi diperlukan. Token tidak ditemukan atau telah kedaluwarsa.",
        },
        401
      );
    }

    if (!allowedRoles.includes(user.role)) {
      return c.json(
        {
          success: false,
          error: "Akses ditolak: Anda tidak memiliki wewenang untuk aksi ini.",
          currentRole: user.role,
        },
        403
      );
    }

    await next();
  };
}

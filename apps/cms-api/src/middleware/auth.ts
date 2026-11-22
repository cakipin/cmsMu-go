import type { Context, Next } from "hono";
import { verify } from "hono/jwt";
import { getJwtSecret } from "../modules/users/auth.helper";
import { extractAuthToken, normalizeUserRole } from "./rbac";

export const authMiddleware = async (c: Context, next: Next) => {
  const token = extractAuthToken(c);

  if (!token) {
    return c.json({ error: "Butuh Login (Header & Cookie Kosong)" }, 401);
  }

  const secret = getJwtSecret(c.env);

  try {
    // Verifikasi Cryptographic Signature HMAC-SHA256 (Anti-Forgery)
    const payload = await verify(token, secret, "HS256");

    if (!payload || typeof payload !== "object" || !payload.id) {
      throw new Error("Payload Token Tidak Valid");
    }

    const normalizedUser = {
      ...payload,
      role: normalizeUserRole((payload as any).role),
    };

    // Set context user agar bisa dipakai di router downstream
    c.set("user", normalizedUser);
    await next();
  } catch (e: any) {
    console.error("Auth Token Verification Failed:", e.message);
    return c.json({ error: "Token Tidak Valid / Telah Kadaluwarsa" }, 401);
  }
};

export const adminOnlyMiddleware = async (c: Context, next: Next) => {
  const token = extractAuthToken(c);

  if (!token) {
    return c.json({ error: "Butuh Login Admin (Header & Cookie Kosong)" }, 401);
  }

  const secret = getJwtSecret(c.env);

  try {
    const payload: any = await verify(token, secret, "HS256");
    if (!payload || typeof payload !== "object" || !payload.id) {
      throw new Error("Payload Token Tidak Valid");
    }

    const role = normalizeUserRole(payload.role);
    if (role !== "admin" && role !== "superadmin") {
      return c.json(
        { error: "Akses Ditolak: Memerlukan Hak Akses Administrator" },
        403
      );
    }

    c.set("user", { ...payload, role });
    await next();
  } catch (e: any) {
    console.error("Admin Auth Failed:", e.message);
    return c.json({ error: "Token Tidak Valid / Telah Kadaluwarsa" }, 401);
  }
};

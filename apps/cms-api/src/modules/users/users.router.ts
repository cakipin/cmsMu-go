import { Hono } from "hono";
import { sign } from "hono/jwt";
import { getDb } from "@cmsmu/db";
import { users as usersTable, mediaMeta } from "@cmsmu/db";
import { eq, or, desc, sql } from "drizzle-orm";
import { getStorageBucket } from "../../storage/r2-adapter";
import { isTokenRevoked, revokeUserTokens } from "@cmsmu/core";
import {
  hashPasswordPbkdf2,
  verifyPassword,
  verifyUserToken,
  getJwtSecret,
  getJwtTtlSeconds,
} from "./auth.helper";
import { adminOnlyMiddleware } from "../../middleware/auth";
import {
  requireAuthMiddleware,
  resolveVerifiedUser,
} from "../../middleware/rbac";
import { processSsoLogin } from "./sso.service";

async function signUserSessionJwt(
  user: {
    id: number | string;
    username: string;
    name?: string | null;
    email?: string | null;
    role?: string | null;
    avatar?: string | null;
  },
  env: any
): Promise<string> {
  const nowMs = Date.now();
  const now = Math.floor(nowMs / 1000);
  const ttlSeconds = getJwtTtlSeconds(env);
  const displayName = user.name || user.username || "User";
  const avatar = user.avatar || "";
  return await sign(
    {
      id: user.id,
      username: user.username || "",
      name: displayName,
      n: displayName,
      email: user.email || "",
      role: user.role || "subscriber",
      avatar,
      a: avatar,
      iat: now,
      iatMs: nowMs,
      exp: now + ttlSeconds,
    },
    getJwtSecret(env),
    "HS256"
  );
}

type Bindings = {
  DB: D1Database;
  SSO_CLIENT_ID: string;
  SSO_CLIENT_SECRET: string;
  JWT_SECRET?: string;
};

const usersRouter = new Hono<{ Bindings: Bindings; Variables: { user?: any } }>();

// ---------------------------------------------------------------------
// 1. GET ALL USERS (ADMIN ONLY)
// ---------------------------------------------------------------------
usersRouter.get("/", adminOnlyMiddleware, async c => {
  try {
    if (!c.env.DB) return c.json({ error: "Database Error" }, 500);
    const db = getDb(c.env.DB);
    const results = await db
      .select({
        id: usersTable.id,
        username: usersTable.username,
        name: usersTable.name,
        email: usersTable.email,
        role: usersTable.role,
        subscription_plan: usersTable.subscriptionPlan,
        subscription_expires_at: usersTable.subscriptionExpiresAt,
        created_at: usersTable.createdAt,
      })
      .from(usersTable)
      .orderBy(desc(usersTable.createdAt))
      .limit(200);
    return c.json({ success: true, data: results || [] });
  } catch (e: any) {
    return c.json({ error: e.message }, 500);
  }
});

// ---------------------------------------------------------------------
// 2. CREATE USER (ADMIN ONLY - POST /)
// ---------------------------------------------------------------------
usersRouter.post("/", adminOnlyMiddleware, async c => {
  try {
    const currentUser = c.get("user");
    const body = await c.req.json().catch(() => null);
    if (!body || typeof body !== "object") {
      return c.json({ error: "Payload JSON tidak valid" }, 400);
    }
    const {
      username,
      password,
      email,
      role,
      name,
      subscription_plan,
      subscription_expires_at,
    } = body;

    if (!username || !password)
      return c.json({ error: "Username & Password wajib diisi" }, 400);

    const targetRole = String(role || "editor").toLowerCase();

    // 🛡️ Anti-Privilege Escalation: Hanya superadmin yang dapat membuat superadmin
    if (targetRole === "superadmin" && currentUser?.role !== "superadmin") {
      return c.json(
        { error: "Akses Ditolak: Hanya Superadmin yang dapat membuat pengguna ber-role Superadmin." },
        403
      );
    }

    const finalPass = await hashPasswordPbkdf2(password);

    const db = getDb(c.env.DB);
    const res = await db
      .insert(usersTable)
      .values({
        username,
        password: finalPass,
        email: email || "",
        role: targetRole,
        name: name || "",
        subscriptionPlan: subscription_plan || null,
        subscriptionExpiresAt: subscription_expires_at || null,
        createdAt: new Date().toISOString(),
      })
      .run();

    if (res.success) {
      return c.json({ success: true, message: "User berhasil dibuat" });
    } else {
      return c.json({ error: "Gagal membuat user" }, 500);
    }
  } catch (e: any) {
    return c.json({ error: "Error: " + e.message }, 500);
  }
});

// ---------------------------------------------------------------------
// 2B. UPDATE PROFILE PASSWORD (PUT /profile-password)
// ---------------------------------------------------------------------
usersRouter.put("/profile-password", async c => {
  try {
    const authHeader = c.req.header("Authorization");
    let token = authHeader ? authHeader.replace(/^Bearer\s+/i, "").trim() : "";

    if (!token) {
      const cookieHeader = c.req.header("Cookie") || "";
      const parts = cookieHeader.split(";");
      for (let i = 0; i < parts.length; i++) {
        const p = parts[i].trim();
        if (p.indexOf("labmu_token=") === 0) {
          try {
            token = decodeURIComponent(p.substring(12));
          } catch {
            return c.json({ error: "Cookie autentikasi tidak valid" }, 401);
          }
          break;
        }
      }
    }

    if (!token) {
      return c.json({ error: "Autentikasi diperlukan" }, 401);
    }

    const payload = await verifyUserToken(token, getJwtSecret(c.env));
    if (!payload || !payload.id) {
      return c.json({ error: "Token pengguna tidak valid" }, 401);
    }
    if (
      await isTokenRevoked(
        c.env,
        payload.id,
        typeof payload.iat === "number" ? payload.iat : undefined,
        typeof payload.iatMs === "number" ? payload.iatMs : undefined
      )
    ) {
      return c.json({ error: "Sesi telah dicabut. Silakan masuk kembali." }, 401);
    }

    const body = await c.req.json().catch(() => null);
    const currentPassword = String(body?.currentPassword || "");
    const newPassword = String(body?.newPassword || "");

    if (!currentPassword || !newPassword) {
      return c.json(
        { error: "Password saat ini dan password baru wajib diisi" },
        400
      );
    }
    if (newPassword.length < 6) {
      return c.json({ error: "Password baru minimal 6 karakter" }, 400);
    }

    const db = getDb(c.env.DB);
    const user = await db
      .select({ id: usersTable.id, password: usersTable.password })
      .from(usersTable)
      .where(eq(usersTable.id, Number(payload.id)))
      .get();

    if (!user) {
      return c.json({ error: "Akun pengguna tidak ditemukan" }, 404);
    }

    // Verifikasi password saat ini (kompatibel PBKDF2 & SHA-256 legacy)
    const verification = await verifyPassword(currentPassword, String(user.password || ""));
    if (!verification.valid) {
      return c.json({ error: "Password saat ini tidak sesuai" }, 400);
    }

    const hashedNew = await hashPasswordPbkdf2(newPassword);
    const res = await db
      .update(usersTable)
      .set({ password: hashedNew })
      .where(eq(usersTable.id, user.id))
      .run();

    if (res.success) {
      await revokeUserTokens(c.env, user.id);
      return c.json({ success: true, message: "Password berhasil diperbarui" });
    }
    return c.json({ error: "Gagal memperbarui password" }, 500);
  } catch (e: any) {
    return c.json({ error: e.message || "Gagal memperbarui password" }, 500);
  }
});

// ---------------------------------------------------------------------
// 2C. UPLOAD PROFILE AVATAR (POST /profile-avatar - Zero atob signature bypass)
// ---------------------------------------------------------------------
usersRouter.post("/profile-avatar", async c => {
  try {
    const authHeader = c.req.header("Authorization");
    let token = authHeader ? authHeader.replace(/^Bearer\s+/i, "").trim() : "";

    if (!token) {
      const cookieHeader = c.req.header("Cookie") || "";
      const match = cookieHeader.match(/labmu_token=([^;]+)/);
      if (match) {
        try {
          token = decodeURIComponent(match[1]);
        } catch {
          return c.json({ error: "Cookie autentikasi tidak valid" }, 401);
        }
      }
    }

    if (!token) {
      return c.json({ error: "Autentikasi diperlukan" }, 401);
    }

    // 🛡️ Anti-Signature-Bypass & Revocation Check: Wajib lolos verifikasi kriptografis
    const payload = await verifyUserToken(token, getJwtSecret(c.env));

    if (!payload || !payload.id) {
      return c.json({ error: "Token pengguna tidak valid" }, 401);
    }
    if (
      await isTokenRevoked(
        c.env,
        payload.id,
        typeof payload.iat === "number" ? payload.iat : undefined,
        typeof payload.iatMs === "number" ? payload.iatMs : undefined
      )
    ) {
      return c.json({ error: "Sesi telah dicabut. Silakan masuk kembali." }, 401);
    }

    const userId = Number(payload.id);
    const body = await c.req.parseBody().catch(() => null);
    const file = (body?.["avatar"] || body?.["file"]) as File | undefined;

    if (!file || typeof file === "string") {
      return c.json({ error: "Berkas foto wajib diunggah" }, 400);
    }

    // Maksimal 2MB
    const MAX_SIZE = 2 * 1024 * 1024;
    if (file.size > MAX_SIZE) {
      return c.json({ error: "Ukuran foto melebihi batas maksimal 2MB" }, 400);
    }

    const ALLOWED_AVATAR_MIME_TO_EXT: Record<string, string> = {
      "image/jpeg": "jpg",
      "image/png": "png",
      "image/webp": "webp",
      "image/gif": "gif",
    };
    const normalizedMime = String(file.type || "").toLowerCase().trim();
    const derivedExt = ALLOWED_AVATAR_MIME_TO_EXT[normalizedMime];
    if (!derivedExt) {
      return c.json(
        { error: "Format berkas tidak didukung! Gunakan format JPG, PNG, WebP, atau GIF" },
        400
      );
    }

    const r2 = getStorageBucket(c);
    if (!r2) {
      return c.json({ error: "Penyimpanan media (R2) tidak terhubung di server" }, 500);
    }

    const date = new Date();
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, "0");
    // WAJIB prefix 'uploads/' agar dapat dilayani oleh route /uploads/* di index.ts (Anti-404 Avatar)
    const folder = `uploads/avatars/${year}/${month}`;
    const key = `${folder}/user-${userId}-${Date.now()}.${derivedExt}`;

    const fileBuffer = await file.arrayBuffer();
    await r2.put(key, fileBuffer, {
      httpMetadata: { contentType: normalizedMime },
    });
    const url = `/${key}`;

    const db = getDb(c.env.DB);
    try {
      await db
        .insert(mediaMeta)
        .values({
          key,
          url,
          type: normalizedMime,
          size: file.size,
          title: `Avatar User #${userId}`,
          alt: `Avatar ${payload.name || payload.username || "User"}`,
          createdAt: new Date().toISOString(),
        })
        .run();
    } catch (_) {}

    await db
      .update(usersTable)
      .set({ avatar: url })
      .where(eq(usersTable.id, userId))
      .run();

    const updatedUser = await db
      .select()
      .from(usersTable)
      .where(eq(usersTable.id, userId))
      .get();

    const newToken = await signUserSessionJwt(
      {
        id: userId,
        username: updatedUser?.username || payload.username,
        name: updatedUser?.name || payload.name,
        email: updatedUser?.email || payload.email || "",
        role: updatedUser?.role || payload.role,
        avatar: url,
      },
      c.env
    );

    const isHttps = c.req.url.startsWith("https://");
    c.header(
      "Set-Cookie",
      `labmu_token=${encodeURIComponent(newToken)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${getJwtTtlSeconds(c.env)}${isHttps ? "; Secure" : ""}`
    );

    return c.json({
      success: true,
      url,
      token: newToken,
      message: "Foto profil berhasil diperbarui!",
    });
  } catch (e: any) {
    return c.json({ error: "Gagal mengunggah foto: " + (e.message || "Terjadi kesalahan") }, 500);
  }
});

// ---------------------------------------------------------------------
// 2C-BIS. PUBLIC ZERO-401 SESSION PROBE (GET /sso/session)
// ---------------------------------------------------------------------
// Whitelisted via `/api/users/sso*` di locked `index.ts`; 0 D1 read, 0 PII,
// mencegah console error 401 merah pada halaman publik untuk pengunjung guest.
usersRouter.get("/sso/session", async c => {
  c.header("Cache-Control", "private, no-cache, no-store, must-revalidate");
  c.header("Vary", "Cookie");
  const authUser = await resolveVerifiedUser(c);
  if (!authUser) {
    return c.json({ success: true, authenticated: false, role: null });
  }
  return c.json({
    success: true,
    authenticated: true,
    role: authUser.role || "subscriber",
  });
});

// ---------------------------------------------------------------------
// 2D. CURRENT AUTHENTICATED USER PROFILE (GET & PUT /me)
// ---------------------------------------------------------------------
usersRouter.get("/me", requireAuthMiddleware, async c => {
  try {
    const authUser = await resolveVerifiedUser(c);
    if (!authUser) return c.json({ error: "Autentikasi diperlukan" }, 401);

    const db = getDb(c.env.DB);
    const user = await db
      .select({
        id: usersTable.id,
        username: usersTable.username,
        name: usersTable.name,
        email: usersTable.email,
        role: usersTable.role,
        avatar: usersTable.avatar,
        subscription_plan: usersTable.subscriptionPlan,
        subscription_expires_at: usersTable.subscriptionExpiresAt,
        created_at: usersTable.createdAt,
      })
      .from(usersTable)
      .where(eq(usersTable.id, authUser.id))
      .get();

    if (!user) return c.json({ error: "Pengguna tidak ditemukan" }, 404);
    c.header("Cache-Control", "private, no-cache, no-store, must-revalidate");
    return c.json({ success: true, data: user });
  } catch (e: any) {
    return c.json({ error: e.message }, 500);
  }
});

usersRouter.put("/me", requireAuthMiddleware, async c => {
  try {
    const authUser = await resolveVerifiedUser(c);
    if (!authUser) return c.json({ error: "Autentikasi diperlukan" }, 401);

    const body = await c.req.json().catch(() => null);
    if (!body) return c.json({ error: "Payload tidak valid" }, 400);

    // 🛡️ Anti-Privilege Escalation: hanya izinkan ubah nama & email (abaikan role/plan)
    const updateData: Record<string, string> = {};
    if (body.name !== undefined) updateData.name = String(body.name).trim();
    if (body.email !== undefined)
      updateData.email = String(body.email).trim().toLowerCase();

    if (Object.keys(updateData).length === 0) {
      return c.json({ error: "Tidak ada data yang diperbarui" }, 400);
    }

    const db = getDb(c.env.DB);
    await db
      .update(usersTable)
      .set(updateData)
      .where(eq(usersTable.id, authUser.id))
      .run();

    const updated = await db
      .select({
        id: usersTable.id,
        username: usersTable.username,
        name: usersTable.name,
        email: usersTable.email,
        role: usersTable.role,
        avatar: usersTable.avatar,
      })
      .from(usersTable)
      .where(eq(usersTable.id, authUser.id))
      .get();

    return c.json({
      success: true,
      message: "Profil berhasil diperbarui",
      data: updated,
    });
  } catch (e: any) {
    return c.json({ error: e.message }, 500);
  }
});

// ---------------------------------------------------------------------
// 3. UPDATE USER (ADMIN ONLY - PUT /:id)
// ---------------------------------------------------------------------
usersRouter.put("/:id", adminOnlyMiddleware, async c => {
  try {
    const currentUser = c.get("user");
    const id = Number(c.req.param("id"));
    if (!Number.isInteger(id) || id <= 0) {
      return c.json({ error: "ID pengguna tidak valid" }, 400);
    }
    const body = await c.req.json().catch(() => null);
    if (!body || typeof body !== "object") {
      return c.json({ error: "Payload JSON tidak valid" }, 400);
    }
    const {
      username,
      email,
      role,
      name,
      password,
      subscription_plan,
      subscription_expires_at,
    } = body;

    const db = getDb(c.env.DB);

    // Ambil user eksisting untuk mengecek apakah target adalah superadmin
    const targetUser = await db
      .select({ id: usersTable.id, role: usersTable.role })
      .from(usersTable)
      .where(eq(usersTable.id, id))
      .get();

    if (!targetUser) {
      return c.json({ error: "Pengguna tidak ditemukan" }, 404);
    }

    // 🛡️ Anti-Privilege Escalation
    if (targetUser.role === "superadmin" && currentUser?.role !== "superadmin") {
      return c.json(
        { error: "Akses Ditolak: Hanya Superadmin yang dapat mengubah data akun Superadmin." },
        403
      );
    }

    if (role && String(role).toLowerCase() === "superadmin" && currentUser?.role !== "superadmin") {
      return c.json(
        { error: "Akses Ditolak: Hanya Superadmin yang dapat memberikan hak Superadmin kepada akun lain." },
        403
      );
    }

    const updateData: any = {};

    if (username !== undefined) updateData.username = username;
    if (email !== undefined) updateData.email = email;
    if (role !== undefined) updateData.role = role;
    if (name !== undefined) updateData.name = name;
    if (subscription_plan !== undefined)
      updateData.subscriptionPlan = subscription_plan;
    if (subscription_expires_at !== undefined)
      updateData.subscriptionExpiresAt = subscription_expires_at;

    if (password && String(password).trim() !== "") {
      updateData.password = await hashPasswordPbkdf2(String(password));
    }

    if (Object.keys(updateData).length === 0) {
      return c.json({ error: "Tidak ada data yang diperbarui" }, 400);
    }

    const res = await db
      .update(usersTable)
      .set(updateData)
      .where(eq(usersTable.id, id))
      .run();

    if (res.success) {
      if (updateData.password || updateData.role !== undefined) {
        await revokeUserTokens(c.env, id);
      }
      return c.json({ success: true, message: "User updated" });
    } else {
      return c.json({ error: "Gagal update user" }, 500);
    }
  } catch (e: any) {
    return c.json({ error: e.message }, 500);
  }
});

// ---------------------------------------------------------------------
// 4. DELETE USER (ADMIN ONLY - DELETE /:id)
// ---------------------------------------------------------------------
usersRouter.delete("/:id", adminOnlyMiddleware, async c => {
  try {
    const id = Number(c.req.param("id"));
    if (!Number.isInteger(id) || id <= 0) {
      return c.json({ error: "ID pengguna tidak valid" }, 400);
    }
    const currentUser = c.get("user");
    if (currentUser && Number(currentUser.id) === id) {
      return c.json(
        {
          error:
            "Dilarang menghapus akun Anda sendiri yang sedang aktif login!",
        },
        400
      );
    }

    const db = getDb(c.env.DB);
    const targetUser = await db
      .select({ id: usersTable.id, role: usersTable.role })
      .from(usersTable)
      .where(eq(usersTable.id, id))
      .get();

    if (targetUser && targetUser.role === "superadmin" && currentUser?.role !== "superadmin") {
      return c.json(
        { error: "Akses Ditolak: Hanya Superadmin yang berwenang menghapus akun Superadmin." },
        403
      );
    }

    const res = await db.delete(usersTable).where(eq(usersTable.id, id)).run();

    if (res.success) {
      await revokeUserTokens(c.env, id);
      return c.json({ success: true, message: "User deleted" });
    } else {
      return c.json({ error: "Gagal menghapus user" }, 500);
    }
  } catch (e: any) {
    return c.json({ error: e.message }, 500);
  }
});

// ---------------------------------------------------------------------
// 5. MANUAL LOGIN (POST /login - PBKDF2 Verification & On-Login Upgrade)
// ---------------------------------------------------------------------
usersRouter.post("/login", async c => {
  try {
    const body = await c.req.json().catch(() => null);
    if (!body) return c.json({ error: "Data login tidak lengkap" }, 400);

    const { username, password } = body;
    if (!username || !password)
      return c.json({ error: "Username dan Password wajib diisi" }, 400);
    if (!c.env.DB) return c.json({ error: "Database tidak terhubung" }, 500);

    const identifier = String(username).trim();
    const lowerId = identifier.toLowerCase();

    const db = getDb(c.env.DB);
    const user = await db
      .select({
        id: usersTable.id,
        username: usersTable.username,
        name: usersTable.name,
        email: usersTable.email,
        password: usersTable.password,
        role: usersTable.role,
        avatar: usersTable.avatar,
      })
      .from(usersTable)
      .where(
        or(
          eq(sql`lower(${usersTable.username})`, lowerId),
          eq(sql`lower(${usersTable.email})`, lowerId),
          eq(sql`lower(${usersTable.name})`, lowerId)
        )
      )
      .get();

    if (!user)
      return c.json({ error: "Username atau password salah" }, 401);

    const inputPassword = String(password);
    const dbPassword = String(user.password || "");

    const verification = await verifyPassword(inputPassword, dbPassword);
    if (!verification.valid) {
      return c.json({ error: "Username atau password salah" }, 401);
    }

    if (verification.needsRehash) {
      // Auto-upgrade password lama ke PBKDF2 modern (100.000 iterasi) secara transparan
      const newHash = await hashPasswordPbkdf2(inputPassword);
      await db
        .update(usersTable)
        .set({ password: newHash })
        .where(eq(usersTable.id, user.id))
        .run()
        .catch(() => {});
    }

    const token = await signUserSessionJwt(
      {
        id: user.id,
        username: user.username || "",
        name: user.name || "",
        email: user.email || "",
        role: user.role || "subscriber",
        avatar: user.avatar || "",
      },
      c.env
    );

    const isHttps = c.req.url.startsWith("https://");
    c.header(
      "Set-Cookie",
      `labmu_token=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${getJwtTtlSeconds(c.env)}${isHttps ? "; Secure" : ""}`
    );

    return c.json({
      success: true,
      token,
      user: {
        id: user.id,
        username: user.username,
        name: user.name,
        email: user.email || "",
        role: user.role,
        avatar: user.avatar || "",
      },
    });
  } catch (e: any) {
    return c.json({ error: "Terjadi kesalahan sistem saat memproses login" }, 500);
  }
});

// ---------------------------------------------------------------------
// 5B. PUBLIC REGISTRATION (POST /register - PBKDF2 Password Hashing)
// ---------------------------------------------------------------------
usersRouter.post("/register", async c => {
  try {
    const body = await c.req.json().catch(() => null);
    if (!body)
      return c.json(
        { success: false, error: "Data pendaftaran tidak valid" },
        400
      );

    const name = String(body.name || "").trim();
    const rawUsername = String(body.username || "")
      .trim()
      .toLowerCase();
    const username = rawUsername.replace(/[^a-z0-9_.-]/g, "");
    const email = String(body.email || "")
      .trim()
      .toLowerCase();
    const password = String(body.password || "");

    if (!name)
      return c.json({ success: false, error: "Nama Lengkap wajib diisi" }, 400);
    if (!username || username.length < 3)
      return c.json(
        { success: false, error: "Username minimal 3 karakter" },
        400
      );
    if (!email || !email.includes("@"))
      return c.json({ success: false, error: "Format email tidak valid" }, 400);
    if (!password || password.length < 6)
      return c.json(
        { success: false, error: "Password minimal 6 karakter" },
        400
      );

    if (!c.env.DB)
      return c.json({ success: false, error: "Database tidak terhubung" }, 500);
    const db = getDb(c.env.DB);

    // Cek apakah username atau email sudah ada
    const existing = await db
      .select({
        id: usersTable.id,
        username: usersTable.username,
        email: usersTable.email,
      })
      .from(usersTable)
      .where(
        or(
          eq(sql`lower(${usersTable.username})`, username),
          eq(sql`lower(${usersTable.email})`, email)
        )
      )
      .get();

    if (existing) {
      if ((existing.username || "").toLowerCase() === username) {
        return c.json(
          {
            success: false,
            error: "Username sudah digunakan. Silakan pilih username lain.",
          },
          400
        );
      }
      return c.json(
        {
          success: false,
          error: "Alamat email sudah terdaftar. Silakan masuk ke akun Anda.",
        },
        400
      );
    }

    // Hash password menggunakan PBKDF2 (100.000 iterasi)
    const hashedPassword = await hashPasswordPbkdf2(password);

    const res = await db
      .insert(usersTable)
      .values({
        name,
        username,
        email,
        password: hashedPassword,
        role: "subscriber",
        createdAt: new Date().toISOString(),
      })
      .run();

    if (!res.success) {
      return c.json({ success: false, error: "Gagal membuat akun" }, 500);
    }

    const createdUser = await db
      .select({
        id: usersTable.id,
        username: usersTable.username,
        name: usersTable.name,
        email: usersTable.email,
        role: usersTable.role,
        avatar: usersTable.avatar,
      })
      .from(usersTable)
      .where(eq(usersTable.username, username))
      .get();

    if (!createdUser) {
      return c.json(
        { success: false, error: "Gagal memuat data akun baru" },
        500
      );
    }

    const token = await signUserSessionJwt(
      {
        id: createdUser.id,
        username: createdUser.username || "",
        name: createdUser.name || "",
        email: createdUser.email || "",
        role: createdUser.role || "subscriber",
        avatar: createdUser.avatar || "",
      },
      c.env
    );

    const isHttps = c.req.url.startsWith("https://");
    c.header(
      "Set-Cookie",
      `labmu_token=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${getJwtTtlSeconds(c.env)}${isHttps ? "; Secure" : ""}`
    );

    return c.json({
      success: true,
      message: "Pendaftaran berhasil",
      token,
      user: {
        id: createdUser.id,
        username: createdUser.username,
        name: createdUser.name,
        role: createdUser.role,
        avatar: createdUser.avatar || "",
      },
    });
  } catch (e: any) {
    return c.json(
      { success: false, error: "Terjadi kesalahan sistem saat registrasi" },
      500
    );
  }
});

// ---------------------------------------------------------------------
// 5C. SERVER-SIDE LOGOUT (POST /logout & POST /login/clear — Hapus Cookie HttpOnly)
// ---------------------------------------------------------------------
const handleClearSessionCookie = (c: any) => {
  const isHttps = c.req.url.startsWith("https://");
  c.header(
    "Set-Cookie",
    `labmu_token=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT${isHttps ? "; Secure" : ""}`
  );
  c.header("Cache-Control", "private, no-store, no-cache, must-revalidate");
  return c.json({ success: true, message: "Sesi berhasil diakhiri" });
};

usersRouter.post("/logout", handleClearSessionCookie);
usersRouter.post("/login/clear", handleClearSessionCookie);

// ---------------------------------------------------------------------
// 6. SSO LOGIN (POST /sso)
// ---------------------------------------------------------------------
usersRouter.post("/sso", async c => {
  try {
    const body = await c.req.json().catch(() => null);
    if (!body || !body.code || !body.redirectUri) {
      return c.json({ error: "Data otorisasi tidak lengkap" }, 400);
    }
    if (!c.env.DB) return c.json({ error: "Database tidak terhubung" }, 500);

    const db = getDb(c.env.DB);
    const result = await processSsoLogin(c, db, body);

    if (result.error) {
      return c.json({ error: result.error }, (result.status || 500) as any);
    }

    if (result.token) {
      const isHttps = c.req.url.startsWith("https://");
      c.header(
        "Set-Cookie",
        `labmu_token=${encodeURIComponent(result.token)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${getJwtTtlSeconds(c.env)}${isHttps ? "; Secure" : ""}`
      );
    }

    return c.json(result);
  } catch (e: any) {
    return c.json(
      { error: "Terjadi kesalahan sistem saat memproses SSO" },
      500
    );
  }
});

export default usersRouter;

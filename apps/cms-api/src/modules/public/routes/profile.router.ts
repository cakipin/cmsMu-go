import { Hono } from "hono";
import { sign } from "hono/jwt";
import type { Bindings } from "../../../types";
import { getDb } from "@cmsmu/db";
import {
  users as usersTable,
  posts as postsTable,
  mediaMeta as mediaMetaTable,
} from "@cmsmu/db";
import { eq, desc, and, or, sql } from "drizzle-orm";
import { getStorageBucket } from "../../../storage/r2-adapter";
import { getGlobalData, getRenderer, formatPostForFrontend } from "../helpers";
import {
  verifyUserToken,
  verifyPassword,
  hashPasswordPbkdf2,
  getJwtSecret,
  getJwtTtlSeconds,
} from "../../users/auth.helper";
import { isTokenRevoked, revokeUserTokens } from "@cmsmu/core";
import {
  extractAuthToken,
  resolveVerifiedUser,
  ROLE_HIERARCHY,
} from "../../../middleware/rbac";

const profileRouter = new Hono<{ Bindings: Bindings }>();

const ALLOWED_AVATAR_MIME_TO_EXT: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
};

function isSafeAvatarUrl(raw: string): boolean {
  if (!raw) return true;
  if (raw.startsWith("/uploads/") || raw.startsWith("/api/media/file/")) {
    return !raw.includes("..") && !raw.includes("\\");
  }
  try {
    const parsed = new URL(raw);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

async function verifyProfileSession(c: any): Promise<{
  id: number;
  username: string;
  role: string;
} | null> {
  const token = extractAuthToken(c);
  if (!token) return null;
  try {
    const payload = await verifyUserToken(token, getJwtSecret(c.env));
    if (!payload || !payload.id) return null;
    if (
      await isTokenRevoked(
        c.env,
        payload.id,
        typeof payload.iat === "number" ? payload.iat : undefined,
        typeof payload.iatMs === "number" ? payload.iatMs : undefined
      )
    ) {
      return null;
    }
    return {
      id: Number(payload.id),
      username: String(payload.username || ""),
      role: String(payload.role || "subscriber"),
    };
  } catch {
    return null;
  }
}

async function signProfileSessionToken(
  user: {
    id: number;
    username: string | null;
    name: string | null;
    email?: string | null;
    role: string | null;
    avatar?: string | null;
    subscriptionPlan?: string | null;
    subscriptionExpiresAt?: string | null;
  },
  env: any
): Promise<string> {
  const nowMs = Date.now();
  const now = Math.floor(nowMs / 1000);
  const ttlSeconds = getJwtTtlSeconds(env);
  const avatar = user.avatar || "";
  const displayName = user.name || user.username || "User";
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
      subPlan: user.subscriptionPlan || null,
      subExp: user.subscriptionExpiresAt || null,
      iat: now,
      iatMs: nowMs,
      exp: now + ttlSeconds,
    },
    getJwtSecret(env),
    "HS256"
  );
}

// ============================================================
// PUBLIC USER PROFILE /@:username & SUBSCRIBER PRO DASHBOARD
// ============================================================
export async function handleUserProfile(c: any, rawUsername: string) {
  try {
    let decodedUsername = "";
    try {
      decodedUsername = decodeURIComponent(rawUsername || "");
    } catch {
      return c.text("Bad Request: Malformed URI", 400);
    }
    const usernameParam = decodedUsername.replace(/^@/, "").trim();
    if (!usernameParam) return c.redirect("/");

    const db = c.env.DB;
    const orm = getDb(db);
    const { settings, menus } = await getGlobalData(db);
    const { Renderer } = await getRenderer(db);

    const user = await orm
      .select({
        id: usersTable.id,
        username: usersTable.username,
        name: usersTable.name,
        email: usersTable.email,
        role: usersTable.role,
        avatar: usersTable.avatar,
        subscriptionPlan: usersTable.subscriptionPlan,
        subscriptionExpiresAt: usersTable.subscriptionExpiresAt,
        createdAt: usersTable.createdAt,
      })
      .from(usersTable)
      .where(
        or(
          sql`lower(${usersTable.username}) = lower(${usernameParam})`,
          sql`lower(${usersTable.email}) = lower(${usernameParam})`
        )
      )
      .get();

    if (!user) {
      return c.html(
        Renderer?.render404
          ? Renderer.render404({ site: settings, menus, data: null })
          : "Pengguna tidak ditemukan",
        404
      );
    }

    // Cek apakah pengunjung adalah pemilik profil atau admin (hanya mereka yang boleh melihat email/draft)
    const viewer = await resolveVerifiedUser(c);
    const isSelfOrAdmin = Boolean(
      viewer &&
        (viewer.id === user.id ||
          (ROLE_HIERARCHY[viewer.role] || 0) >= ROLE_HIERARCHY.admin)
    );

    const safeProfileUser = isSelfOrAdmin
      ? user
      : {
          ...user,
          email: "",
          subscriptionPlan: null,
          subscriptionExpiresAt: null,
        };

    // 1. Artikel Tulisan / Kiriman Penulis (Publik hanya melihat status='publish')
    let authorPostsList: any[] = [];
    try {
      const authorOwnership = or(
        eq(postsTable.authorId, user.id),
        sql`lower(${postsTable.author}) = lower(${user.name || user.username})`,
        sql`lower(${postsTable.author}) = lower(${user.username})`
      );
      authorPostsList = await orm
        .select({
          id: postsTable.id,
          title: postsTable.title,
          slug: postsTable.slug,
          excerpt: postsTable.excerpt,
          category: postsTable.category,
          featuredImage: postsTable.featuredImage,
          type: postsTable.type,
          videoUrl: postsTable.videoUrl,
          views: postsTable.views,
          status: postsTable.status,
          author: postsTable.author,
          createdAt: postsTable.createdAt,
        })
        .from(postsTable)
        .where(
          isSelfOrAdmin
            ? authorOwnership
            : and(eq(postsTable.status, "publish"), authorOwnership)
        )
        .orderBy(desc(postsTable.createdAt))
        .limit(30);
    } catch (e) {}

    // 2. Antrean Kurasi (opsional jika plugin terpasang)
    let curationList: any[] = [];

    // 3. Artikel Favorit / Bookmark / Bacaan Tersimpan (Subscriber)
    let savedPostsList: any[] = [];
    try {
      savedPostsList = await orm
        .select({
          id: postsTable.id,
          title: postsTable.title,
          slug: postsTable.slug,
          excerpt: postsTable.excerpt,
          category: postsTable.category,
          featuredImage: postsTable.featuredImage,
          views: postsTable.views,
          createdAt: postsTable.createdAt,
        })
        .from(postsTable)
        .where(eq(postsTable.status, "publish"))
        .orderBy(desc(postsTable.views))
        .limit(12);
    } catch (e) {}

    const context: any = {
      site: settings,
      menus,
      profileUser: safeProfileUser,
      authorPosts: (authorPostsList || []).map(formatPostForFrontend),
      curationItems: curationList || [],
      savedPosts: (savedPostsList || []).map(formatPostForFrontend),
    };

    if (Renderer?.renderUserProfile) {
      return c.html(Renderer.renderUserProfile(context));
    }

    return c.html(
      Renderer?.renderPage
        ? Renderer.renderPage(context)
        : "Laman profil belum tersedia."
    );
  } catch (e: any) {
    return c.text("Profile Page Error: " + e.message, 500);
  }
}

profileRouter.get("/@:username", async c =>
  handleUserProfile(c, c.req.param("username") || "")
);

// Endpoint Upload Avatar Pengguna Publik (Maksimal 1MB - Terverifikasi HMAC-SHA256)
profileRouter.post("/api/public/profile/upload-avatar", async c => {
  try {
    const decoded = await verifyProfileSession(c);
    if (!decoded) {
      return c.json({ error: "Sesi tidak sah. Silakan login kembali." }, 401);
    }

    const body = await c.req.parseBody().catch(() => null);
    if (!body) return c.json({ error: "Data form tidak valid" }, 400);

    const file = body["avatar"] || body["file"];
    if (!file || typeof file === "string") {
      return c.json({ error: "Berkas avatar wajib disertakan" }, 400);
    }

    const MAX_SIZE = 1024 * 1024; // 1MB
    if (file.size > MAX_SIZE) {
      return c.json(
        { error: "Ukuran foto avatar melebihi batas maksimal 1MB!" },
        400
      );
    }

    const normalizedMime = String(file.type || "").toLowerCase().trim();
    const derivedExt = ALLOWED_AVATAR_MIME_TO_EXT[normalizedMime];
    if (!derivedExt) {
      return c.json(
        {
          error:
            "Format berkas tidak didukung! Gunakan format JPG, PNG, WebP, atau GIF yang valid.",
        },
        400
      );
    }

    const r2 = getStorageBucket(c);
    if (!r2) {
      return c.json(
        { error: "Penyimpanan media (R2) tidak terhubung di server." },
        500
      );
    }

    const date = new Date();
    const folder = `uploads/avatars/${date.getFullYear()}/${String(date.getMonth() + 1).padStart(2, "0")}`;
    const key = `${folder}/user-${decoded.id}-${Date.now()}.${derivedExt}`;

    await r2.put(key, await file.arrayBuffer(), {
      httpMetadata: { contentType: normalizedMime },
    });
    const url = `/${key}`;

    const db = c.env.DB;
    const orm = getDb(db);
    try {
      await orm
        .insert(mediaMetaTable)
        .values({
          key,
          url,
          type: normalizedMime,
          size: file.size,
          title: `Avatar User #${decoded.id}`,
          createdAt: new Date().toISOString(),
        })
        .run();
    } catch (err) {}

    await orm
      .update(usersTable)
      .set({ avatar: url })
      .where(eq(usersTable.id, decoded.id))
      .run();

    const updatedUser = await orm
      .select({
        id: usersTable.id,
        username: usersTable.username,
        name: usersTable.name,
        email: usersTable.email,
        role: usersTable.role,
        avatar: usersTable.avatar,
        subscriptionPlan: usersTable.subscriptionPlan,
        subscriptionExpiresAt: usersTable.subscriptionExpiresAt,
      })
      .from(usersTable)
      .where(eq(usersTable.id, decoded.id))
      .get();

    const newToken = updatedUser
      ? await signProfileSessionToken(updatedUser, c.env)
      : extractAuthToken(c);

    if (newToken) {
      const isHttps = c.req.url.startsWith("https://");
      c.header(
        "Set-Cookie",
        `labmu_token=${encodeURIComponent(newToken)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${getJwtTtlSeconds(c.env)}${isHttps ? "; Secure" : ""}`
      );
    }

    return c.json({
      success: true,
      url,
      token: newToken,
      message: "Foto avatar berhasil diunggah!",
    });
  } catch (e: any) {
    return c.json({ error: "Gagal mengunggah avatar: " + e.message }, 500);
  }
});

// Endpoint Update Profil Pengguna Publik (Terverifikasi HMAC-SHA256)
profileRouter.post("/api/public/profile/update", async c => {
  try {
    const decoded = await verifyProfileSession(c);
    if (!decoded) {
      return c.json({ error: "Sesi tidak sah. Silakan login kembali." }, 401);
    }

    const body = await c.req.json().catch(() => null);
    if (!body) return c.json({ error: "Data request tidak valid" }, 400);

    const { name, username, email, avatar } = body;
    const db = c.env.DB;
    const orm = getDb(db);

    const updateData: any = {};
    if (name !== undefined) {
      const cleanName = String(name).trim().slice(0, 120);
      if (!cleanName) {
        return c.json({ error: "Nama tidak boleh kosong" }, 400);
      }
      updateData.name = cleanName;
    }
    if (email !== undefined) {
      const cleanEmail = String(email).trim().toLowerCase();
      if (cleanEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
        return c.json({ error: "Format email tidak valid" }, 400);
      }
      if (cleanEmail) {
        const emailConflict = await orm
          .select({ id: usersTable.id })
          .from(usersTable)
          .where(
            and(
              sql`lower(${usersTable.email}) = lower(${cleanEmail})`,
              sql`id != ${decoded.id}`
            )
          )
          .get();
        if (emailConflict) {
          return c.json(
            { error: "Alamat email sudah digunakan oleh akun lain." },
            400
          );
        }
      }
      updateData.email = cleanEmail;
    }
    if (avatar !== undefined) {
      const cleanAvatar = String(avatar).trim();
      if (!isSafeAvatarUrl(cleanAvatar)) {
        return c.json(
          { error: "URL avatar tidak valid (hanya https://, /uploads/, atau /api/media/file/)" },
          400
        );
      }
      updateData.avatar = cleanAvatar;
    }

    let usernameChanged = false;
    if (username !== undefined) {
      const cleanUsername = String(username)
        .trim()
        .toLowerCase()
        .replace(/^@/, "");
      if (!cleanUsername) {
        return c.json({ error: "Username tidak boleh kosong!" }, 400);
      }
      if (cleanUsername.length < 3 || cleanUsername.length > 40) {
        return c.json(
          { error: "Username harus terdiri dari 3 - 40 karakter." },
          400
        );
      }
      if (!/^[a-zA-Z0-9._@-]+$/.test(cleanUsername)) {
        return c.json(
          {
            error:
              "Username hanya boleh menggunakan huruf, angka, titik, underscore, atau tanda hubung (-).",
          },
          400
        );
      }

      const conflictUser = await orm
        .select({ id: usersTable.id })
        .from(usersTable)
        .where(
          and(
            sql`lower(${usersTable.username}) = lower(${cleanUsername})`,
            sql`id != ${decoded.id}`
          )
        )
        .get();

      if (conflictUser) {
        return c.json(
          {
            error: `Username @${cleanUsername} sudah digunakan pengguna lain. Silakan pilih username lain.`,
          },
          400
        );
      }

      updateData.username = cleanUsername;
      usernameChanged = true;
    }

    if (Object.keys(updateData).length === 0) {
      return c.json({ error: "Tidak ada data yang diperbarui" }, 400);
    }

    await orm
      .update(usersTable)
      .set(updateData)
      .where(eq(usersTable.id, decoded.id))
      .run();

    const updatedUser = await orm
      .select({
        id: usersTable.id,
        username: usersTable.username,
        name: usersTable.name,
        email: usersTable.email,
        role: usersTable.role,
        avatar: usersTable.avatar,
        subscriptionPlan: usersTable.subscriptionPlan,
        subscriptionExpiresAt: usersTable.subscriptionExpiresAt,
        createdAt: usersTable.createdAt,
      })
      .from(usersTable)
      .where(eq(usersTable.id, decoded.id))
      .get();

    const newToken = updatedUser
      ? await signProfileSessionToken(updatedUser, c.env)
      : extractAuthToken(c);

    if (newToken) {
      const isHttps = c.req.url.startsWith("https://");
      c.header(
        "Set-Cookie",
        `labmu_token=${encodeURIComponent(newToken)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${getJwtTtlSeconds(c.env)}${isHttps ? "; Secure" : ""}`
      );
    }

    return c.json({
      success: true,
      message: "Profil berhasil diperbarui!",
      token: newToken,
      user: updatedUser,
      usernameChanged: usernameChanged,
      newUsername: updatedUser?.username || decoded.username,
    });
  } catch (e: any) {
    return c.json({ error: "Gagal memperbarui profil: " + e.message }, 500);
  }
});

// Endpoint Ganti Password Pengguna Publik (HMAC-SHA256 + PBKDF2 Verification & Hashing)
profileRouter.post("/api/public/profile/change-password", async c => {
  try {
    const decoded = await verifyProfileSession(c);
    if (!decoded) {
      return c.json({ error: "Sesi tidak sah. Silakan login kembali." }, 401);
    }

    const body = await c.req.json().catch(() => null);
    if (!body || !body.oldPassword || !body.newPassword) {
      return c.json(
        { error: "Password lama dan password baru wajib diisi" },
        400
      );
    }

    if (String(body.newPassword).length < 6) {
      return c.json({ error: "Password baru minimal 6 karakter" }, 400);
    }

    const db = c.env.DB;
    const orm = getDb(db);
    const currentUser = await orm
      .select({ id: usersTable.id, password: usersTable.password })
      .from(usersTable)
      .where(eq(usersTable.id, decoded.id))
      .get();
    if (!currentUser) return c.json({ error: "Pengguna tidak ditemukan" }, 404);

    const verification = await verifyPassword(
      String(body.oldPassword),
      String(currentUser.password || "")
    );
    if (!verification.valid) {
      return c.json({ error: "Password lama salah!" }, 400);
    }

    const hashedNewPassword = await hashPasswordPbkdf2(String(body.newPassword));
    await orm
      .update(usersTable)
      .set({ password: hashedNewPassword })
      .where(eq(usersTable.id, decoded.id))
      .run();

    await revokeUserTokens(c.env, decoded.id);

    return c.json({ success: true, message: "Password berhasil diperbarui!" });
  } catch (e: any) {
    return c.json({ error: "Gagal mengganti password: " + e.message }, 500);
  }
});

export default profileRouter;

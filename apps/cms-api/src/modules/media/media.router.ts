import { Hono } from "hono";
import { getDb, mediaMeta, nowIso } from "@cmsmu/db";
import { eq, desc, inArray } from "drizzle-orm";
import { getStorageBucket } from "../../storage/r2-adapter";
import {
  requireMinRole,
  requireRoles,
} from "../../middleware/rbac";

type Bindings = {
  DB: D1Database;
  MY_BUCKET?: R2Bucket;
  MEDIA_BUCKET?: R2Bucket;
  BUCKET?: R2Bucket;
  R2?: R2Bucket;
  R2_ACCOUNT_ID?: string;
  R2_ACCESS_KEY_ID?: string;
  R2_SECRET_ACCESS_KEY?: string;
  R2_BUCKET_NAME?: string;
};

const mediaRouter = new Hono<{ Bindings: Bindings }>();

const getBucket = (c: any) => {
  return getStorageBucket(c);
};

let mediaMetaTableReady = false;
async function ensureMediaMetaTable(dbBinding: D1Database) {
  if (mediaMetaTableReady) return;
  try {
    await dbBinding
      .prepare(
        `CREATE TABLE IF NOT EXISTS media_meta (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          key TEXT NOT NULL UNIQUE,
          url TEXT NOT NULL,
          type TEXT,
          size INTEGER,
          alt TEXT,
          title TEXT,
          description TEXT,
          caption TEXT,
          created_at TEXT DEFAULT CURRENT_TIMESTAMP
        );`
      )
      .run();
    mediaMetaTableReady = true;
  } catch (_) {}
}

const ALLOWED_MEDIA_EXTS: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  gif: "image/gif",
  avif: "image/avif",
  svg: "image/svg+xml",
  pdf: "application/pdf",
};

const SAFE_INLINE_IMAGE_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
  "image/avif",
]);

// 1. ENDPOINT SETUP (SYNC R2 TO D1 - SUPERADMIN ONLY, ZERO DESTRUCTIVE DDL)
mediaRouter.get("/setup", requireRoles(["superadmin"]), async c => {
  try {
    if (!c.env.DB) throw new Error("DB Error! Binding 'DB' hilang.");
    const r2 = getBucket(c);
    if (!r2) throw new Error("R2 Error! Storage bucket tidak ditemukan.");

    await c.env.DB.prepare(
      `
      CREATE TABLE IF NOT EXISTS media_meta (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          key TEXT NOT NULL UNIQUE,
          url TEXT NOT NULL,
          type TEXT,
          size INTEGER,
          alt TEXT,
          title TEXT,
          description TEXT,
          caption TEXT,
          created_at TEXT DEFAULT CURRENT_TIMESTAMP
      )
      `
    ).run();

    const rawLimit = parseInt(String(c.req.query("limit") || "100"), 10);
    const limit = Number.isFinite(rawLimit)
      ? Math.min(Math.max(rawLimit, 1), 100)
      : 100;
    const cursorParam = (c.req.query("cursor") || "").trim() || undefined;

    const listed = await r2.list({
      limit,
      ...(cursorParam ? { cursor: cursorParam } : {}),
    });
    const objects = Array.isArray(listed?.objects) ? listed.objects : [];

    let count = 0;
    let skipped = 0;
    const db = getDb(c.env.DB);

    const candidates: Array<{
      key: string;
      url: string;
      type: string;
      size: number;
      createdAt: string;
    }> = [];
    const batchTs = nowIso();

    for (const obj of objects) {
      if (!obj?.key || obj.key.endsWith("/")) {
        skipped++;
        continue;
      }

      let url = `/${obj.key}`;
      if (
        !url.startsWith("/uploads/") &&
        !url.startsWith("/wp-content/uploads/")
      ) {
        url = `/uploads/${obj.key}`;
      }
      let type = "application/octet-stream";
      if (obj.key.match(/\.(jpg|jpeg)$/i)) type = "image/jpeg";
      else if (obj.key.match(/\.png$/i)) type = "image/png";
      else if (obj.key.match(/\.webp$/i)) type = "image/webp";
      else if (obj.key.match(/\.svg$/i)) type = "image/svg+xml";

      candidates.push({
        key: obj.key,
        url,
        type,
        size: Number(obj.size || 0),
        createdAt: batchTs,
      });
    }

    if (candidates.length > 0) {
      // Anti-N+1: 1 query batch `inArray` untuk mengecek seluruh key kandidat sekaligus
      const existingRows = await db
        .select({ key: mediaMeta.key })
        .from(mediaMeta)
        .where(
          inArray(
            mediaMeta.key,
            candidates.map(item => item.key)
          )
        )
        .all();
      const existingKeys = new Set(
        (existingRows || []).map((r: any) => String(r.key))
      );

      const toInsert = candidates.filter(item => {
        if (existingKeys.has(item.key)) {
          skipped++;
          return false;
        }
        return true;
      });

      // Multi-row batch insert per chunk 25 baris (aman terhadap batas parameter SQLite)
      const CHUNK_SIZE = 25;
      for (let i = 0; i < toInsert.length; i += CHUNK_SIZE) {
        const chunk = toInsert.slice(i, i + CHUNK_SIZE);
        await db.insert(mediaMeta).values(chunk).onConflictDoNothing().run();
        count += chunk.length;
      }
    }

    const truncated = Boolean((listed as any)?.truncated);
    const nextCursor = truncated ? ((listed as any)?.cursor || null) : null;

    return c.json({
      success: true,
      synced: count,
      skipped,
      truncated,
      nextCursor,
      message: `Sinkronisasi selesai: ${count} media baru ditambahkan, ${skipped} diabaikan.`,
    });
  } catch (e: any) {
    return c.json({ error: e.message }, 500);
  }
});

// 2. GET LIST (RBAC: Minimal Author, Bounded Limit)
mediaRouter.get("/", requireMinRole("author"), async c => {
  try {
    if (c.env.DB) await ensureMediaMetaTable(c.env.DB);
    const limit = Math.min(200, Math.max(1, parseInt(c.req.query("limit") || "100", 10) || 100));
    const page = Math.min(50, Math.max(1, parseInt(c.req.query("page") || "1", 10) || 1));
    const offset = (page - 1) * limit;
    const db = getDb(c.env.DB);
    const results = await db
      .select()
      .from(mediaMeta)
      .orderBy(desc(mediaMeta.createdAt))
      .limit(limit)
      .offset(offset);

    c.header("Cache-Control", "private, no-cache, no-store, must-revalidate");
    return c.json(results || []);
  } catch (e: any) {
    return c.json({ error: e.message }, 500);
  }
});

// 2b. UPDATE METADATA BY KEY OR ID (Kompatibel untuk Post/Page/Featured Modal UI)
mediaRouter.post("/meta", requireMinRole("author"), async c => {
  try {
    if (c.env.DB) await ensureMediaMetaTable(c.env.DB);
    const body = await c.req.json().catch(() => null);
    if (!body || typeof body !== "object") {
      return c.json({ success: false, error: "Payload JSON tidak valid" }, 400);
    }
    const db = getDb(c.env.DB);

    const payload = {
      alt: String(body.alt || ""),
      title: String(body.title || ""),
      description: String(body.description || ""),
      caption: String(body.caption || ""),
    };

    if (body.id && !isNaN(Number(body.id))) {
      await db
        .update(mediaMeta)
        .set(payload)
        .where(eq(mediaMeta.id, Number(body.id)))
        .run();
      return c.json({ success: true, message: "Metadata media diperbarui" });
    }

    if (body.key && typeof body.key === "string") {
      await db
        .update(mediaMeta)
        .set(payload)
        .where(eq(mediaMeta.key, body.key.trim()))
        .run();
      return c.json({ success: true, message: "Metadata media diperbarui" });
    }

    return c.json({ success: false, error: "ID atau key media wajib disertakan" }, 400);
  } catch (e: any) {
    return c.json({ error: e.message }, 500);
  }
});

mediaRouter.put("/meta/*", requireMinRole("author"), async c => {
  try {
    if (c.env.DB) await ensureMediaMetaTable(c.env.DB);
    let rawKey = "";
    try {
      rawKey = decodeURIComponent(c.req.path.replace(/^\/api\/media\/meta\//, "")).trim();
    } catch {
      return c.json({ error: "Key media tidak valid (URI malformed)" }, 400);
    }
    if (!rawKey) return c.json({ error: "Key media wajib disertakan" }, 400);

    const body = await c.req.json().catch(() => null);
    if (!body || typeof body !== "object") {
      return c.json({ error: "Payload JSON tidak valid" }, 400);
    }
    const db = getDb(c.env.DB);
    await db
      .update(mediaMeta)
      .set({
        alt: String(body.alt || ""),
        title: String(body.title || ""),
        description: String(body.description || ""),
        caption: String(body.caption || ""),
      })
      .where(eq(mediaMeta.key, rawKey))
      .run();

    return c.json({ success: true, message: "Metadata media diperbarui" });
  } catch (e: any) {
    return c.json({ error: e.message }, 500);
  }
});

// 3. UPLOAD (RBAC: Minimal Author + Strict MIME/Extension Allowlist Anti-Stored-XSS)
mediaRouter.post("/", requireMinRole("author"), async c => {
  try {
    if (c.env.DB) await ensureMediaMetaTable(c.env.DB);
    const body = await c.req.parseBody();
    const file = body["file"];
    if (!file || typeof file === "string")
      return c.json({ error: "File wajib ada" }, 400);

    const r2 = getBucket(c);
    if (!r2) return c.json({ error: "R2 Putus (Cek MY_BUCKET)" }, 500);

    const rawSource = body["source"]
      ? String(body["source"])
          .toLowerCase()
          .replace(/[^a-z0-9_-]/g, "")
      : "";
    // WAJIB selalu berada di bawah prefix 'uploads/' agar 100% dapat dilayani route /uploads/* (Anti-404)
    const sourcePrefix =
      !rawSource || rawSource === "uploads" ? "uploads" : `uploads/${rawSource}`;
    const date = new Date();
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, "0");
    const folder = `${sourcePrefix}/${year}/${month}`;

    const fileBuffer: Uint8Array = new Uint8Array(await file.arrayBuffer());

    // Batas ukuran file 10 MB (Anti Resource Exhaustion)
    const MAX_FILE_SIZE = 10 * 1024 * 1024;
    if (fileBuffer.length > MAX_FILE_SIZE) {
      return c.json(
        { error: "Ukuran berkas melebihi batas maksimal (10 MB)" },
        400
      );
    }

    // 🛡️ Strict Extension & MIME Allowlist (Blokir .html/.htm/.xhtml/.js/.xml/.php Anti Same-Origin XSS)
    const rawExt = (file.name.split(".").pop() || "").toLowerCase().replace(/[^a-z0-9]/g, "");
    const allowedMimeByExt = ALLOWED_MEDIA_EXTS[rawExt];
    const declaredMime = String(file.type || "").toLowerCase().split(";")[0].trim();
    const mimeMatchesAllowed = Object.values(ALLOWED_MEDIA_EXTS).includes(declaredMime);

    if (!allowedMimeByExt || (declaredMime && !mimeMatchesAllowed)) {
      return c.json(
        {
          error:
            "Tipe berkas tidak diizinkan. Hanya gambar (JPG, PNG, WEBP, GIF, AVIF, SVG aman) dan PDF yang diperbolehkan.",
        },
        400
      );
    }

    // Sanitasi ketat SVG dari injeksi script/event/foreignObject XSS
    if (rawExt === "svg" || declaredMime === "image/svg+xml") {
      const textContent = new TextDecoder().decode(fileBuffer);
      if (
        /<script[\s\S]*?>/i.test(textContent) ||
        /<foreignObject[\s\S]*?>/i.test(textContent) ||
        /<(?:iframe|object|embed|animate|set)[\s\S]*?>/i.test(textContent) ||
        /\son[a-z]+\s*=/i.test(textContent) ||
        /javascript\s*:/i.test(textContent) ||
        /data\s*:\s*text\/html/i.test(textContent)
      ) {
        return c.json(
          {
            error:
              "Berkas SVG ditolak: Memuat elemen atau script berbahaya (XSS Protection)",
          },
          400
        );
      }
    }

    const mimeType = allowedMimeByExt;
    const baseName =
      file.name
        .replace(/\.[^/.]+$/, "")
        .replace(/[^a-zA-Z0-9._-]/g, "")
        .slice(0, 40) || "image";
    const key = `${folder}/${Date.now()}-${baseName}.${rawExt}`;

    await r2.put(key, fileBuffer, { httpMetadata: { contentType: mimeType } });

    const url = `/${key}`;
    const db = getDb(c.env.DB);

    await db
      .insert(mediaMeta)
      .values({
        key,
        url,
        type: mimeType,
        size: fileBuffer.length,
        title: (body["title"] as string) || baseName,
        alt: (body["alt"] as string) || baseName,
        caption: (body["caption"] as string) || "",
        description: (body["description"] as string) || "",
        createdAt: new Date().toISOString(),
      })
      .run();

    return c.json({ success: true, url, key });
  } catch (e: any) {
    return c.json({ error: e.message }, 500);
  }
});

// 4. UPDATE / EDIT METADATA & RENAME FILE (RBAC: Minimal Author)
mediaRouter.put("/:id", requireMinRole("author"), async c => {
  try {
    const id = Number(c.req.param("id"));
    if (isNaN(id)) return c.json({ error: "Invalid ID" }, 400);

    const body = await c.req.json().catch(() => null);
    if (!body || typeof body !== "object") {
      return c.json({ error: "JSON payload tidak valid" }, 400);
    }
    const db = getDb(c.env.DB);
    const existing = await db
      .select()
      .from(mediaMeta)
      .where(eq(mediaMeta.id, id))
      .get();
    if (!existing) return c.json({ error: "Media tidak ditemukan" }, 404);

    const updatePayload: Record<string, any> = {
      alt: body.alt ?? existing.alt ?? "",
      title: body.title ?? existing.title ?? "",
      description: body.description ?? existing.description ?? "",
      caption: body.caption ?? existing.caption ?? "",
    };

    const rawNewFilename = String(body.newFilename ?? body.filename ?? "").trim();
    const lastSlash = existing.key.lastIndexOf("/");
    const dirPrefix = lastSlash >= 0 ? existing.key.slice(0, lastSlash + 1) : "";
    const oldFilename = lastSlash >= 0 ? existing.key.slice(lastSlash + 1) : existing.key;

    let finalKey = existing.key;
    let finalUrl = existing.url;

    if (rawNewFilename && rawNewFilename !== oldFilename) {
      if (
        rawNewFilename.includes("..") ||
        rawNewFilename.includes("/") ||
        rawNewFilename.includes("\\")
      ) {
        return c.json(
          { error: "Nama file tidak valid (path traversal ditolak)" },
          400
        );
      }

      const sanitizedName = rawNewFilename
        .replace(/[^a-zA-Z0-9._-]/g, "-")
        .replace(/^\.+/, "")
        .slice(0, 120);

      if (!sanitizedName) {
        return c.json({ error: "Nama file tidak valid" }, 400);
      }

      const oldExtMatch = oldFilename.match(/(\.[a-zA-Z0-9]+)$/);
      const safeName =
        !sanitizedName.includes(".") && oldExtMatch
          ? `${sanitizedName}${oldExtMatch[1]}`
          : sanitizedName;
      const newExt = safeName.split(".").pop()?.toLowerCase() || "";
      if (!ALLOWED_MEDIA_EXTS[newExt]) {
        return c.json(
          {
            error: `Ekstensi file '.${newExt}' tidak diizinkan untuk rename media.`,
          },
          400
        );
      }
      const nextKey = `${dirPrefix}${safeName}`;

      if (nextKey !== existing.key) {
        const collision = await db
          .select({ id: mediaMeta.id })
          .from(mediaMeta)
          .where(eq(mediaMeta.key, nextKey))
          .get();
        if (collision && collision.id !== id) {
          return c.json({ error: "Nama file sudah digunakan" }, 409);
        }

        const r2 = getBucket(c);
        if (r2) {
          const oldObj = await r2.get(existing.key);
          if (oldObj) {
            const buffer = await oldObj.arrayBuffer();
            const contentType =
              oldObj.httpMetadata?.contentType ||
              existing.type ||
              "application/octet-stream";
            await r2.put(nextKey, buffer, {
              httpMetadata: { contentType },
            });
            await r2.delete(existing.key);
          }
        }

        finalKey = nextKey;
        finalUrl =
          existing.url.startsWith("/uploads/") && !nextKey.startsWith("uploads/")
            ? `/uploads/${nextKey}`
            : `/${nextKey}`;
        updatePayload.key = finalKey;
        updatePayload.url = finalUrl;
      }
    }

    await db
      .update(mediaMeta)
      .set(updatePayload)
      .where(eq(mediaMeta.id, id))
      .run();

    return c.json({
      success: true,
      message: "Metadata media diperbarui",
      key: finalKey,
      url: finalUrl,
    });
  } catch (e: any) {
    return c.json({ error: e.message }, 500);
  }
});

// 5. SERVE FILE (Public)
mediaRouter.get("/file/*", async c => {
  const rawKey = c.req.path.replace("/api/media/file/", "");
  let decodedKey = "";
  try {
    decodedKey = decodeURIComponent(rawKey);
  } catch {
    return c.text("Bad Request: Malformed URI", 400);
  }
  if (
    !decodedKey ||
    decodedKey.includes("..") ||
    decodedKey.includes("\\") ||
    decodedKey.includes("\0") ||
    decodedKey.startsWith("/")
  ) {
    return c.text("Bad Request: Invalid path", 400);
  }

  const r2 = getBucket(c);
  if (!r2) return c.text("R2 Putus", 500);

  const obj = await r2.get(decodedKey);
  if (!obj) return c.text("Not found", 404);

  const headers = new Headers();
  obj.writeHttpMetadata(headers as any);
  headers.set("etag", obj.httpEtag);
  headers.set("Cache-Control", "public, max-age=31536000");
  headers.set("X-Content-Type-Options", "nosniff");

  let currentType = (headers.get("Content-Type") || "").split(";")[0].trim().toLowerCase();
  if (!currentType || currentType === "application/octet-stream") {
    if (decodedKey.match(/\.(jpg|jpeg)$/i)) currentType = "image/jpeg";
    else if (decodedKey.match(/\.png$/i)) currentType = "image/png";
    else if (decodedKey.match(/\.webp$/i)) currentType = "image/webp";
    else if (decodedKey.match(/\.gif$/i)) currentType = "image/gif";
    else if (decodedKey.match(/\.avif$/i)) currentType = "image/avif";
    else currentType = "application/octet-stream";
    headers.set("Content-Type", currentType);
  }

  if (!SAFE_INLINE_IMAGE_TYPES.has(currentType)) {
    headers.set("Content-Security-Policy", "sandbox; default-src 'none'");
    if (
      currentType.includes("html") ||
      currentType.includes("javascript") ||
      currentType.includes("xml") ||
      currentType.includes("svg")
    ) {
      headers.set("Content-Disposition", "attachment");
    }
  }

  return new Response(obj.body as any, { headers });
});

// 6. DELETE (RBAC: Minimal Editor)
mediaRouter.delete("/:id", requireMinRole("editor"), async c => {
  const id = Number(c.req.param("id"));
  if (isNaN(id)) return c.json({ error: "Invalid ID" }, 400);

  const r2 = getBucket(c);
  const db = getDb(c.env.DB);

  const file = await db
    .select({ key: mediaMeta.key })
    .from(mediaMeta)
    .where(eq(mediaMeta.id, id))
    .get();

  if (!file) {
    return c.json({ error: "Media tidak ditemukan" }, 404);
  }

  if (r2) {
    await r2.delete(file.key).catch(() => {});
  }
  await db.delete(mediaMeta).where(eq(mediaMeta.id, id)).run();
  return c.json({ success: true, message: "Media dihapus" });
});

export default mediaRouter;

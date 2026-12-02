import { Hono } from "hono";
import type { Context } from "hono";
import type { Bindings } from "../../types";
import {
  buildCollectionSchemas,
  getCollection,
  HookFilterError,
  kernelHooks,
  listCollections,
  type CollectionDefinition,
} from "@cmsmu/core";
import {
  createCachedQuery,
  createCollectionRepository,
  ensureCollectionMigrated,
} from "@cmsmu/db";
import { buildCollectionSduiSchema } from "@cmsmu/schema-sdui";
import { isPluginActive } from "../index";

export const collectionsRouter = new Hono<{ Bindings: Bindings }>();
export const collectionsCache = createCachedQuery({
  namespace: "col",
  ttlSeconds: 120,
  ramTtlSeconds: 30,
});

const kvBoundCollectionsCaches = new WeakMap<
  object,
  ReturnType<typeof createCachedQuery>
>();

export function resolveCollectionsCache(env?: Partial<Bindings>) {
  const kv = env?.CACHE ?? env?.cmsmu_cache ?? null;
  if (!kv || typeof kv !== "object") {
    return collectionsCache;
  }
  let instance = kvBoundCollectionsCaches.get(kv);
  if (!instance) {
    instance = createCachedQuery({
      namespace: "col",
      kv: kv as any,
      ttlSeconds: 120,
      ramTtlSeconds: 30,
    });
    kvBoundCollectionsCaches.set(kv, instance);
  }
  return instance;
}

async function invalidateCollectionCaches(
  env: Partial<Bindings> | undefined,
  collectionName: string
): Promise<void> {
  const activeCache = resolveCollectionsCache(env);
  await activeCache.invalidate(`${collectionName}:`, { prefix: true });
  if (activeCache !== collectionsCache) {
    await collectionsCache.invalidate(`${collectionName}:`, { prefix: true });
  }
}

function getSafeExecutionCtx(c: Context) {
  try {
    return c.executionCtx;
  } catch {
    return undefined;
  }
}

function jsonError(
  c: Context,
  status: 400 | 401 | 403 | 404 | 409 | 422 | 500,
  code: string,
  message: string,
  details?: unknown
) {
  return c.json(
    {
      success: false,
      error: {
        code,
        message,
        ...(details !== undefined ? { details } : {}),
      },
    },
    status
  );
}

function getUserFromContext(c: Context): { id: number; role: string } | null {
  const user = c.get("user" as never) as
    | { id?: number | string; role?: string }
    | undefined;
  if (!user || !user.id) return null;
  return {
    id: Number(user.id),
    role: String(user.role || "subscriber").toLowerCase(),
  };
}

function hasRoleAccess(userRole: string, allowedRoles: string[]): boolean {
  if (userRole === "superadmin") return true;
  return allowedRoles.map(r => r.toLowerCase()).includes(userRole);
}

async function resolveTargetCollection(
  c: Context<{ Bindings: Bindings }>,
  accessType: "read" | "write"
): Promise<
  | { ok: true; collection: CollectionDefinition; user: { id: number; role: string } }
  | { ok: false; response: Response }
> {
  const user = getUserFromContext(c);
  if (!user) {
    return {
      ok: false,
      response: jsonError(
        c,
        401,
        "ERR_UNAUTHORIZED",
        "Sesi otentikasi tidak ditemukan atau kadaluwarsa."
      ),
    };
  }

  const name = c.req.param("name") || "";
  if (!/^[a-z][a-z0-9_]{1,40}$/.test(name)) {
    return {
      ok: false,
      response: jsonError(
        c,
        400,
        "ERR_INVALID_COLLECTION_NAME",
        `Format nama collection "${name}" tidak valid.`
      ),
    };
  }

  const collection = getCollection(name);
  if (!collection) {
    return {
      ok: false,
      response: jsonError(
        c,
        404,
        "ERR_COLLECTION_NOT_FOUND",
        `Collection "${name}" tidak ditemukan.`
      ),
    };
  }

  // Jika collection dimiliki oleh plugin tertentu, pastikan plugin tersebut sedang aktif
  if (collection.pluginId) {
    const active = await isPluginActive(c.env.DB, collection.pluginId);
    if (!active) {
      return {
        ok: false,
        response: jsonError(
          c,
          403,
          "ERR_PLUGIN_DISABLED",
          `Plugin "${collection.pluginId}" pemilik collection "${name}" sedang dinonaktifkan.`
        ),
      };
    }
  }

  const allowedRoles =
    accessType === "read" ? collection.access.read : collection.access.write;
  if (!hasRoleAccess(user.role, allowedRoles)) {
    return {
      ok: false,
      response: jsonError(
        c,
        403,
        "ERR_FORBIDDEN_COLLECTION_ACCESS",
        `Role "${user.role}" tidak memiliki izin ${accessType} pada collection "${collection.label}".`
      ),
    };
  }

  // Lazy per-isolate migration (hanya berjalan di rute admin/collection)
  await ensureCollectionMigrated(c.env.DB, collection);

  return { ok: true, collection, user };
}

/**
 * 1. GET /api/plugins/collections
 * Mengembalikan daftar seluruh collection yang terdaftar dan aktif.
 */
collectionsRouter.get("/", async c => {
  const user = getUserFromContext(c);
  if (!user) {
    return jsonError(c, 401, "ERR_UNAUTHORIZED", "Butuh login terlebih dahulu.");
  }

  const all = listCollections();
  const visible: Array<Record<string, unknown>> = [];

  for (const col of all) {
    if (!hasRoleAccess(user.role, col.access.read)) continue;
    if (col.pluginId) {
      const active = await isPluginActive(c.env.DB, col.pluginId);
      if (!active) continue;
    }
    visible.push({
      name: col.name,
      tableName: col.tableName,
      label: col.label,
      description: col.description || "",
      icon: col.icon,
      menuGroup: col.menuGroup,
      pluginId: col.pluginId || "collections-plugin",
      workflow: col.workflow,
      access: col.access,
      listFields: col.listFields,
    });
  }

  return c.json({
    success: true,
    collections: visible,
  });
});

/**
 * 2. GET /api/plugins/collections/:name/schema
 * Mengembalikan definisi SDUI Form & Table untuk Admin View Generik.
 */
collectionsRouter.get("/:name/schema", async c => {
  const resolved = await resolveTargetCollection(c, "read");
  if (!resolved.ok) return resolved.response;

  const sduiSchema = buildCollectionSduiSchema(resolved.collection);
  return c.json({
    success: true,
    schema: sduiSchema,
  });
});

/**
 * 3. GET /api/plugins/collections/:name
 * Mengambil daftar record dengan Multi-Tier Cache (L1 RAM + L2 KV) + Keyset Cursor & Lookahead LIMIT N+1.
 */
collectionsRouter.get("/:name", async c => {
  const resolved = await resolveTargetCollection(c, "read");
  if (!resolved.ok) return resolved.response;

  const { collection } = resolved;
  const { listQuerySchema } = buildCollectionSchemas(collection);

  const rawQuery: Record<string, string> = {};
  const url = new URL(c.req.url);
  url.searchParams.forEach((v, k) => {
    rawQuery[k] = v;
  });

  const parsedQuery = listQuerySchema.safeParse(rawQuery);
  if (!parsedQuery.success) {
    return jsonError(
      c,
      400,
      parsedQuery.error.issues[0]?.code || "ERR_INVALID_QUERY",
      parsedQuery.error.message,
      parsedQuery.error.issues
    );
  }

  const cache = resolveCollectionsCache(c.env);
  const cacheKey = `${collection.name}:list:${JSON.stringify(parsedQuery.data)}`;
  const repo = createCollectionRepository(c.env.DB, collection);
  const beforeStats = cache.getStats();
  let result;
  try {
    result = await cache.get(cacheKey, () => repo.list(parsedQuery.data));
  } catch (err: any) {
    const msg = String(err?.message || "Query tidak valid");
    if (msg.includes("ERR_REPO_")) {
      return jsonError(c, 400, "ERR_INVALID_QUERY", msg);
    }
    throw err;
  }
  const afterStats = cache.getStats();
  const cacheTier =
    afterStats.l1Hits > beforeStats.l1Hits
      ? "ram"
      : afterStats.l2Hits > beforeStats.l2Hits
        ? "kv"
        : "miss";
  c.header("X-CMSMu-Cache", cacheTier);

  return c.json({
    success: true,
    items: result.items,
    hasNextPage: result.hasNextPage,
    nextCursor: result.nextCursor,
  });
});

/**
 * 4. GET /api/plugins/collections/:name/:id
 * Mengambil satu record berdasarkan ID integer positif melalui Multi-Tier Cache.
 */
collectionsRouter.get("/:name/:id", async c => {
  const resolved = await resolveTargetCollection(c, "read");
  if (!resolved.ok) return resolved.response;

  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id) || id <= 0) {
    return jsonError(c, 400, "ERR_INVALID_ID", "ID record harus berupa integer positif.");
  }

  const cache = resolveCollectionsCache(c.env);
  const cacheKey = `${resolved.collection.name}:item:${id}`;
  const repo = createCollectionRepository(c.env.DB, resolved.collection);
  const item = await cache.get(cacheKey, () => repo.getById(id));
  if (!item) {
    return jsonError(c, 404, "ERR_RECORD_NOT_FOUND", `Record #${id} tidak ditemukan.`);
  }

  return c.json({
    success: true,
    data: item,
  });
});

/**
 * 5. POST /api/plugins/collections/:name
 * Membuat record baru dengan validasi Zod Builder + Hook Lifecycle Engine.
 */
collectionsRouter.post("/:name", async c => {
  const resolved = await resolveTargetCollection(c, "write");
  if (!resolved.ok) return resolved.response;

  const { collection, user } = resolved;
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return jsonError(c, 400, "ERR_INVALID_JSON", "Body request harus berupa JSON valid.");
  }

  const { createSchema } = buildCollectionSchemas(collection);
  const parsed = createSchema.safeParse(body);
  if (!parsed.success) {
    const firstCode = parsed.error.issues[0]?.code || "ERR_VALIDATION_FAILED";
    const status = firstCode === "ERR_UNKNOWN_FIELD" ? 400 : 422;
    return jsonError(c, status, firstCode, parsed.error.message, parsed.error.issues);
  }

  let filteredData: Record<string, unknown>;
  try {
    filteredData = await kernelHooks.applyFilters(
      `collection:${collection.name}:before_insert`,
      parsed.data,
      { user, collection: collection.name }
    );
  } catch (err: any) {
    if (err instanceof HookFilterError || err?.name === "HookFilterError") {
      return jsonError(c, 400, "ERR_HOOK_FILTER_REJECTED", err.message);
    }
    throw err;
  }

  const repo = createCollectionRepository(c.env.DB, collection);
  const created = await repo.create(filteredData, user.id);
  const execCtx = getSafeExecutionCtx(c);

  await invalidateCollectionCaches(c.env, collection.name);
  const hookCtx = {
    actorId: user.id,
    waitUntil: execCtx?.waitUntil?.bind(execCtx),
    meta: { user, collection: collection.name, env: c.env, executionCtx: execCtx },
  };
  await kernelHooks.doAction(`collection:${collection.name}:after_insert`, created, hookCtx);
  await kernelHooks.doAction(
    "collection:after_insert",
    { collection: collection.name, record: created },
    hookCtx
  );

  return c.json(
    {
      success: true,
      data: created,
    },
    201
  );
});

/**
 * 6. PATCH /api/plugins/collections/:name/:id
 * Memperbarui record secara parsial dengan validasi Zod Builder + Hook Lifecycle Engine.
 */
collectionsRouter.patch("/:name/:id", async c => {
  const resolved = await resolveTargetCollection(c, "write");
  if (!resolved.ok) return resolved.response;

  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id) || id <= 0) {
    return jsonError(c, 400, "ERR_INVALID_ID", "ID record harus berupa integer positif.");
  }

  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return jsonError(c, 400, "ERR_INVALID_JSON", "Body request harus berupa JSON valid.");
  }

  const { collection, user } = resolved;
  const { updateSchema } = buildCollectionSchemas(collection);
  const parsed = updateSchema.safeParse(body);
  if (!parsed.success) {
    const firstCode = parsed.error.issues[0]?.code || "ERR_VALIDATION_FAILED";
    const status = firstCode === "ERR_UNKNOWN_FIELD" || firstCode === "ERR_EMPTY_UPDATE" ? 400 : 422;
    return jsonError(c, status, firstCode, parsed.error.message, parsed.error.issues);
  }

  let filteredData: Record<string, unknown>;
  try {
    filteredData = await kernelHooks.applyFilters(
      `collection:${collection.name}:before_update`,
      parsed.data,
      { id, user, collection: collection.name }
    );
  } catch (err: any) {
    if (err instanceof HookFilterError || err?.name === "HookFilterError") {
      return jsonError(c, 400, "ERR_HOOK_FILTER_REJECTED", err.message);
    }
    throw err;
  }

  const repo = createCollectionRepository(c.env.DB, collection);
  const updated = await repo.update(id, filteredData);
  if (!updated) {
    return jsonError(c, 404, "ERR_RECORD_NOT_FOUND", `Record #${id} tidak ditemukan.`);
  }

  const execCtx = getSafeExecutionCtx(c);
  await invalidateCollectionCaches(c.env, collection.name);
  const hookCtx = {
    actorId: user.id,
    waitUntil: execCtx?.waitUntil?.bind(execCtx),
    meta: { id, user, collection: collection.name, env: c.env, executionCtx: execCtx },
  };
  await kernelHooks.doAction(`collection:${collection.name}:after_update`, updated, hookCtx);
  await kernelHooks.doAction(
    "collection:after_update",
    { collection: collection.name, id, record: updated },
    hookCtx
  );

  return c.json({
    success: true,
    data: updated,
  });
});

/**
 * 7. DELETE /api/plugins/collections/:name/:id
 * Menghapus record secara Soft Delete (deleted_at) + Hook Lifecycle Engine.
 */
collectionsRouter.delete("/:name/:id", async c => {
  const resolved = await resolveTargetCollection(c, "write");
  if (!resolved.ok) return resolved.response;

  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id) || id <= 0) {
    return jsonError(c, 400, "ERR_INVALID_ID", "ID record harus berupa integer positif.");
  }

  const { collection, user } = resolved;
  const execCtx = getSafeExecutionCtx(c);
  const hookCtx = {
    actorId: user.id,
    waitUntil: execCtx?.waitUntil?.bind(execCtx),
    meta: { id, user, collection: collection.name, env: c.env, executionCtx: execCtx },
  };

  await kernelHooks.doAction(
    `collection:${collection.name}:before_delete`,
    { id, collection: collection.name },
    hookCtx
  );

  const repo = createCollectionRepository(c.env.DB, collection);
  const deleted = await repo.softDelete(id);
  if (!deleted) {
    return jsonError(c, 404, "ERR_RECORD_NOT_FOUND", `Record #${id} tidak ditemukan.`);
  }

  await invalidateCollectionCaches(c.env, collection.name);
  await kernelHooks.doAction(
    `collection:${collection.name}:after_delete`,
    { id, collection: collection.name },
    hookCtx
  );
  await kernelHooks.doAction(
    "collection:after_delete",
    { id, collection: collection.name },
    hookCtx
  );

  return c.json({
    success: true,
  });
});

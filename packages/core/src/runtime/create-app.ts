/**
 * ⚡ @cmsmu/core — Opt-In Serverless Kernel Factory (`createCmsMuApp`)
 * Membangun Worker/API mandiri berbasis `@cmsmu/*` tanpa menyalin `apps/cms-api`:
 * wrapEdgeSecurity + Fail-Closed JWT + Dynamic Collections Auto-CRUD + Isolated HookEngine.
 */
import { createCachedQuery, createCollectionRepository, ensureCollectionMigrated } from "@cmsmu/db";
import type { D1Database } from "@cloudflare/workers-types";
import { buildCollectionSchemas, type CollectionDefinition } from "../collections";
import { createHookEngine, HookFilterError, type HookEngine } from "../hooks";
import { isTokenRevoked, revokeUserTokens, wrapEdgeSecurity } from "../security";
import {
  generateUserToken,
  hashPasswordPbkdf2,
  timingSafeEqual,
  verifyUserToken,
  type UserTokenPayload,
} from "../services/auth/auth.helper";

export interface CmsMuKernelEnv {
  DB?: D1Database;
  CACHE?: any;
  SESSION?: any;
  JWT_SECRET?: string;
  SESSION_SECRET?: string;
  ALLOWED_ORIGINS?: string;
  AUTH_RATE_LIMIT_MAX?: string | number;
  [key: string]: unknown;
}

export type CmsMuRouteHandler = (request: Request, env: CmsMuKernelEnv, ctx?: unknown) => Promise<Response> | Response;

export interface CmsMuKernelPluginContext {
  readonly hooks: HookEngine;
  registerCollection(collection: CollectionDefinition): void;
  addRoute(method: string, path: string, handler: CmsMuRouteHandler): void;
}

export interface CmsMuKernelPlugin {
  readonly id: string;
  readonly basePath?: string;
  readonly fetch?: CmsMuRouteHandler;
  register?(context: CmsMuKernelPluginContext): void;
}

export interface CmsMuKernelAuthUser {
  id: number | string;
  username: string;
  name?: string | null;
  role?: string | null;
  avatar?: string | null;
}

export interface CmsMuKernelAuthConfig {
  enabled?: boolean;
  cookieName?: string;
  ttlSeconds?: number;
  verifyCredentials?: (username: string, password: string, env: CmsMuKernelEnv) => Promise<CmsMuKernelAuthUser | null>;
}

export interface CmsMuAppConfig {
  name?: string;
  version?: string;
  allowedOrigins?: string[];
  collections?: CollectionDefinition[];
  plugins?: CmsMuKernelPlugin[];
  hooks?: HookEngine;
  auth?: CmsMuKernelAuthConfig;
  cacheTtlSeconds?: number;
}

export interface CmsMuAppInstance {
  readonly fetch: (request: Request, env?: CmsMuKernelEnv, ctx?: unknown) => Promise<Response>;
  readonly hooks: HookEngine;
  readonly collections: ReadonlyMap<string, CollectionDefinition>;
  readonly plugins: readonly string[];
  readonly config: Readonly<CmsMuAppConfig>;
}

const json = (payload: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(payload), { status, headers: { "Content-Type": "application/json; charset=utf-8", ...headers } });

const jsonErr = (status: number, code: string, message: string, details?: unknown) =>
  json({ success: false, error: { code, message, ...(details !== undefined ? { details } : {}) } }, status);

function safeDecode(val: string): string {
  try {
    return decodeURIComponent(val);
  } catch {
    return "";
  }
}

function extractToken(request: Request, cookieName: string): string {
  const auth = request.headers.get("Authorization");
  if (auth && auth.startsWith("Bearer ")) return auth.slice(7).trim();
  for (const part of (request.headers.get("Cookie") || "").split(";")) {
    const [k, ...rest] = part.trim().split("=");
    if (k === cookieName || k === "cmsmu_token" || k === "labmu_token") {
      return safeDecode(rest.join("=").trim());
    }
  }
  return "";
}

const hasRole = (role: string, allowed: readonly string[]) =>
  role.toLowerCase() === "superadmin" || allowed.some(r => r.toLowerCase() === role.toLowerCase());

function parseCollectionPath(pathname: string): { name: string; id?: string } | null {
  for (const prefix of ["/api/collections", "/api/plugins/collections"]) {
    if (pathname === prefix || pathname === `${prefix}/`) return { name: "" };
    if (pathname.startsWith(`${prefix}/`)) {
      const rest = pathname.slice(prefix.length + 1).split("/").filter(Boolean);
      if (rest.length === 1) {
        const name = safeDecode(rest[0]);
        return name ? { name } : null;
      }
      if (rest.length === 2) {
        const name = safeDecode(rest[0]);
        const id = safeDecode(rest[1]);
        return name && id ? { name, id } : null;
      }
    }
  }
  return null;
}

async function verifyDbCredentials(username: string, password: string, env: CmsMuKernelEnv): Promise<CmsMuKernelAuthUser | null> {
  if (!env.DB) return null;
  const row = (await env.DB.prepare("SELECT id, username, name, role, avatar, password FROM users WHERE username = ? LIMIT 1").bind(username).first()) as Record<string, unknown> | null;
  if (!row || typeof row.password !== "string" || !row.password.startsWith("pbkdf2$sha256$")) return null;
  const saltHex = row.password.split("$")[3];
  if (!saltHex || !timingSafeEqual(await hashPasswordPbkdf2(password, saltHex), row.password)) return null;
  return {
    id: row.id as number | string,
    username: String(row.username),
    name: row.name ? String(row.name) : String(row.username),
    role: row.role ? String(row.role) : "subscriber",
    avatar: row.avatar ? String(row.avatar) : "",
  };
}

export function createCmsMuApp(config: CmsMuAppConfig = {}): CmsMuAppInstance {
  const appName = config.name || "cmsmu-app";
  const appVersion = config.version || "1.0.0";
  const hooks = config.hooks ?? createHookEngine();
  const collections = new Map<string, CollectionDefinition>();
  const customRoutes = new Map<string, CmsMuRouteHandler>();
  const mountedPlugins: CmsMuKernelPlugin[] = [];
  const cacheTtl = config.cacheTtlSeconds ?? 120;
  const cookieName = config.auth?.cookieName || "cmsmu_token";
  const ttlSeconds = config.auth?.ttlSeconds ?? 86400 * 7;
  const authEnabled = config.auth?.enabled !== false;

  const kvCaches = new WeakMap<object, ReturnType<typeof createCachedQuery>>();
  const fallbackCache = createCachedQuery({ namespace: `app:${appName}`, ttlSeconds: cacheTtl, ramTtlSeconds: 30 });
  const getCache = (env: CmsMuKernelEnv) => {
    const kv = env.CACHE;
    if (!kv || typeof kv !== "object") return fallbackCache;
    let c = kvCaches.get(kv);
    if (!c) {
      c = createCachedQuery({ namespace: `app:${appName}`, kv, ttlSeconds: cacheTtl, ramTtlSeconds: 30 });
      kvCaches.set(kv, c);
    }
    return c;
  };

  for (const col of config.collections ?? []) collections.set(col.name, col);
  const pluginCtx: CmsMuKernelPluginContext = {
    hooks,
    registerCollection: col => { collections.set(col.name, col); },
    addRoute: (method, routePath, handler) => { customRoutes.set(`${method.toUpperCase()} ${routePath}`, handler); },
  };
  for (const plugin of config.plugins ?? []) {
    mountedPlugins.push(plugin);
    plugin.register?.(pluginCtx);
  }

  async function resolveActor(req: Request, env: CmsMuKernelEnv): Promise<{ user: UserTokenPayload | null; misconfigured?: string }> {
    const rawToken = extractToken(req, cookieName);
    if (!rawToken) return { user: null };
    try {
      const payload = await verifyUserToken(rawToken, String(env.JWT_SECRET || env.SESSION_SECRET || "").trim());
      if (!payload || (await isTokenRevoked(env, payload.id, payload.iat, payload.iatMs))) return { user: null };
      return { user: payload };
    } catch (e: any) {
      return { user: null, misconfigured: e?.message || "Invalid JWT secret configuration" };
    }
  }

  const innerFetch = async (request: Request, rawEnv: CmsMuKernelEnv = {}, ctx?: unknown): Promise<Response> => {
    const env = rawEnv || {};
    const url = new URL(request.url);
    const pathname = url.pathname;
    const method = request.method.toUpperCase();

    if (method === "GET" && pathname === "/api/health") {
      return json({ success: true, status: "ok", name: appName, version: appVersion, runtime: "cmsmu-kernel", collections: Array.from(collections.keys()), plugins: mountedPlugins.map(p => p.id) });
    }

    if (authEnabled && method === "POST" && pathname === "/api/users/login") {
      const body = (await request.json().catch(() => null)) as { username?: string; password?: string } | null;
      const username = String(body?.username || "").trim();
      const password = String(body?.password || "");
      if (!username || !password) return jsonErr(400, "ERR_INVALID_CREDENTIALS", "Username dan password wajib diisi.");
      const user = await (config.auth?.verifyCredentials ?? verifyDbCredentials)(username, password, env);
      if (!user) return jsonErr(401, "ERR_UNAUTHORIZED", "Kredensial tidak valid.");
      try {
        const token = await generateUserToken(user, String(env.JWT_SECRET || env.SESSION_SECRET || "").trim(), ttlSeconds);
        const secure = url.protocol === "https:" ? "; Secure" : "";
        return json(
          { success: true, user: { id: user.id, username: user.username, name: user.name || user.username, role: user.role || "subscriber", avatar: user.avatar || "" } },
          200,
          { "Set-Cookie": `${cookieName}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${ttlSeconds}${secure}` }
        );
      } catch (e: any) {
        return jsonErr(500, "ERR_AUTH_MISCONFIGURED", e?.message || "Signing secret error");
      }
    }

    if (authEnabled && method === "GET" && pathname === "/api/users/me") {
      const { user, misconfigured } = await resolveActor(request, env);
      if (misconfigured) return jsonErr(500, "ERR_AUTH_MISCONFIGURED", misconfigured);
      return user ? json({ success: true, user }) : jsonErr(401, "ERR_UNAUTHORIZED", "Sesi tidak ditemukan atau sudah berakhir.");
    }

    if (authEnabled && method === "POST" && pathname === "/api/users/logout") {
      const { user } = await resolveActor(request, env);
      if (user?.id !== undefined) await revokeUserTokens(env, user.id);
      return json({ success: true, message: "Logout berhasil" }, 200, { "Set-Cookie": `${cookieName}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0` });
    }

    const colRoute = parseCollectionPath(pathname);
    if (colRoute) {
      if (colRoute.name === "" && method === "GET") {
        const { user } = await resolveActor(request, env);
        const visible = Array.from(collections.values()).filter(c => c.access.read.includes("public") || (user && hasRole(user.role, c.access.read)));
        return json({ success: true, collections: visible.map(c => ({ name: c.name, label: c.label, tableName: c.tableName, access: c.access })) });
      }
      const col = collections.get(colRoute.name);
      if (!col) return jsonErr(404, "ERR_COLLECTION_NOT_FOUND", `Collection "${colRoute.name}" tidak ditemukan.`);
      if (!env.DB) return jsonErr(500, "ERR_MISSING_DB", "Binding D1 (env.DB) diperlukan.");

      const allowedRoles = method === "GET" ? col.access.read : col.access.write;
      const isPublicRead = method === "GET" && allowedRoles.some(r => r.toLowerCase() === "public");
      const { user, misconfigured } = await resolveActor(request, env);
      if (misconfigured && !isPublicRead) return jsonErr(500, "ERR_AUTH_MISCONFIGURED", misconfigured);
      if (!isPublicRead) {
        if (!user) return jsonErr(401, "ERR_UNAUTHORIZED", "Autentikasi diperlukan.");
        if (!hasRole(user.role, allowedRoles)) return jsonErr(403, "ERR_FORBIDDEN", `Role "${user.role}" tidak memiliki akses.`);
      }

      await ensureCollectionMigrated(env.DB, col);
      const repo = createCollectionRepository(env.DB, col);
      const schemas = buildCollectionSchemas(col);
      const cache = getCache(env);

      if (method === "GET" && !colRoute.id) {
        const rawQuery: Record<string, string> = {};
        url.searchParams.forEach((v, k) => { rawQuery[k] = v; });
        const parsed = schemas.listQuerySchema.safeParse(rawQuery);
        if (!parsed.success) return jsonErr(400, parsed.error.issues[0]?.code || "ERR_INVALID_QUERY", parsed.error.message, parsed.error.issues);
        const before = cache.getStats();
        const res = await cache.get(`${col.name}:list:${JSON.stringify(parsed.data)}`, () => repo.list(parsed.data));
        const after = cache.getStats();
        const tier = after.l1Hits > before.l1Hits ? "ram" : after.l2Hits > before.l2Hits ? "kv" : "miss";
        return json({ success: true, items: res.items, hasNextPage: res.hasNextPage, nextCursor: res.nextCursor }, 200, { "X-CMSMu-Cache": tier });
      }
      if (method === "GET" && colRoute.id) {
        const id = Number(colRoute.id);
        if (!Number.isInteger(id) || id <= 0) return jsonErr(400, "ERR_INVALID_ID", "ID harus integer positif.");
        const item = await cache.get(`${col.name}:item:${id}`, () => repo.getById(id));
        return item ? json({ success: true, data: item }) : jsonErr(404, "ERR_RECORD_NOT_FOUND", `Record #${id} tidak ditemukan.`);
      }
      if (method === "POST" && !colRoute.id) {
        const parsed = schemas.createSchema.safeParse(await request.json().catch(() => null));
        if (!parsed.success) return jsonErr(400, "ERR_VALIDATION", parsed.error.message, parsed.error.issues);
        try {
          const filtered = (await hooks.applyFilters("collection:before_insert", parsed.data, { collection: col.name, user }, { actorId: user?.id })) as Record<string, unknown>;
          const created = await repo.create(filtered, user ? Number(user.id) || null : null);
          await cache.invalidate(`${col.name}:`, { prefix: true });
          await hooks.doAction("collection:after_insert", { collection: col.name, data: created, actorId: user?.id }, { actorId: user?.id });
          return json({ success: true, data: created }, 201);
        } catch (e: any) {
          return (e instanceof HookFilterError || e?.name === "HookFilterError") ? jsonErr(400, "ERR_HOOK_REJECTED", e.message) : jsonErr(500, "ERR_INSERT_FAILED", e?.message || "Insert gagal");
        }
      }
      if ((method === "PATCH" || method === "PUT") && colRoute.id) {
        const id = Number(colRoute.id);
        if (!Number.isInteger(id) || id <= 0) return jsonErr(400, "ERR_INVALID_ID", "ID harus integer positif.");
        const parsed = schemas.updateSchema.safeParse(await request.json().catch(() => null));
        if (!parsed.success) return jsonErr(400, "ERR_VALIDATION", parsed.error.message, parsed.error.issues);
        try {
          const filtered = (await hooks.applyFilters("collection:before_update", parsed.data, { collection: col.name, id, user }, { actorId: user?.id })) as Record<string, unknown>;
          const updated = await repo.update(id, filtered);
          if (!updated) return jsonErr(404, "ERR_RECORD_NOT_FOUND", `Record #${id} tidak ditemukan.`);
          await cache.invalidate(`${col.name}:`, { prefix: true });
          await hooks.doAction("collection:after_update", { collection: col.name, id, data: updated, actorId: user?.id }, { actorId: user?.id });
          return json({ success: true, data: updated });
        } catch (e: any) {
          return (e instanceof HookFilterError || e?.name === "HookFilterError") ? jsonErr(400, "ERR_HOOK_REJECTED", e.message) : jsonErr(500, "ERR_UPDATE_FAILED", e?.message || "Update gagal");
        }
      }
      if (method === "DELETE" && colRoute.id) {
        const id = Number(colRoute.id);
        if (!Number.isInteger(id) || id <= 0) return jsonErr(400, "ERR_INVALID_ID", "ID harus integer positif.");
        if (!(await repo.softDelete(id))) return jsonErr(404, "ERR_RECORD_NOT_FOUND", `Record #${id} tidak ditemukan.`);
        await cache.invalidate(`${col.name}:`, { prefix: true });
        await hooks.doAction("collection:after_delete", { collection: col.name, id, actorId: user?.id }, { actorId: user?.id });
        return json({ success: true, deleted: true });
      }
    }

    const directRoute = customRoutes.get(`${method} ${pathname}`);
    if (directRoute) return directRoute(request, env, ctx);
    for (const plugin of mountedPlugins) {
      if (plugin.fetch && plugin.basePath && (pathname === plugin.basePath || pathname.startsWith(`${plugin.basePath}/`))) {
        return plugin.fetch(request, env, ctx);
      }
    }
    return jsonErr(404, "ERR_NOT_FOUND", `Route ${method} ${pathname} tidak ditemukan.`);
  };

  const securedFetch = wrapEdgeSecurity(innerFetch);
  const fetch = (request: Request, env: CmsMuKernelEnv = {}, ctx?: unknown): Promise<Response> => {
    const merged = [...(config.allowedOrigins ?? []), ...(env?.ALLOWED_ORIGINS ? String(env.ALLOWED_ORIGINS).split(",") : [])].map(s => s.trim()).filter(Boolean);
    const effectiveEnv = merged.length > 0 ? { ...env, ALLOWED_ORIGINS: Array.from(new Set(merged)).join(",") } : env;
    return Promise.resolve(securedFetch(request, effectiveEnv, ctx));
  };

  return { fetch, hooks, collections, plugins: mountedPlugins.map(p => p.id), config: Object.freeze({ ...config }) };
}

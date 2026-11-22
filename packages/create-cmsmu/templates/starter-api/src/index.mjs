/**
 * 🚀 CMSMu Starter API (Opt-In `@cmsmu/core` Kernel + Zero-Overquota Edge Runtime)
 * Project: __PROJECT_NAME__
 */

export const cmsMuKernelConfig = {
  name: "__PROJECT_NAME__",
  version: "0.1.0",
  allowedOrigins: ["http://localhost:4321", "http://localhost:8787"],
  collections: [],
  plugins: [],
};

let cachedKernelPromise = null;
async function getOptionalKernel() {
  if (!cachedKernelPromise) {
    cachedKernelPromise = import("@cmsmu/core")
      .then(mod =>
        typeof mod.createCmsMuApp === "function"
          ? mod.createCmsMuApp(cmsMuKernelConfig)
          : null
      )
      .catch(() => null);
  }
  return cachedKernelPromise;
}

function jsonResponse(payload, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", ...extraHeaders },
  });
}

async function listPublishedPosts(env, url) {
  const rawLimit = Number(url.searchParams.get("limit") || "12");
  const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(Math.trunc(rawLimit), 1), 50) : 12;
  const rawCursor = url.searchParams.get("cursor");
  const cursor = rawCursor ? Number(rawCursor) : null;
  const cacheKey = `posts:list:${limit}:${cursor ?? "root"}`;

  if (env?.CMSMU_CACHE) {
    const cached = await env.CMSMU_CACHE.get(cacheKey, "json");
    if (cached) return jsonResponse(cached, 200, { "x-cmsmu-cache": "HIT" });
  }
  if (!env?.DB) return jsonResponse({ items: [], hasNextPage: false, nextCursor: null });

  const hasCursor = Boolean(cursor && Number.isInteger(cursor) && cursor > 0);
  const sql = hasCursor
    ? "SELECT id, slug, title, excerpt, published_at FROM posts WHERE status = ? AND id < ? ORDER BY id DESC LIMIT ?"
    : "SELECT id, slug, title, excerpt, published_at FROM posts WHERE status = ? ORDER BY id DESC LIMIT ?";
  const stmt = hasCursor
    ? env.DB.prepare(sql).bind("published", cursor, limit + 1)
    : env.DB.prepare(sql).bind("published", limit + 1);

  const res = await stmt.all();
  const rows = Array.isArray(res?.results) ? res.results : [];
  const hasNextPage = rows.length > limit;
  const items = hasNextPage ? rows.slice(0, limit) : rows;
  const nextCursor = hasNextPage && items.length > 0 ? items[items.length - 1].id : null;
  const body = { items, hasNextPage, nextCursor };

  if (env?.CMSMU_CACHE) {
    await env.CMSMU_CACHE.put(cacheKey, JSON.stringify(body), { expirationTtl: 120 });
  }
  return jsonResponse(body, 200, { "x-cmsmu-cache": "MISS" });
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (request.method === "GET" && url.pathname === "/api/posts") {
      return await listPublishedPosts(env, url);
    }
    if (request.method === "POST" && url.pathname.startsWith("/api/webhooks/incoming/")) {
      const provider = url.pathname.split("/").pop() || "custom";
      const payload = await request.json().catch(() => ({}));
      if (ctx?.waitUntil) ctx.waitUntil(Promise.resolve({ provider, received: true }));
      return jsonResponse({ accepted: true, provider, keys: Object.keys(payload) });
    }

    const kernel = await getOptionalKernel();
    if (kernel) return await kernel.fetch(request, env, ctx);

    if (url.pathname === "/api/health") {
      return jsonResponse({
        status: "ok",
        project: "__PROJECT_NAME__",
        template: "starter-api",
        bindings: { d1: Boolean(env?.DB), kv: Boolean(env?.CMSMU_CACHE), r2: Boolean(env?.MEDIA_BUCKET) },
      });
    }
    return jsonResponse({
      name: "__PROJECT_NAME__",
      runtime: "CMSMu Headless Edge API",
      endpoints: ["/api/health", "/api/posts", "/api/collections", "/api/webhooks/incoming/:provider"],
    });
  },

  async queue(batch) {
    for (const message of batch.messages ?? []) message.ack();
  },
};

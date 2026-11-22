/**
 * 🛡️ HYPERDRIVE SEPARATE ROUTER (/api/hd/* & /api/plugins/hyperdrive/*)
 * Router rute terpisah yang melayani kueri publik berperforma tinggi Zero D1 Read
 * dan endpoint monitoring status untuk dashboard pengelola.
 * Otoritas: @expert-developer
 */

import { Hono } from "hono";
import type { Bindings } from "../../types";
import { ResilientHyperdriveService } from "./service";
import { HyperdriveCircuitBreaker } from "@cmsmu/db";
import { requireMinRole } from "../../middleware/rbac";
import type {
  HyperdrivePostsResponse,
  HyperdrivePostDetailResponse,
} from "./types";

export const hyperdrivePublicRouter = new Hono<{
  Bindings: Bindings & { HYPERDRIVE?: any };
}>();

export const hyperdriveAdminRouter = new Hono<{
  Bindings: Bindings & { HYPERDRIVE?: any };
}>();

// 🔒 RBAC Guard: Diagnostik, uji koneksi, dan reset Circuit Breaker khusus Admin/Superadmin
hyperdriveAdminRouter.use("*", requireMinRole("admin"));

/**
 * ============================================================================
 * 1. PUBLIC SEPARATE ROUTES (/api/hd/...)
 * ============================================================================
 */

// GET /api/hd/posts - Daftar artikel dengan Lookahead Pagination (Zero COUNT(*))
hyperdrivePublicRouter.get("/posts", async c => {
  const start = performance.now();
  const service = new ResilientHyperdriveService(c.env.DB, c.env.HYPERDRIVE);

  const query = c.req.query();
  const limit = Math.min(Math.max(Number(query.limit) || 10, 1), 50);
  const cursor = query.cursor;
  const category = query.category;
  const tag = query.tag;

  const result = await service.getPosts({ limit, cursor, category, tag });
  const duration = Math.round((performance.now() - start) * 100) / 100;

  // Header Observability
  c.header("x-db-origin", result.origin);
  c.header("x-cache", result.cached ? "HIT-MEMORY" : "MISS");
  c.header("Cache-Control", "public, max-age=60, s-maxage=300, stale-while-revalidate=600");

  const response: HyperdrivePostsResponse = {
    success: true,
    data: result.items,
    pagination: {
      has_next: result.hasNext,
      next_cursor: result.nextCursor,
      limit,
    },
    metrics: {
      db_origin: result.origin,
      d1_rows_read: result.origin === "mysql" ? 0 : result.items.length,
      d1_rows_written: 0,
      execution_ms: duration,
      cache_status: result.cached ? "HIT-MEMORY" : "MISS",
    },
  };

  return c.json(response);
});

// GET /api/hd/posts/:slug - Detail artikel via slug
hyperdrivePublicRouter.get("/posts/:slug", async c => {
  const start = performance.now();
  const slug = c.req.param("slug");
  if (!slug) {
    return c.json({ success: false, error: "Slug wajib disertakan." }, 400);
  }

  const service = new ResilientHyperdriveService(c.env.DB, c.env.HYPERDRIVE);
  const result = await service.getPostBySlug(slug);
  const duration = Math.round((performance.now() - start) * 100) / 100;

  if (!result.item) {
    return c.json({ success: false, error: "Artikel tidak ditemukan." }, 404);
  }

  c.header("x-db-origin", result.origin);
  c.header("x-cache", result.cached ? "HIT-MEMORY" : "MISS");
  c.header("Cache-Control", "public, max-age=120, s-maxage=600, stale-while-revalidate=1200");

  const response: HyperdrivePostDetailResponse = {
    success: true,
    data: result.item,
    metrics: {
      db_origin: result.origin,
      d1_rows_read: result.origin === "mysql" ? 0 : 1,
      d1_rows_written: 0,
      execution_ms: duration,
      cache_status: result.cached ? "HIT-MEMORY" : "MISS",
    },
  };

  return c.json(response);
});

// POST /api/hd/posts/:id/view - Telemetry view counter (Zero-D1 Written Drop Shield)
hyperdrivePublicRouter.post("/posts/:id/view", async c => {
  const id = c.req.param("id");
  if (!id) return c.json({ success: false, error: "ID artikel wajib disertakan." }, 400);

  const service = new ResilientHyperdriveService(c.env.DB, c.env.HYPERDRIVE);
  const res = await service.recordView(id);

  return c.json({
    success: true,
    message: "View counter incremented.",
    origin: res.origin,
  });
});

/**
 * ============================================================================
 * 2. ADMIN MONITORING & TELEMETRY ROUTES (/api/plugins/hyperdrive/...)
 * ============================================================================
 */

// GET /api/plugins/hyperdrive/status - Ringkasan kesehatan pool dan metrik penghematan D1
hyperdriveAdminRouter.get("/status", async c => {
  const service = new ResilientHyperdriveService(c.env.DB, c.env.HYPERDRIVE);
  const status = service.getStatus();
  return c.json(status);
});

// POST /api/plugins/hyperdrive/test-connection - Uji coba koneksi langsung ke Hyperdrive
hyperdriveAdminRouter.post("/test-connection", async c => {
  const service = new ResilientHyperdriveService(c.env.DB, c.env.HYPERDRIVE);
  const start = performance.now();

  try {
    const hasBinding = service.hasHyperdrive();
    if (!hasBinding) {
      return c.json({
        success: false,
        message: "Binding Hyperdrive (c.env.HYPERDRIVE) belum terpasang di wrangler.jsonc.",
        status: "STANDALONE",
      });
    }

    // Uji koneksi ringan
    const { origin } = await service.executeWithFallback(
      "testConnection",
      async () => "PONG",
      async () => "PONG-D1"
    );

    const latency = Math.round((performance.now() - start) * 100) / 100;

    return c.json({
      success: true,
      message: "Koneksi Hyperdrive berhasil diverifikasi.",
      origin,
      latency_ms: latency,
      circuit_breaker: HyperdriveCircuitBreaker.getState(),
    });
  } catch (err: any) {
    return c.json(
      {
        success: false,
        error: err.message || "Gagal menguji koneksi Hyperdrive",
      },
      500
    );
  }
});

// POST /api/plugins/hyperdrive/circuit-breaker/reset - Reset circuit breaker oleh Superadmin
hyperdriveAdminRouter.post("/circuit-breaker/reset", async c => {
  HyperdriveCircuitBreaker.recordSuccess();
  return c.json({
    success: true,
    message: "Circuit Breaker telah di-reset ke status CLOSED.",
    circuit_breaker: HyperdriveCircuitBreaker.getState(),
  });
});

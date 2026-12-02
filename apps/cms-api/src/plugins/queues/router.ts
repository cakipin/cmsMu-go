import { Hono } from "hono";
import type { Context } from "hono";
import type { Bindings } from "../../types";
import {
  assertSafeWebhookTargetUrl,
  bindDispatcherJob,
  defineJob,
  dispatchJob,
  enqueueOutgoingWebhook,
  getQueueMetrics,
  kernelHooks,
  setDefaultWebhookDeliveryLogger,
  verifyIncomingWebhook,
  WebhookDeliverJobDefinition,
  type WebhookProviderType,
} from "@cmsmu/core";
import {
  createCachedQuery,
  getDb,
  getWebhookDeliveryLogById,
  insertWebhookDeliveryLog,
  listWebhookDeliveryLogs,
  pruneOldWebhookLogs,
  updateWebhookDeliveryLogStatus,
} from "@cmsmu/db";
import { getWebhooksConfig } from "../../modules/webhooks/webhooks.router";
import { isPluginActive } from "../index";

export const queuesPluginRouter = new Hono<{ Bindings: Bindings }>();

const webhooksConfigCache = createCachedQuery({
  namespace: "webhooks_cfg",
  ttlSeconds: 60,
  ramTtlSeconds: 30,
});

export interface IncomingWebhookJobPayload {
  provider: WebhookProviderType;
  payload: Record<string, unknown>;
  receivedAt: string;
}

export const IncomingWebhookProcessJobDefinition =
  defineJob<IncomingWebhookJobPayload>({
    name: "job:incoming_webhook_process",
    maxRetries: 2,
    backoffSeconds: [2, 10],
    timeoutMs: 8000,
    async handler({ data, env }) {
      await kernelHooks.doAction(
        "webhook:incoming:processed",
        {
          provider: data.provider,
          payload: data.payload,
          receivedAt: data.receivedAt,
        },
        { meta: { provider: data.provider, env } }
      );
      return { processed: true, provider: data.provider };
    },
  });

// Pastikan job bawaan terdaftar di dispatcher
bindDispatcherJob(WebhookDeliverJobDefinition);
bindDispatcherJob(IncomingWebhookProcessJobDefinition);

/**
 * Mengikat default runtime delivery logger agar setiap pengiriman outgoing webhook
 * memperbarui baris `pending` (`logId`) menjadi `delivered` / `failed` / `dead_letter` di D1.
 */
export function ensureRuntimeWebhookDeliveryLogger(): void {
  setDefaultWebhookDeliveryLogger(async rec => {
    const db = (rec.env as Partial<Bindings> | undefined)?.DB;
    if (!db) return;

    if (rec.logId && Number.isInteger(rec.logId) && rec.logId > 0) {
      const updated = await updateWebhookDeliveryLogStatus(db, rec.logId, {
        status: rec.status,
        httpStatus: rec.httpStatus,
        durationMs: rec.durationMs,
        attempt: rec.attempt,
        errorMessage: rec.errorMessage ?? null,
        payloadJson: rec.payloadJson ?? null,
      });
      if (updated) return;
    }

    await insertWebhookDeliveryLog(db, {
      event: rec.event,
      endpointUrl: rec.endpointUrl,
      status: rec.status,
      httpStatus: rec.httpStatus,
      durationMs: rec.durationMs,
      attempt: rec.attempt,
      errorMessage: rec.errorMessage ?? null,
      payloadJson: rec.payloadJson ?? null,
    });
  });
}

ensureRuntimeWebhookDeliveryLogger();

async function loadCachedWebhooksConfig(dbBinding: Bindings["DB"]) {
  return await webhooksConfigCache.get("active", async () => {
    const drizzleDb = getDb(dbBinding);
    return await getWebhooksConfig(drizzleDb);
  });
}

/**
 * Mengirimkan event sistem/collection ke seluruh endpoint `webhooks_config` yang aktif secara non-blocking.
 */
export async function dispatchEventToConfiguredWebhooks(
  env: Partial<Bindings> | undefined,
  executionCtx: { waitUntil?: (p: Promise<unknown>) => void } | undefined,
  eventName: string,
  payload: Record<string, unknown>
): Promise<number> {
  if (!env?.DB) return 0;
  const activePlugin = await isPluginActive(env.DB, "queues-plugin");
  if (!activePlugin) return 0;

  const { endpoints } = await loadCachedWebhooksConfig(env.DB);
  let enqueuedCount = 0;

  for (const ep of endpoints) {
    if (!ep || !ep.active || !ep.url) continue;
    const events = Array.isArray(ep.events) ? ep.events : [];
    const matched =
      events.includes("*") ||
      events.includes(eventName) ||
      events.some(pattern => pattern.endsWith(":*") && eventName.startsWith(pattern.slice(0, -1)));
    if (!matched) continue;

    try {
      assertSafeWebhookTargetUrl(ep.url);
      const logId = await insertWebhookDeliveryLog(env.DB, {
        event: eventName,
        endpointUrl: ep.url,
        status: "pending",
        httpStatus: 0,
        durationMs: 0,
        attempt: 1,
        payloadJson: JSON.stringify(payload),
      });

      await enqueueOutgoingWebhook(
        dispatchJob as any,
        env as any,
        executionCtx as any,
        {
          endpointUrl: ep.url,
          secret: ep.secret || env.WEBHOOK_SECRET,
          event: eventName,
          payload,
          logId,
        }
      );
      enqueuedCount++;
    } catch {
      // Abaikan endpoint dengan URL tidak valid/SSRF agar tidak memutus mutasi utama
    }
  }

  return enqueuedCount;
}

function getSafeExecutionCtx(c: Context) {
  try {
    return c.executionCtx;
  } catch {
    return undefined;
  }
}

function requireAdminUser(c: Context): { id: number; role: string } | null {
  const user = c.get("user" as never) as
    | { id?: number | string; role?: string }
    | undefined;
  if (!user || !user.id) return null;
  const role = String(user.role || "").toLowerCase();
  if (role !== "superadmin" && role !== "admin") return null;
  return { id: Number(user.id), role };
}

/**
 * 1. GET /api/plugins/queues/stats
 */
queuesPluginRouter.get("/stats", async c => {
  const admin = requireAdminUser(c);
  if (!admin) {
    return c.json(
      {
        success: false,
        error: {
          code: "ERR_FORBIDDEN",
          message: "Hanya Administrator yang dapat mengakses statistik antrean.",
        },
      },
      403
    );
  }

  const metrics = getQueueMetrics();
  return c.json({
    success: true,
    stats: metrics,
  });
});

/**
 * 2. GET /api/plugins/queues/logs?limit=20&cursor=&status=
 */
queuesPluginRouter.get("/logs", async c => {
  const admin = requireAdminUser(c);
  if (!admin) {
    return c.json(
      {
        success: false,
        error: { code: "ERR_FORBIDDEN", message: "Akses ditolak." },
      },
      403
    );
  }

  const rawLimit = c.req.query("limit");
  const limit = rawLimit ? Number(rawLimit) : 20;
  if (!Number.isInteger(limit) || limit < 1 || limit > 50) {
    return c.json(
      {
        success: false,
        error: {
          code: "ERR_INVALID_LIMIT",
          message: "Parameter limit harus antara 1 hingga 50.",
        },
      },
      400
    );
  }

  const rawCursor = c.req.query("cursor");
  let cursor: number | undefined = undefined;
  if (rawCursor !== undefined && rawCursor !== "") {
    const parsedCursor = Number(rawCursor);
    if (!Number.isInteger(parsedCursor) || parsedCursor <= 0) {
      return c.json(
        {
          success: false,
          error: {
            code: "ERR_INVALID_CURSOR",
            message: "Parameter cursor harus berupa integer positif.",
          },
        },
        400
      );
    }
    cursor = parsedCursor;
  }
  const status = c.req.query("status") || undefined;

  const result = await listWebhookDeliveryLogs(c.env.DB, {
    limit,
    cursor,
    status,
  });

  return c.json({
    success: true,
    items: result.items,
    hasNextPage: result.hasNextPage,
    nextCursor: result.nextCursor,
  });
});

/**
 * 3. POST /api/plugins/queues/retry/:jobId
 */
queuesPluginRouter.post("/retry/:jobId", async c => {
  const admin = requireAdminUser(c);
  if (!admin) {
    return c.json(
      {
        success: false,
        error: { code: "ERR_FORBIDDEN", message: "Akses ditolak." },
      },
      403
    );
  }

  const logId = Number(c.req.param("jobId"));
  if (!Number.isInteger(logId) || logId <= 0) {
    return c.json(
      {
        success: false,
        error: { code: "ERR_INVALID_ID", message: "ID log tidak valid." },
      },
      400
    );
  }

  const logRow = await getWebhookDeliveryLogById(c.env.DB, logId);
  if (!logRow) {
    return c.json(
      {
        success: false,
        error: { code: "ERR_NOT_FOUND", message: `Log #${logId} tidak ditemukan.` },
      },
      404
    );
  }

  let parsedPayload: Record<string, unknown> = {};
  if (logRow.payload_json) {
    try {
      const obj = JSON.parse(logRow.payload_json);
      parsedPayload = (obj && typeof obj === "object" ? obj.data || obj : {}) as Record<
        string,
        unknown
      >;
    } catch {
      parsedPayload = {};
    }
  }

  try {
    assertSafeWebhookTargetUrl(logRow.endpoint_url);
  } catch (err: any) {
    return c.json(
      {
        success: false,
        error: {
          code: "ERR_WEBHOOK_SSRF_BLOCKED",
          message: err?.message || "Target URL retry ditolak oleh SSRF Guard.",
        },
      },
      422
    );
  }

  let resolvedSecret = c.env.WEBHOOK_SECRET;
  try {
    const cfg = await loadCachedWebhooksConfig(c.env.DB);
    const matchedEp = cfg.endpoints.find(
      ep => ep && ep.url === logRow.endpoint_url && ep.secret
    );
    if (matchedEp?.secret) {
      resolvedSecret = matchedEp.secret;
    }
  } catch {}

  await updateWebhookDeliveryLogStatus(c.env.DB, logId, {
    status: "pending",
    httpStatus: 0,
    durationMs: 0,
    attempt: (Number(logRow.attempt) || 1) + 1,
    errorMessage: null,
  });

  const dispatchRes = await enqueueOutgoingWebhook(
    dispatchJob as any,
    c.env as any,
    getSafeExecutionCtx(c) as any,
    {
      endpointUrl: logRow.endpoint_url,
      secret: resolvedSecret,
      event: logRow.event,
      payload: parsedPayload,
      logId: logRow.id,
    }
  );

  return c.json({
    success: true,
    dispatch: dispatchRes,
  });
});

/**
 * 4. POST /api/plugins/queues/test-dispatch
 */
queuesPluginRouter.post("/test-dispatch", async c => {
  const admin = requireAdminUser(c);
  if (!admin) {
    return c.json(
      {
        success: false,
        error: { code: "ERR_FORBIDDEN", message: "Akses ditolak." },
      },
      403
    );
  }

  let body: Record<string, unknown>;
  try {
    body = await c.req.json();
  } catch {
    return c.json(
      {
        success: false,
        error: { code: "ERR_INVALID_JSON", message: "Body harus JSON valid." },
      },
      400
    );
  }

  const endpointUrl = String(body.endpointUrl || "").trim();
  const event = String(body.event || "webhook:test_ping").trim();
  const secret = body.secret ? String(body.secret) : c.env.WEBHOOK_SECRET;

  try {
    assertSafeWebhookTargetUrl(endpointUrl);
  } catch (err: any) {
    return c.json(
      {
        success: false,
        error: {
          code: "ERR_WEBHOOK_SSRF_BLOCKED",
          message: err?.message || "Target URL ditolak oleh SSRF Guard.",
        },
      },
      422
    );
  }

  const logId = await insertWebhookDeliveryLog(c.env.DB, {
    event,
    endpointUrl,
    status: "pending",
    httpStatus: 0,
    durationMs: 0,
    attempt: 1,
    payloadJson: JSON.stringify({ ping: true, triggeredBy: admin.id }),
  });

  const dispatchRes = await enqueueOutgoingWebhook(
    dispatchJob as any,
    c.env as any,
    getSafeExecutionCtx(c) as any,
    {
      endpointUrl,
      secret,
      event,
      payload: { ping: true, triggeredBy: admin.id, logId },
      logId,
    }
  );

  return c.json({
    success: true,
    logId,
    dispatch: dispatchRes,
  });
});

/**
 * 5. POST /api/plugins/queues/prune
 */
queuesPluginRouter.post("/prune", async c => {
  const admin = requireAdminUser(c);
  if (!admin) {
    return c.json(
      {
        success: false,
        error: { code: "ERR_FORBIDDEN", message: "Akses ditolak." },
      },
      403
    );
  }

  const pruned = await pruneOldWebhookLogs(c.env.DB, 14);
  return c.json({
    success: true,
    deletedCount: pruned.deletedCount,
  });
});

/**
 * 6. POST /api/webhooks/incoming/v2/:provider (Public HMAC) & /api/plugins/queues/incoming/:provider
 */
export async function handlePublicIncomingWebhook(c: Context) {
  const db = (c.env as Partial<Bindings> | undefined)?.DB;
  if (db) {
    const active = await isPluginActive(db, "queues-plugin");
    if (!active) {
      return c.json(
        {
          success: false,
          error: {
            code: "ERR_PLUGIN_DISABLED",
            message: "Plugin 'queues-plugin' sedang dinonaktifkan di pengaturan CMSMu.",
          },
        },
        403
      );
    }
  }

  const provider = (
    c.req.param("provider") || "cmsmu"
  ).toLowerCase() as WebhookProviderType;
  const rawBody = await c.req.text();
  if (!rawBody || !rawBody.trim()) {
    return c.json(
      {
        success: false,
        error: { code: "ERR_EMPTY_BODY", message: "Webhook body kosong." },
      },
      400
    );
  }

  const headers: Record<string, string | undefined> = {
    "x-cmsmu-signature": c.req.header("x-cmsmu-signature"),
    "x-cmsmu-timestamp": c.req.header("x-cmsmu-timestamp"),
    "x-hub-signature-256": c.req.header("x-hub-signature-256"),
    "x-callback-token": c.req.header("x-callback-token"),
  };

  let secret = (c.env as Partial<Bindings> | undefined)?.WEBHOOK_SECRET || "";
  if (!secret && db) {
    const cfg = await loadCachedWebhooksConfig(db);
    secret = cfg.incomingSecret || "";
  }
  if (!secret) {
    return c.json(
      {
        success: false,
        error: {
          code: "ERR_WEBHOOK_SECRET_NOT_CONFIGURED",
          message:
            "Incoming webhook secret belum dikonfigurasi pada server (Fail-Closed).",
        },
      },
      503
    );
  }

  const verification = await verifyIncomingWebhook({
    provider,
    rawBody,
    secret,
    headers,
  });

  if (!verification.valid) {
    const status = verification.code === "ERR_INVALID_JSON_BODY" ? 400 : 401;
    return c.json(
      {
        success: false,
        error: {
          code: verification.code || "ERR_WEBHOOK_UNAUTHORIZED",
          message: verification.reason || "Verifikasi signature gagal.",
        },
      },
      status
    );
  }

  let parsedPayload: Record<string, unknown> = {};
  try {
    const obj = JSON.parse(rawBody);
    parsedPayload =
      obj && typeof obj === "object" && !Array.isArray(obj)
        ? (obj as Record<string, unknown>)
        : { value: obj };
  } catch {
    return c.json(
      {
        success: false,
        error: {
          code: "ERR_INVALID_JSON_BODY",
          message: "Body incoming webhook harus berupa JSON valid.",
        },
      },
      400
    );
  }

  const receivedAt = new Date().toISOString();
  const execCtx = getSafeExecutionCtx(c);
  const hookCtx = {
    waitUntil: execCtx?.waitUntil?.bind(execCtx),
    meta: { provider, env: c.env, executionCtx: execCtx },
  };

  await kernelHooks.doAction(
    "webhook:incoming",
    { provider, payload: parsedPayload, receivedAt },
    hookCtx
  );
  await kernelHooks.doAction(
    `webhook:incoming:${provider}`,
    parsedPayload,
    hookCtx
  );

  const jobRes = await dispatchJob(
    c.env as any,
    execCtx as any,
    IncomingWebhookProcessJobDefinition,
    {
      provider,
      payload: parsedPayload,
      receivedAt,
    }
  );

  return c.json({
    success: true,
    provider,
    verified: true,
    dispatched: true,
    jobId: jobRes.jobId,
    mode: jobRes.mode,
  });
}

queuesPluginRouter.post("/incoming/:provider", handlePublicIncomingWebhook);


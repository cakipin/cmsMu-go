import type { D1Database } from "@cloudflare/workers-types";

export interface WebhookDeliveryLogRow {
  id: number;
  event: string;
  endpoint_url: string;
  status: "pending" | "delivered" | "failed" | "dead_letter";
  http_status: number;
  duration_ms: number;
  attempt: number;
  error_message: string | null;
  payload_json: string | null;
  created_at: string;
}

export const CREATE_WEBHOOK_DELIVERY_LOGS_TABLE_SQL = `
CREATE TABLE IF NOT EXISTS _webhook_delivery_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event TEXT NOT NULL,
  endpoint_url TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  http_status INTEGER NOT NULL DEFAULT 0,
  duration_ms INTEGER NOT NULL DEFAULT 0,
  attempt INTEGER NOT NULL DEFAULT 1,
  error_message TEXT,
  payload_json TEXT,
  created_at TEXT NOT NULL
);
`.trim();

export const CREATE_WEBHOOK_DELIVERY_LOGS_INDEX_SQL = `
CREATE INDEX IF NOT EXISTS idx_webhook_delivery_logs_status_id
ON _webhook_delivery_logs(status, id DESC);
`.trim();

const ensuredLogDbSet = new WeakMap<object, boolean>();

export async function ensureWebhookLogsTable(db: D1Database): Promise<void> {
  if (!db || typeof db !== "object") return;
  if (ensuredLogDbSet.get(db)) return;
  await db.prepare(CREATE_WEBHOOK_DELIVERY_LOGS_TABLE_SQL).run();
  await db.prepare(CREATE_WEBHOOK_DELIVERY_LOGS_INDEX_SQL).run();
  ensuredLogDbSet.set(db, true);
}

export async function insertWebhookDeliveryLog(
  db: D1Database,
  input: {
    event: string;
    endpointUrl: string;
    status: "pending" | "delivered" | "failed" | "dead_letter";
    httpStatus: number;
    durationMs: number;
    attempt: number;
    errorMessage?: string | null;
    payloadJson?: string | null;
  }
): Promise<number> {
  await ensureWebhookLogsTable(db);
  const nowIso = new Date().toISOString();
  const res = await db
    .prepare(
      `INSERT INTO _webhook_delivery_logs
        (event, endpoint_url, status, http_status, duration_ms, attempt, error_message, payload_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?);`
    )
    .bind(
      input.event,
      input.endpointUrl,
      input.status,
      Number(input.httpStatus) || 0,
      Number(input.durationMs) || 0,
      Number(input.attempt) || 1,
      input.errorMessage ?? null,
      input.payloadJson ?? null,
      nowIso
    )
    .run();

  return Number(res?.meta?.last_row_id || 0);
}

/**
 * Memperbarui baris log pengiriman webhook yang sudah ada (mis. transisi `pending` -> `delivered` / `failed` / `dead_letter`).
 */
export async function updateWebhookDeliveryLogStatus(
  db: D1Database,
  id: number,
  patch: {
    status: "pending" | "delivered" | "failed" | "dead_letter";
    httpStatus: number;
    durationMs: number;
    attempt: number;
    errorMessage?: string | null;
    payloadJson?: string | null;
  }
): Promise<boolean> {
  if (!Number.isInteger(id) || id <= 0) return false;
  await ensureWebhookLogsTable(db);
  const res = await db
    .prepare(
      `UPDATE _webhook_delivery_logs
       SET status = ?,
           http_status = ?,
           duration_ms = ?,
           attempt = ?,
           error_message = ?,
           payload_json = COALESCE(?, payload_json)
       WHERE id = ?;`
    )
    .bind(
      patch.status,
      Number(patch.httpStatus) || 0,
      Number(patch.durationMs) || 0,
      Number(patch.attempt) || 1,
      patch.errorMessage ?? null,
      patch.payloadJson ?? null,
      id
    )
    .run();

  return Number(res?.meta?.changes || 0) > 0;
}

/**
 * Mengambil daftar log pengiriman webhook dengan Keyset Cursor & Lookahead LIMIT N+1
 * (100% patuh Zero-Overquota Doctrine — bebas COUNT(*) dan bebas OFFSET).
 */
export async function listWebhookDeliveryLogs(
  db: D1Database,
  options?: {
    limit?: number;
    cursor?: number;
    status?: string;
  }
): Promise<{
  items: WebhookDeliveryLogRow[];
  hasNextPage: boolean;
  nextCursor: number | null;
}> {
  await ensureWebhookLogsTable(db);

  const limit = Math.min(Math.max(Number(options?.limit) || 20, 1), 50);
  const lookahead = limit + 1;

  const whereClauses: string[] = [];
  const params: unknown[] = [];

  if (options?.status && ["pending", "delivered", "failed", "dead_letter"].includes(options.status)) {
    whereClauses.push("status = ?");
    params.push(options.status);
  }

  if (options?.cursor && Number.isInteger(options.cursor) && options.cursor > 0) {
    whereClauses.push("id < ?");
    params.push(options.cursor);
  }

  const whereSql =
    whereClauses.length > 0 ? `WHERE ${whereClauses.join(" AND ")}` : "";

  const sql = `SELECT id, event, endpoint_url, status, http_status, duration_ms, attempt, error_message, payload_json, created_at FROM _webhook_delivery_logs ${whereSql} ORDER BY id DESC LIMIT ${lookahead};`;

  const res = await db
    .prepare(sql)
    .bind(...params)
    .all<WebhookDeliveryLogRow>();
  const rows = Array.isArray(res?.results) ? res.results : [];

  const hasNextPage = rows.length > limit;
  const items = hasNextPage ? rows.slice(0, limit) : rows;
  const nextCursor =
    hasNextPage && items.length > 0 ? items[items.length - 1].id : null;

  return { items, hasNextPage, nextCursor };
}

export async function getWebhookDeliveryLogById(
  db: D1Database,
  id: number
): Promise<WebhookDeliveryLogRow | null> {
  await ensureWebhookLogsTable(db);
  const row = await db
    .prepare(
      `SELECT id, event, endpoint_url, status, http_status, duration_ms, attempt, error_message, payload_json, created_at FROM _webhook_delivery_logs WHERE id = ? LIMIT 1;`
    )
    .bind(id)
    .first<WebhookDeliveryLogRow>();
  return row ?? null;
}

/**
 * Menghapus log pengiriman webhook yang lebih tua dari `keepDays` dengan batas `LIMIT 500`
 * per eksekusi agar tidak memicu full-table lock/scan di Cloudflare D1.
 */
export async function pruneOldWebhookLogs(
  db: D1Database,
  keepDays = 14
): Promise<{ deletedCount: number; sql: string }> {
  await ensureWebhookLogsTable(db);
  const safeDays = Math.max(1, Math.min(365, Math.floor(keepDays)));
  const cutoffIso = new Date(
    Date.now() - safeDays * 24 * 60 * 60 * 1000
  ).toISOString();

  const sql = `DELETE FROM _webhook_delivery_logs WHERE id IN (SELECT id FROM _webhook_delivery_logs WHERE created_at < ? ORDER BY id ASC LIMIT 500);`;
  const res = await db.prepare(sql).bind(cutoffIso).run();
  return {
    deletedCount: Number(res?.meta?.changes || 0),
    sql,
  };
}

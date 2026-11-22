/**
 * 🚀 @cmsmu/core — Asynchronous Webhook Dispatcher v2 & Lifecycle Hook Bridge
 *
 * Menghubungkan Lifecycle Hook Engine (@cmsmu/core/hooks) ke Universal Queue Dispatcher
 * agar pengiriman webhook outgoing berjalan 100% asinkron di background (< 50ms TTFB)
 * dengan proteksi SSRF, tanda tangan HMAC-SHA256, dan retry eksponensial.
 */

import type {
  JobDefinition,
  QueueDispatchResult,
  QueueEnvLike,
  QueueExecutionContextLike,
} from "../queues/types";

export interface WebhookDeliveryPayload {
  endpointUrl: string;
  secret?: string;
  event: string;
  payload: Record<string, unknown>;
  logId?: number;
}

export interface WebhookDeliveryOutcome {
  ok: boolean;
  httpStatus: number;
  durationMs: number;
  errorMessage?: string;
}

export type WebhookDeliveryLogger = (record: {
  logId?: number;
  env?: QueueEnvLike;
  event: string;
  endpointUrl: string;
  status: "pending" | "delivered" | "failed" | "dead_letter";
  httpStatus: number;
  durationMs: number;
  attempt: number;
  errorMessage?: string | null;
  payloadJson?: string;
}) => Promise<void> | void;

let customFetchImpl: typeof fetch | null = null;
let deliveryLoggerImpl: WebhookDeliveryLogger | null = null;
let defaultDeliveryLoggerImpl: WebhookDeliveryLogger | null = null;

export function setWebhookFetchImplementation(fn: typeof fetch | null): void {
  customFetchImpl = fn;
}

export function setWebhookDeliveryLogger(
  logger: WebhookDeliveryLogger | null
): void {
  deliveryLoggerImpl = logger;
}

export function setDefaultWebhookDeliveryLogger(
  logger: WebhookDeliveryLogger | null
): void {
  defaultDeliveryLoggerImpl = logger;
}

function bufferToHex(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let hex = "";
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, "0");
  }
  return hex;
}

async function signBodyHmacSha256(
  secret: string,
  tsSec: number,
  rawBody: string
): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret || "cmsmu-default-webhook-secret"),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign(
    "HMAC",
    key,
    enc.encode(`${tsSec}.${rawBody}`)
  );
  return `sha256=${bufferToHex(sig)}`;
}

function validateSafeUrl(rawUrl: string): void {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error(`[ERR_WEBHOOK_INVALID_URL] Invalid URL "${rawUrl}".`);
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error(`[ERR_WEBHOOK_SSRF_BLOCKED] Protocol "${parsed.protocol}" is forbidden.`);
  }
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host === "::1" ||
    host === "0.0.0.0" ||
    host.startsWith("fe80:") ||
    host.startsWith("fc00:") ||
    host.startsWith("fd00:")
  ) {
    throw new Error(`[ERR_WEBHOOK_SSRF_BLOCKED] Local target "${host}" is forbidden.`);
  }
  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (ipv4) {
    const a = Number(ipv4[1]);
    const b = Number(ipv4[2]);
    if (
      a === 127 ||
      a === 0 ||
      a === 10 ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 169 && b === 254) ||
      (a === 100 && b >= 64 && b <= 127)
    ) {
      throw new Error(`[ERR_WEBHOOK_SSRF_BLOCKED] Private/Metadata IPv4 "${host}" is forbidden.`);
    }
  }
}

/**
 * Mengeksekusi 1 kali pengiriman HTTP POST webhook outgoing dengan proteksi SSRF & tanda tangan HMAC-SHA256.
 */
export async function executeWebhookDeliveryAttempt(
  data: WebhookDeliveryPayload,
  attempt = 1,
  maxRetries = 3,
  env?: QueueEnvLike
): Promise<WebhookDeliveryOutcome> {
  validateSafeUrl(data.endpointUrl);

  const rawBody = JSON.stringify({
    event: data.event,
    timestamp: new Date().toISOString(),
    attempt,
    data: data.payload,
  });

  const tsSec = Math.floor(Date.now() / 1000);
  const sigHeader = await signBodyHmacSha256(
    data.secret || "cmsmu-default-webhook-secret",
    tsSec,
    rawBody
  );

  const startMs = Date.now();
  const fetchFn = customFetchImpl || globalThis.fetch;
  const activeLogger = deliveryLoggerImpl || defaultDeliveryLoggerImpl;

  try {
    const res = await fetchFn(data.endpointUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "User-Agent": "CMSMu-Webhook-Dispatcher/2.0",
        "X-CMSMu-Signature": sigHeader,
        "X-CMSMu-Timestamp": String(tsSec),
        "X-CMSMu-Event": data.event,
      },
      body: rawBody,
    });

    const durationMs = Math.max(1, Date.now() - startMs);
    const isOk = res.status >= 200 && res.status < 300;

    if (activeLogger) {
      await activeLogger({
        logId: data.logId,
        env,
        event: data.event,
        endpointUrl: data.endpointUrl,
        status: isOk
          ? "delivered"
          : attempt > maxRetries
            ? "dead_letter"
            : "failed",
        httpStatus: res.status,
        durationMs,
        attempt,
        errorMessage: isOk ? null : `HTTP ${res.status}`,
        payloadJson: rawBody,
      });
    }

    if (!isOk) {
      throw new Error(
        `[ERR_WEBHOOK_HTTP_${res.status}] Endpoint returned HTTP ${res.status}`
      );
    }

    return {
      ok: true,
      httpStatus: res.status,
      durationMs,
    };
  } catch (err: any) {
    const durationMs = Math.max(1, Date.now() - startMs);
    const errMsg = String(err?.message || err || "Network error");
    if (activeLogger && !errMsg.startsWith("[ERR_WEBHOOK_HTTP_")) {
      await activeLogger({
        logId: data.logId,
        env,
        event: data.event,
        endpointUrl: data.endpointUrl,
        status: attempt > maxRetries ? "dead_letter" : "failed",
        httpStatus: 0,
        durationMs,
        attempt,
        errorMessage: errMsg,
        payloadJson: rawBody,
      });
    }
    throw err;
  }
}

/**
 * Definisi Background Job bawaan `job:webhook_deliver`.
 */
export const WebhookDeliverJobDefinition: JobDefinition<WebhookDeliveryPayload> =
  Object.freeze({
    name: "job:webhook_deliver",
    maxRetries: 3,
    backoffSeconds: Object.freeze([2, 10, 30]),
    timeoutMs: 8000,
    async handler({
      data,
      attempt,
      env,
    }: {
      data: WebhookDeliveryPayload;
      attempt: number;
      env?: QueueEnvLike;
    }) {
      return await executeWebhookDeliveryAttempt(data, attempt, 3, env);
    },
  });

/**
 * Mengirimkan webhook secara asinkron (Non-blocking < 5ms bagi HTTP caller)
 * melalui `dispatchJob` (Cloudflare Queue atau `waitUntil`).
 */
export async function enqueueOutgoingWebhook(
  dispatcherFn: (
    env: QueueEnvLike | undefined | null,
    ctx: QueueExecutionContextLike | undefined | null,
    job: JobDefinition<WebhookDeliveryPayload>,
    payload: WebhookDeliveryPayload,
    options?: { fastRetry?: boolean }
  ) => Promise<QueueDispatchResult>,
  env: QueueEnvLike | undefined | null,
  ctx: QueueExecutionContextLike | undefined | null,
  deliveryPayload: WebhookDeliveryPayload,
  options?: { fastRetry?: boolean }
): Promise<QueueDispatchResult> {
  // Validasi SSRF seketika sebelum masuk antrean
  validateSafeUrl(deliveryPayload.endpointUrl);

  return await dispatcherFn(
    env,
    ctx,
    WebhookDeliverJobDefinition,
    deliveryPayload,
    options
  );
}

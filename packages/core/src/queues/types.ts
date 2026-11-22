/**
 * 📨 @cmsmu/core — Universal Background Queue Types
 *
 * Mendukung Dual-Runtime:
 * 1. Cloudflare Queues (`env.CMSMU_QUEUE` / `env.QUEUE`)
 * 2. Graceful `executionCtx.waitUntil()` Fallback (Free Tier / VPS / Miniflare)
 */

export type BuiltinJobName =
  | "job:webhook_deliver"
  | "job:cache_purge_cascade"
  | "job:image_metadata_extract"
  | "job:export_collection"
  | "job:search_vector_index"
  | (string & {});

export interface JobSchemaValidator<T = Record<string, unknown>> {
  safeParse(
    input: unknown
  ):
    | { success: true; data: T }
    | { success: false; error: { message: string; issues?: unknown[] } };
  parse?(input: unknown): T;
}

export interface QueueExecutionContextLike {
  waitUntil?(promise: Promise<unknown>): void;
}

export interface CloudflareQueueBindingLike<Body = unknown> {
  send(
    message: Body,
    options?: { contentType?: "json" | "text" | "bytes" | "v8"; delaySeconds?: number }
  ): Promise<void>;
}

export interface QueueEnvLike {
  CMSMU_QUEUE?: CloudflareQueueBindingLike;
  QUEUE?: CloudflareQueueBindingLike;
  DB?: unknown;
  [key: string]: unknown;
}

export interface JobHandlerContext<TPayload = Record<string, unknown>> {
  jobId: string;
  jobName: string;
  data: TPayload;
  attempt: number;
  env?: QueueEnvLike;
  ctx?: QueueExecutionContextLike;
}

export interface JobDefinitionInput<TPayload = Record<string, unknown>> {
  /** Nama unik job (contoh: "job:webhook_deliver") */
  name: BuiltinJobName;
  /** Validator payload opsional (Zod-compatible safeParse) */
  schema?: JobSchemaValidator<TPayload>;
  /** Maksimal percobaan ulang saat gagal (default: 3) */
  maxRetries?: number;
  /** Kurva jeda retry dalam detik (default: [2, 10, 30]) */
  backoffSeconds?: number[];
  /** Batas timeout eksekusi per attempt dalam milidetik (default: 10000) */
  timeoutMs?: number;
  /** Handler asinkron pemroses job */
  handler: (context: JobHandlerContext<TPayload>) => Promise<unknown> | unknown;
}

export interface JobDefinition<TPayload = Record<string, unknown>> {
  readonly name: BuiltinJobName;
  readonly schema?: JobSchemaValidator<TPayload>;
  readonly maxRetries: number;
  readonly backoffSeconds: readonly number[];
  readonly timeoutMs: number;
  readonly handler: (
    context: JobHandlerContext<TPayload>
  ) => Promise<unknown> | unknown;
}

export interface QueueEnvelope<TPayload = Record<string, unknown>> {
  jobId: string;
  jobName: string;
  payload: TPayload;
  attempt: number;
  enqueuedAt: string;
}

export interface QueueDispatchResult {
  jobId: string;
  jobName: string;
  mode: "cloudflare_queue" | "wait_until" | "inline_async";
  status: "enqueued" | "scheduled";
}

export interface QueueMetricsSnapshot {
  active: number;
  completed: number;
  failed: number;
  dlqCount: number;
  retriedCount: number;
  deliveryRate: number;
}

export interface CloudflareQueueMessageLike<Body = QueueEnvelope> {
  readonly id: string;
  readonly timestamp: Date;
  readonly body: Body;
  readonly attempts?: number;
  ack(): void;
  retry(options?: { delaySeconds?: number }): void;
}

export interface CloudflareMessageBatchLike<Body = QueueEnvelope> {
  readonly queue: string;
  readonly messages: readonly CloudflareQueueMessageLike<Body>[];
  ackAll?(): void;
  retryAll?(options?: { delaySeconds?: number }): void;
}

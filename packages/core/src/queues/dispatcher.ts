import type {
  JobDefinition,
  QueueDispatchResult,
  QueueEnvelope,
  QueueEnvLike,
  QueueExecutionContextLike,
  QueueMetricsSnapshot,
} from "./types";

const internalJobRegistry = new Map<string, JobDefinition<any>>();

const metrics = {
  active: 0,
  completed: 0,
  failed: 0,
  dlqCount: 0,
  retriedCount: 0,
};

let jobCounter = 0;

function generateJobId(): string {
  jobCounter = (jobCounter + 1) % 1000000;
  return `job_${Date.now()}_${jobCounter}`;
}

export function bindDispatcherJob<TPayload = Record<string, unknown>>(
  job: JobDefinition<TPayload>
): JobDefinition<TPayload> {
  internalJobRegistry.set(job.name, job);
  return job;
}

export function getDispatcherJob(name: string): JobDefinition<any> | undefined {
  return internalJobRegistry.get(name);
}

export function getQueueMetrics(): QueueMetricsSnapshot {
  const totalFinished = metrics.completed + metrics.dlqCount;
  const deliveryRate =
    totalFinished > 0
      ? Number(((metrics.completed / totalFinished) * 100).toFixed(1))
      : 100;

  return {
    ...metrics,
    deliveryRate,
  };
}

export function resetQueueMetrics(): void {
  metrics.active = 0;
  metrics.completed = 0;
  metrics.failed = 0;
  metrics.dlqCount = 0;
  metrics.retriedCount = 0;
}

export function recordConsumerOutcome(
  outcome: "completed" | "retried" | "dlq"
): void {
  if (outcome === "completed") {
    metrics.completed++;
  } else if (outcome === "retried") {
    metrics.failed++;
    metrics.retriedCount++;
  } else if (outcome === "dlq") {
    metrics.failed++;
    metrics.dlqCount++;
  }
}

async function runWithTimeout<T>(
  fn: () => Promise<T> | T,
  timeoutMs: number
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      Promise.resolve(fn()),
      new Promise<T>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error(`[ERR_JOB_TIMEOUT] Exceeded ${timeoutMs}ms`)),
          timeoutMs
        );
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function executeJobLocallyWithRetry(
  job: JobDefinition<any>,
  envelope: QueueEnvelope<any>,
  env?: QueueEnvLike,
  ctx?: QueueExecutionContextLike,
  fastRetryForTest = false
): Promise<void> {
  metrics.active++;
  const maxAttempts = Math.max(1, job.maxRetries + 1);

  try {
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        await runWithTimeout(
          () =>
            job.handler({
              jobId: envelope.jobId,
              jobName: envelope.jobName,
              data: envelope.payload,
              attempt,
              env,
              ctx,
            }),
          job.timeoutMs
        );
        metrics.completed++;
        return;
      } catch (err) {
        metrics.failed++;
        if (attempt >= maxAttempts) {
          metrics.dlqCount++;
          return;
        }
        metrics.retriedCount++;
        const backoffSec =
          job.backoffSeconds[attempt - 1] ??
          job.backoffSeconds[job.backoffSeconds.length - 1] ??
          1;
        const sleepMs = fastRetryForTest
          ? Math.min(20, backoffSec * 5)
          : Math.min(1000, backoffSec * 100);
        await new Promise(resolve => setTimeout(resolve, sleepMs));
      }
    }
  } finally {
    metrics.active = Math.max(0, metrics.active - 1);
  }
}

export interface DispatchJobOptions {
  /** Resolusi job eksplisit jika tidak didaftarkan di global dispatcher map */
  jobDefinition?: JobDefinition<any>;
  /** Mode retry cepat (khusus unit test) */
  fastRetry?: boolean;
}

/**
 * Universal Queue Dispatcher (Dual-Runtime):
 * 1. Jika `env.CMSMU_QUEUE` atau `env.QUEUE` tersedia -> kirim ke Cloudflare Queues.
 * 2. Jika `ctx.waitUntil` tersedia -> jalankan non-blocking di belakang layar via `waitUntil`.
 * 3. Jika keduanya tidak ada -> jalankan secara detached async (`Promise.resolve().then(...)`) tanpa memblokir caller.
 */
export async function dispatchJob<TPayload = Record<string, unknown>>(
  env: QueueEnvLike | undefined | null,
  ctx: QueueExecutionContextLike | undefined | null,
  jobNameOrDef: string | JobDefinition<TPayload>,
  payload: TPayload,
  options?: DispatchJobOptions
): Promise<QueueDispatchResult> {
  const job: JobDefinition<any> | undefined =
    typeof jobNameOrDef === "object" && jobNameOrDef !== null
      ? jobNameOrDef
      : options?.jobDefinition || internalJobRegistry.get(jobNameOrDef);

  const jobName =
    typeof jobNameOrDef === "string" ? jobNameOrDef : jobNameOrDef.name;

  if (!job) {
    throw new Error(
      `[ERR_JOB_NOT_REGISTERED] Background job "${jobName}" is not registered.`
    );
  }

  let validatedPayload: any = payload;
  if (job.schema) {
    const parsed = job.schema.safeParse(payload);
    if (!parsed.success) {
      throw new Error(
        `[ERR_JOB_INVALID_PAYLOAD] Invalid payload for job "${jobName}": ${parsed.error.message}`
      );
    }
    validatedPayload = parsed.data;
  }

  const jobId = generateJobId();
  const envelope: QueueEnvelope<any> = {
    jobId,
    jobName,
    payload: validatedPayload,
    attempt: 1,
    enqueuedAt: new Date().toISOString(),
  };

  const cfQueue = env?.CMSMU_QUEUE || env?.QUEUE;
  if (cfQueue && typeof cfQueue.send === "function") {
    await cfQueue.send(envelope, { contentType: "json" });
    return {
      jobId,
      jobName,
      mode: "cloudflare_queue",
      status: "enqueued",
    };
  }

  const execPromise = executeJobLocallyWithRetry(
    job,
    envelope,
    env ?? undefined,
    ctx ?? undefined,
    Boolean(options?.fastRetry)
  );

  if (ctx && typeof ctx.waitUntil === "function") {
    ctx.waitUntil(execPromise);
    return {
      jobId,
      jobName,
      mode: "wait_until",
      status: "scheduled",
    };
  }

  // Fallback non-blocking untuk lingkungan Node/VPS tanpa ExecutionContext
  void execPromise;
  return {
    jobId,
    jobName,
    mode: "inline_async",
    status: "scheduled",
  };
}

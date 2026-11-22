import type {
  CloudflareMessageBatchLike,
  CloudflareQueueMessageLike,
  JobDefinition,
  QueueEnvelope,
  QueueEnvLike,
  QueueExecutionContextLike,
} from "./types";

export interface ConsumerBatchReport {
  total: number;
  acked: number;
  retried: number;
  dlq: number;
  errors: Array<{ messageId: string; jobName: string; error: string }>;
}

/**
 * Membangun Consumer Runner untuk Cloudflare Queues (`queue(batch, env, ctx)`).
 * - Mengeksekusi seluruh pesan dalam batch secara paralel (`Promise.allSettled`).
 * - Memanggil `msg.ack()` saat handler berhasil.
 * - Memanggil `msg.retry({ delaySeconds })` sesuai kurva backoff job bila gagal dan belum melewati `maxRetries`.
 */
export function createQueueConsumer(
  registeredJobs:
    | Map<string, JobDefinition<any>>
    | Record<string, JobDefinition<any>>
    | JobDefinition<any>[]
) {
  const jobMap = new Map<string, JobDefinition<any>>();
  if (registeredJobs instanceof Map) {
    for (const [k, v] of registeredJobs.entries()) {
      jobMap.set(k, v);
    }
  } else if (Array.isArray(registeredJobs)) {
    for (const job of registeredJobs) {
      if (job && job.name) {
        jobMap.set(job.name, job);
      }
    }
  } else if (registeredJobs && typeof registeredJobs === "object") {
    for (const [k, v] of Object.entries(registeredJobs)) {
      if (v) {
        jobMap.set(v.name || k, v);
      }
    }
  }

  return async function processBatch(
    batch: CloudflareMessageBatchLike<QueueEnvelope<any>>,
    env?: QueueEnvLike,
    ctx?: QueueExecutionContextLike
  ): Promise<ConsumerBatchReport> {
    const messages = Array.isArray(batch?.messages) ? batch.messages : [];
    const report: ConsumerBatchReport = {
      total: messages.length,
      acked: 0,
      retried: 0,
      dlq: 0,
      errors: [],
    };

    await Promise.allSettled(
      messages.map(async (msg: CloudflareQueueMessageLike<QueueEnvelope<any>>) => {
        const body = msg.body;
        const jobName = body?.jobName || "";
        const job = jobMap.get(jobName);

        if (!job) {
          // Job tidak dikenal -> ack agar tidak menyumbat antrean selamanya, catat di dlq
          msg.ack();
          report.dlq++;
          report.errors.push({
            messageId: msg.id,
            jobName,
            error: `Unregistered job "${jobName}"`,
          });
          return;
        }

        const attempt = Math.max(
          1,
          Number(msg.attempts ?? body?.attempt ?? 1)
        );

        try {
          let validPayload = body?.payload ?? {};
          if (job.schema) {
            const parsed = job.schema.safeParse(validPayload);
            if (!parsed.success) {
              throw new Error(parsed.error.message);
            }
            validPayload = parsed.data;
          }

          await job.handler({
            jobId: body?.jobId || msg.id,
            jobName: job.name,
            data: validPayload,
            attempt,
            env,
            ctx,
          });

          msg.ack();
          report.acked++;
        } catch (err: any) {
          const errMsg = String(err?.message || err || "Unknown job error");
          report.errors.push({
            messageId: msg.id,
            jobName: job.name,
            error: errMsg,
          });

          if (attempt <= job.maxRetries) {
            const delaySeconds =
              job.backoffSeconds[attempt - 1] ??
              job.backoffSeconds[job.backoffSeconds.length - 1] ??
              10;
            msg.retry({ delaySeconds });
            report.retried++;
          } else {
            // Melewati batas maxRetries -> masuk Dead Letter Queue (ack dari main queue)
            msg.ack();
            report.dlq++;
          }
        }
      })
    );

    return report;
  };
}

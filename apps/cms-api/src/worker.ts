/**
 * ⚡ Cloudflare Worker Unified Entrypoint (`fetch` + `queue`)
 *
 * Membungkus `app` dari `./index` (tanpa menyentuh berkas terkunci `src/index.ts` di `core-lock.json`)
 * sekaligus mengekspor consumer handler `queue(batch, env, ctx)` untuk Cloudflare Queues Paid Mode.
 */
import type {
  ExecutionContext,
  MessageBatch,
} from "@cloudflare/workers-types";
import { wrapEdgeSecurity, type QueueEnvelope } from "@cmsmu/core";
import app, { type AppType } from "./index";
import type { Bindings } from "./types";
import { cmsmuQueueConsumer } from "./plugins/queues";

export type { AppType };

const securedFetch = wrapEdgeSecurity((request, env, ctx) =>
  app.fetch(request, env, ctx)
);

export default {
  fetch(request: Request, env: Bindings, ctx: ExecutionContext) {
    return securedFetch(request, env, ctx);
  },
  async queue(
    batch: MessageBatch<QueueEnvelope>,
    env: Bindings,
    ctx: ExecutionContext
  ) {
    await cmsmuQueueConsumer(batch as any, env as any, ctx as any);
  },
};

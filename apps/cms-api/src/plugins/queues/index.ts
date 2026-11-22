import type { Hono } from "hono";
import type { Bindings } from "../../types";
import {
  createQueueConsumer,
  kernelHooks,
  WebhookDeliverJobDefinition,
} from "@cmsmu/core";
import {
  registerPluginMenu,
  registerPluginView,
} from "../../registry/admin-menu";
import {
  dispatchEventToConfiguredWebhooks,
  ensureRuntimeWebhookDeliveryLogger,
  handlePublicIncomingWebhook,
  IncomingWebhookProcessJobDefinition,
  queuesPluginRouter,
} from "./router";
import { queuesMonitorView } from "./view";

export const cmsmuQueueConsumer = createQueueConsumer([
  WebhookDeliverJobDefinition,
  IncomingWebhookProcessJobDefinition,
]);

let isWebhookLifecycleSubscribed = false;

export function ensureWebhookLifecycleBridge(): void {
  if (isWebhookLifecycleSubscribed) return;
  isWebhookLifecycleSubscribed = true;

  ensureRuntimeWebhookDeliveryLogger();

  for (const eventName of [
    "collection:after_insert",
    "collection:after_update",
    "collection:after_delete",
  ] as const) {
    kernelHooks.addAction(
      eventName,
      async (payload, ctx) => {
        const env = ctx.meta?.env as Partial<Bindings> | undefined;
        const execCtx = ctx.meta?.executionCtx as
          | { waitUntil?: (p: Promise<unknown>) => void }
          | undefined;
        const recordPayload =
          payload && typeof payload === "object"
            ? (payload as Record<string, unknown>)
            : { data: payload };

        await dispatchEventToConfiguredWebhooks(
          env,
          execCtx,
          eventName,
          recordPayload
        );
      },
      { id: `queues-webhook-bridge:${eventName}`, priority: 50 }
    );
  }
}

export default function registerQueuesPlugin(
  app: Hono<{ Bindings: Bindings }>
) {
  // 0. Aktifkan bridge Lifecycle Hook -> Async Outgoing Webhooks v2
  ensureWebhookLifecycleBridge();

  // 1. Mount Queue & Webhook v2 Router
  app.route("/api/plugins/queues", queuesPluginRouter);
  app.post("/api/webhooks/incoming/v2/:provider", handlePublicIncomingWebhook);

  // 2. Register Admin View
  registerPluginView("queues-monitor", queuesMonitorView, "queues-plugin");

  // 3. Register Admin Sidebar Menu
  registerPluginMenu({
    group: "System",
    title: "Queues & Webhooks",
    view: "queues-monitor",
    icon: "fas fa-stream",
    role: ["superadmin", "admin"],
    pluginId: "queues-plugin",
  });

  console.log(
    "🔌 [Plugins] Background Queues & Async Webhooks Monitor mounted at /api/plugins/queues"
  );
}

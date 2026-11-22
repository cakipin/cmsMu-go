import { Hono } from "hono";
import type { Bindings } from "../types";
import { assertSafeWebhookTargetUrl } from "@cmsmu/core";
import { requireMinRole } from "../middleware/rbac";
import {
  registerPluginMenu,
  registerPluginView,
  registerPluginScript,
} from "../registry/admin-menu";
import { otaRouter } from "./ota/router";
import { otaView } from "./ota/view";
import { otaManagerScript } from "./ota/view.client";
import { isPluginActive } from "../plugins";

export default function registerAddons(app: Hono<{ Bindings: Bindings }>) {
  // 0A. RBAC Guard untuk AI Engine (/api/ai/* — cegah subscriber menguras kuota Workers AI)
  app.use("/api/ai/*", requireMinRole("author"));

  // 0B. Anti-SSRF Guard untuk Legacy Webhook Registration & Test (/api/webhooks)
  app.use("/api/webhooks", async (c, next) => {
    if (c.req.method === "POST" || c.req.method === "PUT") {
      try {
        const cloned = c.req.raw.clone();
        const body = (await cloned.json()) as {
          url?: unknown;
          endpoints?: Array<{ url?: unknown }>;
        };
        const urlsToCheck: string[] = [];
        if (typeof body?.url === "string" && body.url.trim()) {
          urlsToCheck.push(body.url.trim());
        }
        if (Array.isArray(body?.endpoints)) {
          for (const ep of body.endpoints) {
            if (typeof ep?.url === "string" && ep.url.trim()) {
              urlsToCheck.push(ep.url.trim());
            }
          }
        }
        for (const targetUrl of urlsToCheck) {
          assertSafeWebhookTargetUrl(targetUrl);
        }
      } catch (err: any) {
        if (err?.message && /SSRF|private|loopback|https|protocol|URL/i.test(err.message)) {
          return c.json(
            {
              success: false,
              code: "ERR_WEBHOOK_SSRF_BLOCKED",
              error: err.message,
            },
            400
          );
        }
      }
    }
    return await next();
  });

  // 0C. Gatekeeper Fail-Closed untuk Addon OTA (/api/addons/ota/* & /api/ota/*)
  const otaGatekeeper = async (c: any, next: any) => {
    const active = await isPluginActive(c.env.DB, "ota");
    if (!active) {
      // Kembalikan script JS kosong agar tag <script src="/api/addons/ota/bundle/admin.js"> tidak memicu error console
      if (c.req.path.endsWith("/bundle/admin.js")) {
        c.header("Content-Type", "application/javascript; charset=utf-8");
        c.header("Cache-Control", "no-store");
        return c.body("/* cmsMu OTA addon is disabled */\n", 200);
      }
      return c.json(
        {
          success: false,
          error: "Plugin 'ota' is currently disabled in CMSMu settings.",
        },
        403
      );
    }
    return await next();
  };
  app.use("/api/addons/ota/*", otaGatekeeper);
  app.use("/api/ota/*", otaGatekeeper);

  // 1. Mount API Routes
  app.route("/api/addons/ota", otaRouter);

  // 2. Register Admin Menus & Views (ikat pluginId="ota" pada view agar fail-closed)
  registerPluginMenu({
    group: "Plugins",
    title: "OTA Manager",
    view: "ota",
    icon: "fas fa-cloud-upload-alt",
    role: ["superadmin", "admin"],
    pluginId: "ota",
  });
  registerPluginView("ota", otaView, "ota");
  registerPluginScript(otaManagerScript);

  console.log("🔌 Addons (OTA Manager) registered successfully");
}


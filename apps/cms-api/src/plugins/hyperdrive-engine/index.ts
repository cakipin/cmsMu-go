/**
 * 🔌 CMSMU HYPERDRIVE ZERO-D1 ENGINE PLUGIN ENTRYPOINT
 * Mendaftarkan rute terpisah publik /api/hd/*, endpoint telemetri admin,
 * serta tampilan SPA Alpine.js ke CMSMu Admin tanpa mengubah Core Engine (Zero Core Drift).
 * Otoritas: @expert-developer & @ui-ux-engineer
 */

import type { Hono } from "hono";
import type { Bindings } from "../../types";
import {
  registerPluginMenu,
  registerPluginView,
} from "../../registry/admin-menu";
import { hyperdrivePublicRouter, hyperdriveAdminRouter } from "./router";
import { hyperdriveEngineView } from "./view";
import { isPluginActive } from "../index";

export default function registerHyperdrivePlugin(app: Hono<{ Bindings: Bindings }>) {
  // 0. Gatekeeper Fail-Closed untuk rute Hyperdrive (/api/hd/* & /api/public/hd/*)
  const hyperdriveGatekeeper = async (c: any, next: any) => {
    const active = await isPluginActive(c.env.DB, "hyperdrive-engine");
    if (!active) {
      return c.json(
        {
          success: false,
          error: "Plugin 'hyperdrive-engine' is currently disabled in CMSMu settings.",
        },
        403
      );
    }
    return await next();
  };
  app.use("/api/hd/*", hyperdriveGatekeeper);
  app.use("/api/public/hd/*", hyperdriveGatekeeper);

  // 1. Mount Rute Terpisah Publik (/api/hd/* dan /api/public/hd/*)
  // Menjamin kueri publik performa tinggi dapat diakses terisolasi tanpa menyentuh rute core
  app.route("/api/hd", hyperdrivePublicRouter as any);
  app.route("/api/public/hd", hyperdrivePublicRouter as any);

  // 2. Mount Endpoint Telemetri & Pengawasan Admin (/api/plugins/hyperdrive/*)
  app.route("/api/plugins/hyperdrive", hyperdriveAdminRouter as any);

  // 3. Daftarkan Menu Sidebar Admin (Grup System)
  registerPluginMenu({
    group: "System",
    title: "Hyperdrive Zero-D1",
    view: "hyperdrive-engine",
    icon: "fas fa-bolt",
    role: ["superadmin", "admin"],
    pluginId: "hyperdrive-engine",
  });

  // 4. Daftarkan Tampilan SPA Monitoring Alpine.js
  registerPluginView("hyperdrive-engine", hyperdriveEngineView, "hyperdrive-engine");

  console.log("🔌 [Plugins] Hyperdrive Zero-D1 Engine registered successfully (Mounted: /api/hd/*)");
}

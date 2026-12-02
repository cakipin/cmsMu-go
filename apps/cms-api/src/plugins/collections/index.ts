import type { Hono } from "hono";
import type { Bindings } from "../../types";
import {
  registerPluginMenu,
  registerPluginScript,
  registerPluginView,
} from "../../registry/admin-menu";
import { collectionsRouter } from "./router";
import { collectionsAdminView } from "./view";
import { collectionsAdminScript } from "./logic";
import { isPluginActive } from "../index";

export default function registerCollectionsPlugin(
  app: Hono<{ Bindings: Bindings }>
) {
  // 1. Mount Auto-CRUD Router di /api/plugins/collections DAN alias /api/collections (SDK default parity)
  app.use("/api/collections/*", async (c, next) => {
    const active = await isPluginActive(c.env.DB, "collections-plugin");
    if (!active) {
      return c.json(
        {
          success: false,
          error: "Plugin 'collections-plugin' is currently disabled in CMSMu settings.",
        },
        403
      );
    }
    return await next();
  });
  app.route("/api/plugins/collections", collectionsRouter);
  app.route("/api/collections", collectionsRouter);

  // 2. Register Client-Side Alpine State Script
  registerPluginScript(collectionsAdminScript);

  // 3. Register Generic Admin View ("collections")
  registerPluginView(
    "collections",
    collectionsAdminView,
    "collections-plugin"
  );

  // 4. Register Fallback Admin Menu untuk akses cepat ke Dynamic Collections
  registerPluginMenu({
    group: "Content",
    title: "Dynamic Collections",
    view: "collections",
    icon: "fas fa-database",
    role: ["superadmin", "admin", "editor"],
    pluginId: "collections-plugin",
  });

  console.log("🔌 [Plugins] Dynamic Collections Engine mounted at /api/plugins/collections");
}

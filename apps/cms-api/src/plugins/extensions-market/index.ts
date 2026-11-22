import type { Hono } from "hono";
import type { Bindings } from "../../types";
import {
  registerPluginMenu,
  registerPluginView,
} from "../../registry/admin-menu";
import { extensionsMarketRouter } from "./router";
import { extensionsMarketView } from "./view";

export default function registerExtensionsMarketPlugin(
  app: Hono<{ Bindings: Bindings }>
) {
  // 1. Mount Extension Store API Router
  app.route("/api/plugins/extensions-market", extensionsMarketRouter);

  // 2. Register Admin SPA View
  registerPluginView(
    "extensions-market",
    extensionsMarketView,
    "extensions-market-plugin"
  );

  // 3. Register Admin Sidebar Menu
  registerPluginMenu({
    group: "System",
    title: "Extension Store",
    view: "extensions-market",
    icon: "fas fa-store",
    role: ["superadmin", "admin"],
    pluginId: "extensions-market-plugin",
  });

  console.log(
    "🔌 [Plugins] Public Extension Registry & Store mounted at /api/plugins/extensions-market"
  );
}

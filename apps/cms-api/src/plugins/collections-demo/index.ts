import type { Hono } from "hono";
import type { Bindings } from "../../types";
import { registerCollection } from "@cmsmu/core";
import { registerPluginMenu } from "../../registry/admin-menu";
import { campaignsCollection, donationsCollection } from "./collections";

export default function registerCollectionsDemoPlugin(
  app: Hono<{ Bindings: Bindings }>
) {
  // 1. Daftarkan koleksi ke Collection Registry (@cmsmu/core)
  registerCollection(campaignsCollection, { overwrite: true });
  registerCollection(donationsCollection, { overwrite: true });

  // 2. Endpoint status plugin di /api/plugins/collections-demo/info
  // (otomatis terlindungi oleh gatekeeper /api/plugins/:pluginId/*)
  app.get("/api/plugins/collections-demo/info", c => {
    return c.json({
      success: true,
      plugin: "collections-demo",
      collections: [campaignsCollection.name, donationsCollection.name],
    });
  });

  // 3. Daftarkan menu Admin Sidebar per koleksi
  for (const col of [campaignsCollection, donationsCollection]) {
    registerPluginMenu({
      group: col.menuGroup,
      title: col.label,
      view: "collections",
      icon: col.icon,
      role: col.access.read,
      pluginId: "collections-demo",
      actionCode: `window.__activeDynamicCollection = '${col.name}'; window.dispatchEvent(new CustomEvent('cmsmu:open-collection', { detail: { name: '${col.name}' } }));`,
    });
  }

  console.log(
    "🔌 [Plugins] Collections Demo registered (campaigns, donations)"
  );
}

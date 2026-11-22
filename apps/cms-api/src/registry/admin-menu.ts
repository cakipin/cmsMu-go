// src/registry/admin-menu.ts

export interface AdminMenuItem {
  group: string;
  title: string;
  view?: string; // Untuk menu internal (SPA)
  href?: string; // Untuk menu eksternal/link
  icon: string;
  role?: string[];
  pluginId?: string; // ID plugin untuk mengontrol visibilitas dinamis (On/Off)
  actionCode?: string; // String function body untuk dijalankan di client
}

// Array penampung menu tambahan dari plugin
export const pluginMenus: AdminMenuItem[] = [];

// Registry penampung tampilan HTML view tambahan dari plugin
export const pluginViews: Record<string, string | (() => string)> = {};

// Registry penampung script client-side tambahan dari plugin (dieksekusi di <head>)
export const pluginScripts: string[] = [];

const CANONICAL_SIDEBAR_GROUPS = new Set([
  "Content",
  "Appearance",
  "Cloudflare BYOC",
  "System",
]);

/**
 * Menjamin grup menu plugin/collection selalu terpetakan ke salah satu grup resmi di sidebar Admin
 * sehingga tidak pernah hilang secara diam-diam tanpa harus memodifikasi berkas terkunci `sidebar.ts`.
 */
export function normalizeAdminMenuGroup(rawGroup?: string): string {
  const trimmed = (rawGroup || "").trim();
  if (CANONICAL_SIDEBAR_GROUPS.has(trimmed)) {
    return trimmed;
  }
  const lower = trimmed.toLowerCase();
  if (
    lower === "collections" ||
    lower === "collection" ||
    lower.includes("konten") ||
    lower.includes("content")
  ) {
    return "Content";
  }
  if (
    lower.includes("theme") ||
    lower.includes("appearance") ||
    lower.includes("tampilan")
  ) {
    return "Appearance";
  }
  if (lower.includes("byoc") || lower.includes("deployer")) {
    return "Cloudflare BYOC";
  }
  return "System";
}

// Fungsi untuk plugin mendaftarkan menu dirinya
export function registerPluginMenu(item: AdminMenuItem) {
  pluginMenus.push({
    ...item,
    group: normalizeAdminMenuGroup(item.group),
  });
}

// Fungsi untuk plugin mendaftarkan skrip client-side dirinya
export function registerPluginScript(script: string) {
  if (script && !pluginScripts.includes(script)) {
    pluginScripts.push(script);
  }
}

// Registry penampung ID plugin untuk kontrol visibilitas view
export const pluginViewIds: Record<string, string> = {};

// Fungsi untuk plugin mendaftarkan tampilan HTML view dirinya
export function registerPluginView(
  viewName: string,
  htmlOrFn: string | (() => string),
  pluginId?: string
) {
  if (pluginId) {
    pluginViewIds[viewName] = pluginId;
  }

  if (typeof htmlOrFn === "function") {
    pluginViews[viewName] = htmlOrFn;
    return;
  }

  // Jika string mengandung tag <script>, ekstrak isinya ke pluginScripts dan bersihkan dari view HTML
  // Ini mencegah bug HTML5 di mana skrip di dalam <template> tidak dieksekusi oleh browser.
  const scriptRegex = /<script\b[^>]*>([\s\S]*?)<\/script>/gi;
  let match;
  while ((match = scriptRegex.exec(htmlOrFn)) !== null) {
    const scriptContent = match[1]?.trim();
    if (scriptContent) {
      registerPluginScript(scriptContent);
    }
  }

  const cleanHtml = htmlOrFn.replace(scriptRegex, "");
  pluginViews[viewName] = cleanHtml;
}

// Render seluruh view yang didaftarkan oleh plugin
export function renderPluginViews(): string {
  return Object.entries(pluginViews)
    .map(([view, htmlOrFn]) => {
      const html = typeof htmlOrFn === "function" ? htmlOrFn() : htmlOrFn;
      const scriptRegex = /<script\b[^>]*>([\s\S]*?)<\/script>/gi;
      let match;
      while ((match = scriptRegex.exec(html)) !== null) {
        const scriptContent = match[1]?.trim();
        if (scriptContent) {
          registerPluginScript(scriptContent);
        }
      }
      const cleanHtml = html.replace(scriptRegex, "");
      const pluginId = pluginViewIds[view];
      const guardCondition = pluginId ? ` && isPluginActive('${pluginId}')` : "";
      return `<template x-if="view === '${view}'${guardCondition}"><div class="exclusive-wrapper">${cleanHtml}</div></template>`;
    })
    .join("\n");
}

// Render seluruh skrip client yang didaftarkan plugin untuk disematkan di <head>
export function renderPluginScripts(): string {
  return pluginScripts
    .map(script => `<script>\n${script}\n</script>`)
    .join("\n");
}

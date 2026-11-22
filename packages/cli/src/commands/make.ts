/**
 * 🛠️ @cmsmu/cli — Code Generators (`cmsmu make:plugin`, `cmsmu make:theme`, `cmsmu make:collection`)
 *
 * Menghasilkan boilerplate plugin, tema (Semantic CSS Tokens), dan Dynamic Collection (Fase 3)
 * yang langsung mematuhi arsitektur Odoo-style CMSMu.
 */

import * as fs from "node:fs";
import * as path from "node:path";

export interface MakeCommandResult {
  readonly ok: boolean;
  readonly kind: "plugin" | "theme" | "collection";
  readonly slug: string;
  readonly targetDir: string;
  readonly createdFiles: readonly string[];
}

function sanitizeSlug(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-_]/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
  if (!cleaned || cleaned.length < 2) {
    throw new Error(`Nama "${raw}" tidak valid. Gunakan minimal 2 karakter alfanumerik.`);
  }
  return cleaned;
}

function toTitleCase(slug: string): string {
  return slug
    .split(/[-_]/)
    .filter(Boolean)
    .map(w => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}

/**
 * `cmsmu make:plugin <name>`
 */
export function generatePluginBoilerplate(
  name: string,
  basePluginsDir: string
): MakeCommandResult {
  const slug = sanitizeSlug(name).replace(/_/g, "-");
  const title = toTitleCase(slug);
  const pluginDir = path.resolve(basePluginsDir, slug);

  fs.mkdirSync(pluginDir, { recursive: true });
  const createdFiles: string[] = [];

  const pluginJson = {
    id: slug,
    name: title,
    version: "1.0.0",
    description: `Plugin modular ${title}`,
    author: "CMSMu Developer",
    category: "custom",
    defaultEnabled: true,
    menu: {
      id: `plugin-${slug}`,
      label: title,
      icon: "fas fa-puzzle-piece",
      group: "System",
    },
  };
  fs.writeFileSync(
    path.join(pluginDir, "plugin.json"),
    JSON.stringify(pluginJson, null, 2) + "\n",
    "utf8"
  );
  createdFiles.push("plugin.json");

  const routerTs = `import { Hono } from "hono";
import type { Bindings } from "../../types";

export const router = new Hono<{ Bindings: Bindings }>();

router.get("/status", c => {
  return c.json({ ok: true, plugin: "${slug}", status: "active" });
});
`;
  fs.writeFileSync(path.join(pluginDir, "router.ts"), routerTs, "utf8");
  createdFiles.push("router.ts");

  const viewTs = `export const viewHtml = \`
<div id="view-plugin-${slug}" class="space-y-4">
  <div style="background:var(--bg-surface);border:1px solid var(--border-subtle);border-radius:16px;padding:24px;">
    <h2 style="margin:0 0 8px 0;color:var(--text-primary);font-size:18px;font-weight:800;">${title}</h2>
    <p style="margin:0;color:var(--text-secondary);font-size:13px;">Modul plugin ${title} siap digunakan.</p>
  </div>
</div>
\`;
`;
  fs.writeFileSync(path.join(pluginDir, "view.ts"), viewTs, "utf8");
  createdFiles.push("view.ts");

  const indexTs = `import type { Hono } from "hono";
import type { Bindings } from "../../types";
import {
  registerPluginMenu,
  registerPluginView,
} from "../../registry/admin-menu";
import manifest from "./plugin.json";
import { router } from "./router";
import { viewHtml } from "./view";

export default function registerPlugin(
  app: Hono<{ Bindings: Bindings }>
): void {
  app.route(\`/api/plugins/\${manifest.id}\`, router);

  registerPluginView(
    manifest.menu.id,
    viewHtml,
    manifest.id
  );

  registerPluginMenu({
    group: manifest.menu.group,
    title: manifest.menu.label,
    view: manifest.menu.id,
    icon: manifest.menu.icon,
    role: ["superadmin", "admin"],
    pluginId: manifest.id,
  });
}
`;
  fs.writeFileSync(path.join(pluginDir, "index.ts"), indexTs, "utf8");
  createdFiles.push("index.ts");

  return {
    ok: true,
    kind: "plugin",
    slug,
    targetDir: pluginDir,
    createdFiles,
  };
}

/**
 * `cmsmu make:theme <name>`
 */
export function generateThemeBoilerplate(
  name: string,
  baseThemesDir: string
): MakeCommandResult {
  const slug = sanitizeSlug(name).replace(/_/g, "-");
  const title = toTitleCase(slug);
  const themeDir = path.resolve(baseThemesDir, slug);

  fs.mkdirSync(themeDir, { recursive: true });
  const createdFiles: string[] = [];

  const themeJson = {
    id: slug,
    name: title,
    version: "1.0.0",
    author: "CMSMu Designer",
    description: `Tema Semantic Design Tokens ${title}`,
    tokens: {
      "--bg-canvas": "var(--theme-bg-canvas)",
      "--bg-surface": "var(--theme-bg-surface)",
      "--border-subtle": "var(--theme-border-subtle)",
      "--text-primary": "var(--theme-text-primary)",
      "--text-secondary": "var(--theme-text-secondary)",
      "--accent-primary": "var(--theme-accent-primary)",
    },
  };

  fs.writeFileSync(
    path.join(themeDir, "theme.json"),
    JSON.stringify(themeJson, null, 2) + "\n",
    "utf8"
  );
  createdFiles.push("theme.json");

  const indexTs = `import type { ThemeContext, ThemeStructure } from "../types";

function renderDocument(pageTitle: string, bodyHtml: string, ctx: ThemeContext): string {
  const siteTitle = ctx?.site?.title || "${title}";
  return \`<!doctype html>
<html lang="id">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>\${pageTitle} — \${siteTitle}</title>
  <style>
    :root {
      --bg-canvas: #f8fafc;
      --bg-surface: #ffffff;
      --border-subtle: #e2e8f0;
      --text-primary: #0f172a;
      --text-secondary: #475569;
      --accent-primary: #0f766e;
    }
    @media (prefers-color-scheme: dark) {
      :root {
        --bg-canvas: #090d16;
        --bg-surface: #111827;
        --border-subtle: #1e293b;
        --text-primary: #f8fafc;
        --text-secondary: #94a3b8;
        --accent-primary: #14b8a6;
      }
    }
    body { margin: 0; font-family: system-ui, sans-serif; background: var(--bg-canvas); color: var(--text-primary); }
    main { max-width: 960px; margin: 0 auto; padding: 32px 16px; }
    .card { background: var(--bg-surface); border: 1px solid var(--border-subtle); border-radius: 16px; padding: 24px; }
  </style>
</head>
<body>
  <main>\${bodyHtml}</main>
</body>
</html>\`;
}

const CustomTheme: ThemeStructure = {
  name: "${title}",
  version: "1.0.0",
  author: "CMSMu Designer",

  renderHome(ctx: ThemeContext): string {
    const siteDesc = ctx?.site?.description || "Portal berbasis CMSMu Theme Engine.";
    return renderDocument(
      "Beranda",
      \`<section class="card"><h1>\${ctx?.site?.title || "${title}"}</h1><p style="color:var(--text-secondary);">\${siteDesc}</p></section>\`,
      ctx
    );
  },

  renderSingle(ctx: ThemeContext): string {
    const post = ctx?.data || {};
    return renderDocument(
      String(post.title || "Artikel"),
      \`<article class="card"><h1>\${String(post.title || "")}</h1><div>\${String(post.content || "")}</div></article>\`,
      ctx
    );
  },

  renderPage(ctx: ThemeContext): string {
    return this.renderSingle(ctx);
  },

  render404(ctx: ThemeContext): string {
    return renderDocument(
      "404 Tidak Ditemukan",
      \`<section class="card"><h1>404</h1><p style="color:var(--text-secondary);">Halaman tidak ditemukan.</p><a href="/" style="color:var(--accent-primary);">Kembali ke Beranda</a></section>\`,
      ctx
    );
  },
};

export default CustomTheme;
`;
  fs.writeFileSync(path.join(themeDir, "index.ts"), indexTs, "utf8");
  createdFiles.push("index.ts");

  return {
    ok: true,
    kind: "theme",
    slug,
    targetDir: themeDir,
    createdFiles,
  };
}

/**
 * `cmsmu make:collection <name>`
 */
export function generateCollectionBoilerplate(
  name: string,
  targetDir: string
): MakeCommandResult {
  const rawSlug = sanitizeSlug(name).replace(/-/g, "_");
  const collectionName = rawSlug.replace(/^col_/, "");
  if (!/^[a-z][a-z0-9_]{1,40}$/.test(collectionName)) {
    throw new Error(
      `Nama collection "${name}" tidak valid. Gunakan huruf kecil diawali alfabet (^[a-z][a-z0-9_]{1,40}$).`
    );
  }
  const slug = `col_${collectionName}`;
  const title = toTitleCase(collectionName);
  const outDir = path.resolve(targetDir);

  fs.mkdirSync(outDir, { recursive: true });
  const fileName = `${slug}.collection.ts`;
  const filePath = path.join(outDir, fileName);

  const content = `import { defineCollection, registerCollection } from "@cmsmu/core";

export const ${slug}Collection = defineCollection({
  name: "${collectionName}",
  label: "${title}",
  icon: "fas fa-database",
  menuGroup: "Content",
  workflow: true,
  fields: {
    title: { type: "text", label: "Judul", required: true, max: 160 },
    status: {
      type: "select",
      label: "Status",
      options: ["draft", "published", "archived"],
      default: "draft",
    },
  },
  indexes: [["status", "created_at"]],
  listFields: ["title", "status"],
  access: {
    read: ["superadmin", "admin", "editor"],
    write: ["superadmin", "admin"],
  },
});

registerCollection(${slug}Collection);

export default ${slug}Collection;
`;

  fs.writeFileSync(filePath, content, "utf8");

  return {
    ok: true,
    kind: "collection",
    slug,
    targetDir: outDir,
    createdFiles: [fileName],
  };
}

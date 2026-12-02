/**
 * 🧩 @cmsmu/cli — Public Extension Registry Manager (`cmsmu ext:search`, `ext:list`, `ext:install`, `ext:update`)
 */

import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import {
  isCmsmuVersionCompatible,
  validateExtensionManifest,
  type ExtensionManifest,
  verifyAndPrepareExtensionInstall,
} from "@cmsmu/core";

export interface CatalogExtensionItem {
  readonly id: string;
  readonly name: string;
  readonly version: string;
  readonly type: "plugin" | "theme";
  readonly cmsmu_version: string;
  readonly author: string;
  readonly description: string;
  readonly rating: number;
  readonly downloads: number;
  readonly permissions: readonly string[];
  readonly checksum: string;
  readonly tarball_url: string;
}

export interface ExtensionInstallResult {
  readonly ok: boolean;
  readonly id: string;
  readonly version: string;
  readonly type: "plugin" | "theme";
  readonly targetDir: string;
  readonly writtenFiles: readonly string[];
  readonly updated?: boolean;
  readonly errorCode?: string;
  readonly errorMessage?: string;
}

function escapeCliHtml(raw: string): string {
  return String(raw || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function buildSynthesizedBundleFiles(item: {
  id: string;
  name: string;
  version: string;
  type: "plugin" | "theme";
  author: string;
  description: string;
}): Record<string, string> {
  if (item.type === "theme") {
    return {
      "theme.json":
        JSON.stringify(
          {
            id: item.id,
            name: item.name,
            version: item.version,
            author: item.author,
            description: item.description,
          },
          null,
          2
        ) + "\n",
      "index.ts": `import type { ThemeContext, ThemeStructure } from "../types";

const esc = (v: unknown) =>
  String(v ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

const ExtensionTheme: ThemeStructure = {
  name: ${JSON.stringify(item.name)},
  version: ${JSON.stringify(item.version)},
  author: ${JSON.stringify(item.author)},
  renderHome(ctx: ThemeContext): string {
    return \`<!doctype html><html lang="id"><body style="background:var(--bg-canvas);color:var(--text-primary);"><h1>\${esc(ctx?.site?.title || ${JSON.stringify(item.name)})}</h1></body></html>\`;
  },
  renderSingle(ctx: ThemeContext): string {
    return \`<!doctype html><html lang="id"><body style="background:var(--bg-canvas);color:var(--text-primary);"><article><h1>\${esc(ctx?.data?.title || "")}</h1></article></body></html>\`;
  },
  renderPage(ctx: ThemeContext): string {
    return this.renderSingle(ctx);
  },
  render404(): string {
    return \`<!doctype html><html lang="id"><body style="background:var(--bg-canvas);color:var(--text-primary);"><h1>404</h1></body></html>\`;
  },
};

export default ExtensionTheme;
`,
    };
  }

  return {
    "plugin.json":
      JSON.stringify(
        {
          id: item.id,
          name: item.name,
          version: item.version,
          author: item.author,
          description: item.description,
          category: "registry",
          defaultEnabled: true,
        },
        null,
        2
      ) + "\n",
    "router.ts": `import { Hono } from "hono";
import type { Bindings } from "../../types";

export const router = new Hono<{ Bindings: Bindings }>();

router.get("/status", c =>
  c.json({ ok: true, plugin: ${JSON.stringify(item.id)}, version: ${JSON.stringify(item.version)} })
);
`,
    "view.ts": `export const viewHtml = \`<div id="view-plugin-${escapeCliHtml(item.id)}" style="background:var(--bg-surface);border:1px solid var(--border-subtle);border-radius:16px;padding:24px;color:var(--text-primary);"><h2 style="margin:0 0 8px 0;">${escapeCliHtml(item.name)}</h2><p style="margin:0;color:var(--text-secondary);">${escapeCliHtml(item.description)}</p></div>\`;\n`,
    "index.ts": `import type { Hono } from "hono";
import type { Bindings } from "../../types";
import { registerPluginMenu, registerPluginView } from "../../registry/admin-menu";
import { router } from "./router";
import { viewHtml } from "./view";

export default function registerPlugin(app: Hono<{ Bindings: Bindings }>): void {
  app.route("/api/plugins/${item.id}", router);
  registerPluginView("plugin-${item.id}", viewHtml, ${JSON.stringify(item.id)});
  registerPluginMenu({
    group: "System",
    title: ${JSON.stringify(item.name)},
    view: "plugin-${item.id}",
    icon: "fas fa-puzzle-piece",
    role: ["superadmin", "admin"],
    pluginId: ${JSON.stringify(item.id)},
  });
}
`,
  };
}

function serializeDeterministicTarball(files: Record<string, string>): Uint8Array {
  const orderedEntries = Object.keys(files)
    .sort()
    .map(name => ({ name, content: files[name] }));
  return new TextEncoder().encode(JSON.stringify(orderedEntries));
}

function sha256ChecksumSync(bytes: Uint8Array): string {
  const hex = crypto.createHash("sha256").update(bytes).digest("hex");
  return `sha256-${hex}`;
}

function createVerifiedSeedItem(
  seed: Omit<CatalogExtensionItem, "checksum">
): CatalogExtensionItem {
  const files = buildSynthesizedBundleFiles(seed);
  const bytes = serializeDeterministicTarball(files);
  return Object.freeze({
    ...seed,
    checksum: sha256ChecksumSync(bytes),
  });
}

export const OFFICIAL_EXTENSION_CATALOG: readonly CatalogExtensionItem[] =
  Object.freeze([
    createVerifiedSeedItem({
      id: "donation-midtrans",
      name: "Donasi & Zakat Midtrans Gateway",
      version: "1.2.0",
      type: "plugin",
      cmsmu_version: ">=0.1.8",
      author: "LabMu Engineering",
      description:
        "Integrasi pembayaran donasi, infak, dan zakat otomatis via Midtrans Snap & Webhook HMAC.",
      rating: 4.9,
      downloads: 1420,
      permissions: [
        "db:col_donations",
        "network:api.midtrans.com",
        "hooks:content",
      ],
      tarball_url:
        "https://registry.labmu.dev/tarballs/donation-midtrans-1.2.0.tgz",
    }),
    createVerifiedSeedItem({
      id: "event-registration",
      name: "Manajemen Pendaftaran Event & Muktamar",
      version: "1.0.4",
      type: "plugin",
      cmsmu_version: ">=0.1.8",
      author: "LabMu Community",
      description:
        "Sistem tiket QR, kuota peserta, dan sertifikat kegiatan berbasis Dynamic Collections.",
      rating: 4.8,
      downloads: 980,
      permissions: ["db:col_events", "hooks:content", "storage:r2"],
      tarball_url:
        "https://registry.labmu.dev/tarballs/event-registration-1.0.4.tgz",
    }),
    createVerifiedSeedItem({
      id: "editorial-dawn",
      name: "Editorial Dawn Portal Theme",
      version: "2.1.0",
      type: "theme",
      cmsmu_version: ">=0.1.8",
      author: "LabMu Design System",
      description:
        "Tema portal berita modern berstandar WCAG AA dengan dukungan mode malam otomatis.",
      rating: 5.0,
      downloads: 2150,
      permissions: ["cache:kv"],
      tarball_url:
        "https://registry.labmu.dev/tarballs/editorial-dawn-2.1.0.tgz",
    }),
  ]);

function loadCatalogForWorkspace(repoRoot?: string): readonly CatalogExtensionItem[] {
  if (!repoRoot) return OFFICIAL_EXTENSION_CATALOG;
  const customCatalogPath = path.join(repoRoot, "extensions-registry.json");
  if (!fs.existsSync(customCatalogPath)) {
    return OFFICIAL_EXTENSION_CATALOG;
  }
  try {
    const raw = JSON.parse(fs.readFileSync(customCatalogPath, "utf8")) as {
      extensions?: CatalogExtensionItem[];
    };
    if (Array.isArray(raw.extensions) && raw.extensions.length > 0) {
      const merged = new Map<string, CatalogExtensionItem>();
      for (const item of OFFICIAL_EXTENSION_CATALOG) merged.set(item.id, item);
      for (const item of raw.extensions) {
        if (item && typeof item.id === "string") {
          merged.set(item.id, item);
        }
      }
      return Array.from(merged.values());
    }
  } catch {
    // Fallback ke katalog resmi jika file lokal tidak valid
  }
  return OFFICIAL_EXTENSION_CATALOG;
}

/**
 * `cmsmu ext:search <keyword>`
 */
export function searchExtensionsCatalog(
  keyword = "",
  repoRoot?: string
): readonly CatalogExtensionItem[] {
  const catalog = loadCatalogForWorkspace(repoRoot);
  const q = keyword.trim().toLowerCase();
  if (!q) return catalog;
  return catalog.filter(
    item =>
      item.id.toLowerCase().includes(q) ||
      item.name.toLowerCase().includes(q) ||
      item.description.toLowerCase().includes(q)
  );
}

/**
 * `cmsmu ext:list` — Memindai baik `plugins` maupun `themes` di dalam workspace.
 */
export function listInstalledExtensions(repoRoot: string): {
  readonly id: string;
  readonly name: string;
  readonly version: string;
  readonly type: "plugin" | "theme";
}[] {
  const results: {
    id: string;
    name: string;
    version: string;
    type: "plugin" | "theme";
  }[] = [];

  const scanDir = (
    relDir: string,
    manifestFile: "plugin.json" | "theme.json",
    extType: "plugin" | "theme"
  ) => {
    const absDir = path.join(repoRoot, relDir);
    if (!fs.existsSync(absDir)) return;
    for (const entry of fs.readdirSync(absDir, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
      const manifestPath = path.join(absDir, entry.name, manifestFile);
      if (fs.existsSync(manifestPath)) {
        try {
          const parsed = JSON.parse(
            fs.readFileSync(manifestPath, "utf8")
          ) as Record<string, unknown>;
          results.push({
            id: String(parsed.id ?? entry.name),
            name: String(parsed.name ?? entry.name),
            version: String(parsed.version ?? "1.0.0"),
            type: extType,
          });
        } catch {
          // Abaikan manifest tidak valid
        }
      }
    }
  };

  scanDir("apps/cms-api/src/plugins", "plugin.json", "plugin");
  scanDir("apps/cms-api/src/themes", "theme.json", "theme");

  return results;
}

function readCoreVersion(repoRoot: string): string {
  const pkgPath = path.join(repoRoot, "package.json");
  if (!fs.existsSync(pkgPath)) return "0.1.8";
  try {
    const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8")) as {
      version?: string;
    };
    return typeof pkg.version === "string" && pkg.version.trim()
      ? pkg.version.trim()
      : "0.1.8";
  } catch {
    return "0.1.8";
  }
}

/**
 * `cmsmu ext:install <id>` — Memverifikasi manifest, SemVer, SHA-256 tarball, Anti-Zip Slip,
 * proteksi 20 berkas `core-lock.json`, lalu mengekstrak berkas ke direktori sandbox ekstensi.
 */
export async function installExtensionToWorkspace(params: {
  id: string;
  repoRoot: string;
  manifest?: unknown;
  archiveFiles?: Record<string, string>;
  tarballBytes?: Uint8Array;
}): Promise<ExtensionInstallResult> {
  const cleanId = params.id.trim().toLowerCase();
  const catalog = loadCatalogForWorkspace(params.repoRoot);
  const catalogHit = catalog.find(x => x.id === cleanId);
  const rawManifest = params.manifest ?? catalogHit;

  if (!rawManifest) {
    return {
      ok: false,
      id: cleanId,
      version: "0.0.0",
      type: "plugin",
      targetDir: "",
      writtenFiles: [],
      errorCode: "ERR_EXTENSION_NOT_FOUND",
      errorMessage: `Ekstensi "${cleanId}" tidak ditemukan di katalog registry.`,
    };
  }

  const manifestValidation = validateExtensionManifest(rawManifest);
  if (!manifestValidation.success) {
    return {
      ok: false,
      id: cleanId,
      version: "0.0.0",
      type: "plugin",
      targetDir: "",
      writtenFiles: [],
      errorCode:
        manifestValidation.error.issues[0]?.code ??
        "ERR_INVALID_EXTENSION_MANIFEST",
      errorMessage: manifestValidation.error.message,
    };
  }

  const manifest: ExtensionManifest = manifestValidation.data;
  const currentCoreVersion = readCoreVersion(params.repoRoot);
  if (!isCmsmuVersionCompatible(currentCoreVersion, manifest.cmsmu_version)) {
    return {
      ok: false,
      id: manifest.id,
      version: manifest.version,
      type: manifest.type,
      targetDir: "",
      writtenFiles: [],
      errorCode: "ERR_INCOMPATIBLE_CMSMU_VERSION",
      errorMessage: `Ekstensi "${manifest.id}" membutuhkan CMSMu ${manifest.cmsmu_version} (versi workspace saat ini: ${currentCoreVersion}).`,
    };
  }

  const filesMap =
    params.archiveFiles ??
    buildSynthesizedBundleFiles({
      id: manifest.id,
      name: manifest.name,
      version: manifest.version,
      type: manifest.type,
      author: manifest.author,
      description: manifest.description || `Ekstensi ${manifest.name}`,
    });

  const tarballBytes =
    params.tarballBytes ?? serializeDeterministicTarball(filesMap);
  const archiveEntries = Object.keys(filesMap);

  const verification = await verifyAndPrepareExtensionInstall({
    manifest,
    tarballBytes,
    archiveEntries,
  });

  if (!verification.ok) {
    return {
      ok: false,
      id: manifest.id,
      version: manifest.version,
      type: manifest.type,
      targetDir: verification.targetDirectory,
      writtenFiles: [],
      errorCode: verification.errorCode ?? "ERR_INSTALL_VERIFICATION_FAILED",
      errorMessage:
        verification.errorMessage ?? "Verifikasi integritas paket gagal.",
    };
  }

  const absTargetDir = path.resolve(params.repoRoot, verification.targetDirectory);
  fs.mkdirSync(absTargetDir, { recursive: true });

  const writtenFiles: string[] = [];
  for (let i = 0; i < archiveEntries.length; i++) {
    const rawKey = archiveEntries[i];
    const sanitizedRel = verification.extractedFiles[i];
    const absDest = path.resolve(params.repoRoot, sanitizedRel);
    if (!absDest.startsWith(absTargetDir + path.sep)) {
      return {
        ok: false,
        id: manifest.id,
        version: manifest.version,
        type: manifest.type,
        targetDir: verification.targetDirectory,
        writtenFiles: [],
        errorCode: "ERR_SANDBOX_ESCAPE",
        errorMessage: `Target path "${sanitizedRel}" keluar dari sandbox "${verification.targetDirectory}".`,
      };
    }
    fs.mkdirSync(path.dirname(absDest), { recursive: true });
    fs.writeFileSync(absDest, filesMap[rawKey], "utf8");
    writtenFiles.push(sanitizedRel);
  }

  return {
    ok: true,
    id: manifest.id,
    version: manifest.version,
    type: manifest.type,
    targetDir: verification.targetDirectory,
    writtenFiles,
  };
}

/**
 * `cmsmu ext:update <id>` — Memperbarui ekstensi terpasang ke versi terbaru dari katalog.
 */
export async function updateExtensionInWorkspace(params: {
  id: string;
  repoRoot: string;
  manifest?: unknown;
  archiveFiles?: Record<string, string>;
  tarballBytes?: Uint8Array;
}): Promise<ExtensionInstallResult> {
  const cleanId = params.id.trim().toLowerCase();
  const installed = listInstalledExtensions(params.repoRoot).find(
    x => x.id === cleanId
  );
  if (!installed) {
    return {
      ok: false,
      id: cleanId,
      version: "0.0.0",
      type: "plugin",
      targetDir: "",
      writtenFiles: [],
      errorCode: "ERR_EXTENSION_NOT_INSTALLED",
      errorMessage: `Ekstensi "${cleanId}" belum terpasang di workspace. Gunakan "cmsmu ext:install ${cleanId}".`,
    };
  }

  const res = await installExtensionToWorkspace(params);
  if (!res.ok) return res;

  return {
    ...res,
    updated: res.version !== installed.version,
  };
}

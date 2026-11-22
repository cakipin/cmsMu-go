#!/usr/bin/env node
/**
 * ⚡ @cmsmu/cli — Local Workspace DevTools Binary (`cmsmu`)
 *
 * Mendukung subcommands:
 * - `cmsmu make:plugin <name>`
 * - `cmsmu make:theme <name>`
 * - `cmsmu make:collection <name>`
 * - `cmsmu doctor`
 * - `cmsmu ext:search [keyword]`
 * - `cmsmu ext:list`
 * - `cmsmu ext:install <id>`
 * - `cmsmu ext:update <id>`
 */

import * as path from "node:path";
import * as url from "node:url";
import {
  generateCollectionBoilerplate,
  generatePluginBoilerplate,
  generateThemeBoilerplate,
  type MakeCommandResult,
} from "../commands/make.ts";
import {
  runCmsmuDoctor,
  type DoctorCheckItem,
  type DoctorReport,
} from "../commands/doctor.ts";
import {
  installExtensionToWorkspace,
  listInstalledExtensions,
  searchExtensionsCatalog,
  updateExtensionInWorkspace,
  type CatalogExtensionItem,
  type ExtensionInstallResult,
} from "../commands/ext.ts";

export type {
  MakeCommandResult,
  DoctorCheckItem,
  DoctorReport,
  CatalogExtensionItem,
  ExtensionInstallResult,
};

function readFlagValue(
  argv: readonly string[],
  flag: string
): string | undefined {
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === flag && argv[i + 1]) {
      return argv[i + 1];
    }
    if (argv[i].startsWith(`${flag}=`)) {
      return argv[i].slice(flag.length + 1);
    }
  }
  return undefined;
}

function formatHelp(): string {
  return [
    "⚡ @cmsmu/cli — CMSMu Workspace Developer Tools",
    "",
    "Usage:",
    "  cmsmu make:plugin <name> [--dir <path>]      Scaffold plugin modular baru",
    "  cmsmu make:theme <name> [--dir <path>]       Scaffold tema Semantic CSS Tokens baru",
    "  cmsmu make:collection <name> [--dir <path>]  Scaffold Dynamic Collection baru",
    "  cmsmu doctor                                 Audit 20 core-lock, bindings, SQL guard & <1000 baris",
    "  cmsmu ext:list                               Tampilkan daftar plugin & tema terpasang",
    "  cmsmu ext:search [keyword]                   Cari ekstensi pada Public Extension Registry",
    "  cmsmu ext:install <id>                       Verifikasi SHA-256 & pasang ekstensi ke sandbox",
    "  cmsmu ext:update <id>                        Perbarui ekstensi terpasang ke versi terbaru",
  ].join("\n");
}

/**
 * Dispatcher utama `@cmsmu/cli` (dapat dipanggil baik dari terminal maupun suite pengujian E2E).
 */
export async function runCmsmuCli(
  argv: readonly string[],
  cwd = process.cwd()
): Promise<{ readonly exitCode: 0 | 1; readonly output: string }> {
  const subcommand = (argv[0] ?? "help").trim();
  const targetArg = (argv[1] ?? "").trim();
  const customDir = readFlagValue(argv.slice(1), "--dir");

  try {
    if (
      subcommand === "help" ||
      subcommand === "--help" ||
      subcommand === "-h"
    ) {
      return { exitCode: 0, output: formatHelp() };
    }

    if (subcommand === "make:plugin") {
      if (!targetArg || targetArg.startsWith("-")) {
        return {
          exitCode: 1,
          output: "❌ Nama plugin wajib diisi. Contoh: cmsmu make:plugin event-registration",
        };
      }
      const dir = customDir
        ? path.resolve(cwd, customDir)
        : path.join(cwd, "apps/cms-api/src/plugins");
      const res = generatePluginBoilerplate(targetArg, dir);
      return {
        exitCode: 0,
        output: `✅ Plugin "${res.slug}" berhasil dibuat di ${res.targetDir} (${res.createdFiles.join(", ")})`,
      };
    }

    if (subcommand === "make:theme") {
      if (!targetArg || targetArg.startsWith("-")) {
        return {
          exitCode: 1,
          output: "❌ Nama tema wajib diisi. Contoh: cmsmu make:theme solar-emerald",
        };
      }
      const dir = customDir
        ? path.resolve(cwd, customDir)
        : path.join(cwd, "apps/cms-api/src/themes");
      const res = generateThemeBoilerplate(targetArg, dir);
      return {
        exitCode: 0,
        output: `✅ Tema "${res.slug}" berhasil dibuat di ${res.targetDir} (${res.createdFiles.join(", ")})`,
      };
    }

    if (subcommand === "make:collection") {
      if (!targetArg || targetArg.startsWith("-")) {
        return {
          exitCode: 1,
          output: "❌ Nama collection wajib diisi. Contoh: cmsmu make:collection donations",
        };
      }
      const dir = customDir
        ? path.resolve(cwd, customDir)
        : path.join(cwd, "apps/cms-api/src/plugins/collections/definitions");
      const res = generateCollectionBoilerplate(targetArg, dir);
      return {
        exitCode: 0,
        output: `✅ Collection "${res.slug}" berhasil dibuat di ${path.join(res.targetDir, res.createdFiles[0])}`,
      };
    }

    if (subcommand === "doctor") {
      const report = runCmsmuDoctor(cwd);
      const lines = [
        `🩺 CMSMu Doctor — ${report.healthy ? "HEALTHY (PASS)" : "UNHEALTHY (FAIL)"}`,
        ...report.checks.map(
          c => `  ${c.passed ? "✅" : "❌"} [${c.id}] ${c.label}: ${c.details}`
        ),
      ];
      return {
        exitCode: report.exitCode,
        output: lines.join("\n"),
      };
    }

    if (subcommand === "ext:list") {
      const items = listInstalledExtensions(cwd);
      if (items.length === 0) {
        return { exitCode: 0, output: "📦 Belum ada ekstensi lokal ditemukan." };
      }
      const lines = [
        `📦 Installed Extensions (${items.length}):`,
        ...items.map(
          i => `  - [${i.type}] ${i.id} v${i.version} — ${i.name}`
        ),
      ];
      return { exitCode: 0, output: lines.join("\n") };
    }

    if (subcommand === "ext:search") {
      const keyword = targetArg.startsWith("-") ? "" : targetArg;
      const hits = searchExtensionsCatalog(keyword, cwd);
      if (hits.length === 0) {
        return {
          exitCode: 0,
          output: `🔍 Tidak ada ekstensi yang cocok dengan kata kunci "${keyword}".`,
        };
      }
      const lines = [
        `🔍 Extension Registry Results (${hits.length}):`,
        ...hits.map(
          h =>
            `  - [${h.type}] ${h.id} v${h.version} (★ ${h.rating}) — ${h.description}`
        ),
      ];
      return { exitCode: 0, output: lines.join("\n") };
    }

    if (subcommand === "ext:install") {
      if (!targetArg || targetArg.startsWith("-")) {
        return {
          exitCode: 1,
          output: "❌ ID ekstensi wajib diisi. Contoh: cmsmu ext:install donation-midtrans",
        };
      }
      const res = await installExtensionToWorkspace({
        id: targetArg,
        repoRoot: cwd,
      });
      if (!res.ok) {
        return {
          exitCode: 1,
          output: `❌ [${res.errorCode}] ${res.errorMessage}`,
        };
      }
      return {
        exitCode: 0,
        output: `✅ Ekstensi "${res.id}" v${res.version} berhasil diverifikasi SHA-256 & dipasang ke ${res.targetDir}`,
      };
    }

    if (subcommand === "ext:update") {
      if (!targetArg || targetArg.startsWith("-")) {
        return {
          exitCode: 1,
          output: "❌ ID ekstensi wajib diisi. Contoh: cmsmu ext:update donation-midtrans",
        };
      }
      const res = await updateExtensionInWorkspace({
        id: targetArg,
        repoRoot: cwd,
      });
      if (!res.ok) {
        return {
          exitCode: 1,
          output: `❌ [${res.errorCode}] ${res.errorMessage}`,
        };
      }
      return {
        exitCode: 0,
        output: res.updated
          ? `✅ Ekstensi "${res.id}" diperbarui ke v${res.version} di ${res.targetDir}`
          : `ℹ️ Ekstensi "${res.id}" sudah berada pada versi terbaru (v${res.version}).`,
      };
    }

    return {
      exitCode: 1,
      output: `❌ Subcommand tidak dikenal: "${subcommand}". Jalankan "cmsmu help" untuk daftar perintah.`,
    };
  } catch (err) {
    return {
      exitCode: 1,
      output: `❌ [@cmsmu/cli] Error: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

const isMainModule =
  Boolean(process.argv[1]) &&
  path.resolve(process.argv[1]) ===
    path.resolve(url.fileURLToPath(import.meta.url));

if (isMainModule) {
  void runCmsmuCli(process.argv.slice(2), process.cwd()).then(res => {
    const stream = res.exitCode === 0 ? process.stdout : process.stderr;
    stream.write(res.output.endsWith("\n") ? res.output : `${res.output}\n`);
    process.exitCode = res.exitCode;
  });
}

#!/usr/bin/env node
/**
 * 🔒 scripts/verify-core-lock.mjs (v2 — Full Core Cryptographic Seal + Anti-Injection Guard)
 *
 * Mengunci SELURUH Core cmsMu (Zona A) dengan 2 lapis proteksi:
 * 1. Verifikasi SHA-256 eksak untuk setiap berkas Core di `core-lock.json`.
 * 2. Anti-Injection Directory Guard: menolak setiap berkas baru/liar yang disisipkan
 *    ke dalam direktori Core terkunci (`packages/{core,db,schema-sdui}/src/**`,
 *    `apps/cms-api/src/{core,middleware,storage,registry,services,addons,modules}/**`,
 *    `apps/cms-api/src/themes/default/**`, dan 8 platform plugins bawaan).
 *
 * Zona B (Zero-Touch Extensible Zone) tetap 100% TERBUKA tanpa menyentuh Core:
 * - `apps/cms-api/src/plugins/<custom-plugin>/**`
 * - `apps/cms-api/src/plugins/starter/**`, `collections-demo/**`, `registry.generated.ts`
 * - `apps/cms-api/src/themes/<custom-theme>/**`, `starter/**`, `registry.generated.ts`
 * - Aplikasi downstream mandiri berbasis `createCmsMuApp()` & `@cmsmu/*` SDK.
 *
 * Cara pakai:
 *   - Verifikasi kunci: `node scripts/verify-core-lock.mjs` (`pnpm run check:lock`)
 *   - Perbarui segel (HANYA atas izin eksplisit User): `node scripts/verify-core-lock.mjs --relock` (`pnpm run core:relock`)
 */

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);

export const LOCK_SCHEMA_VERSION = 2;

export const LOCKED_CORE_DIRECTORIES = [
  "packages/core/src",
  "packages/db/src",
  "packages/schema-sdui/src",
  "apps/cms-api/src/core",
  "apps/cms-api/src/middleware",
  "apps/cms-api/src/storage",
  "apps/cms-api/src/registry",
  "apps/cms-api/src/services",
  "apps/cms-api/src/addons",
  "apps/cms-api/src/modules",
  "apps/cms-api/src/themes/default",
  "apps/cms-api/src/plugins/analytics",
  "apps/cms-api/src/plugins/byoc-deployer",
  "apps/cms-api/src/plugins/collections",
  "apps/cms-api/src/plugins/content",
  "apps/cms-api/src/plugins/extensions-market",
  "apps/cms-api/src/plugins/hyperdrive-engine",
  "apps/cms-api/src/plugins/queues",
  "apps/cms-api/src/plugins/theme-editor",
];

export const LOCKED_CORE_EXACT_FILES = [
  "apps/cms-api/src/index.ts",
  "apps/cms-api/src/worker.ts",
  "apps/cms-api/src/types.ts",
  "apps/cms-api/src/migration.ts",
  "apps/cms-api/src/plugins/index.ts",
  "apps/cms-api/src/themes/types.ts",
  "apps/cms-api/src/themes/registry.ts",
  "apps/web/src/utils/honoHandler.ts",
];

export const EXTENSIBLE_ZONES = [
  "apps/cms-api/src/plugins/<custom-plugin>/**",
  "apps/cms-api/src/plugins/starter/**",
  "apps/cms-api/src/plugins/collections-demo/**",
  "apps/cms-api/src/plugins/registry.generated.ts",
  "apps/cms-api/src/themes/<custom-theme>/**",
  "apps/cms-api/src/themes/starter/**",
  "apps/cms-api/src/themes/registry.generated.ts",
];

const IGNORED_NAMES = new Set([
  ".DS_Store",
  "Thumbs.db",
  "node_modules",
  "dist",
  ".astro",
  ".wrangler",
  ".turbo",
  ".git",
]);

function toPosix(relPath) {
  return relPath.replace(/\\/g, "/");
}

function walkFiles(rootDir, relDir, out = []) {
  const absDir = path.join(rootDir, relDir);
  if (!fs.existsSync(absDir)) return out;

  const entries = fs.readdirSync(absDir, { withFileTypes: true });
  for (const entry of entries) {
    if (IGNORED_NAMES.has(entry.name)) continue;
    const childRel = toPosix(path.join(relDir, entry.name));
    if (entry.isDirectory()) {
      walkFiles(rootDir, childRel, out);
    } else if (entry.isFile()) {
      out.push(childRel);
    }
  }
  return out;
}

export function computeSha256(rootDir, relPath) {
  const fullPath = path.join(rootDir, relPath);
  if (!fs.existsSync(fullPath)) return null;
  const content = fs.readFileSync(fullPath);
  return crypto.createHash("sha256").update(content).digest("hex");
}

/**
 * Mengumpulkan seluruh berkas Zona A (Locked Core) yang ada pada `rootDir` secara deterministik.
 * Mendukung Control Plane (`core cmsMu` dengan `byoc-deployer`) maupun Tenant Runtime (`cmsMu-go`).
 */
export function collectLockedCoreFiles(rootDir, directories = LOCKED_CORE_DIRECTORIES) {
  const activeDirs = [];
  const fileSet = new Set();

  for (const relDir of directories) {
    const absDir = path.join(rootDir, relDir);
    if (!fs.existsSync(absDir)) continue;
    activeDirs.push(relDir);
    for (const file of walkFiles(rootDir, relDir)) {
      fileSet.add(file);
    }
  }

  for (const exactFile of LOCKED_CORE_EXACT_FILES) {
    if (fs.existsSync(path.join(rootDir, exactFile))) {
      fileSet.add(exactFile);
    }
  }

  return {
    activeDirs: activeDirs.sort(),
    files: Array.from(fileSet).sort(),
  };
}

/**
 * Menghasilkan dan menulis segel `core-lock.json` v2 untuk seluruh Core cmsMu.
 */
export function relockCore(rootDir = process.cwd()) {
  const lockFile = path.join(rootDir, "core-lock.json");
  const { activeDirs, files } = collectLockedCoreFiles(rootDir);

  if (files.length === 0) {
    throw new Error("Tidak ada berkas Core yang ditemukan untuk dikunci.");
  }

  const hashes = {};
  for (const relPath of files) {
    const hash = computeSha256(rootDir, relPath);
    if (!hash) {
      throw new Error(`Berkas Core tidak ditemukan saat relock: ${relPath}`);
    }
    hashes[relPath] = hash;
  }

  const payload = {
    lockVersion: LOCK_SCHEMA_VERSION,
    mode: "full-core-zero-touch",
    description:
      "FULL LOCKED CORE CMSMU (ZONA A) - DILARANG KERAS mengubah, menghapus, atau menyisipkan berkas di seluruh Core cmsMu. Seluruh penambahan/kustomisasi fitur, modul, koleksi, dan tema WAJIB dibuat di Zona Ekstensi Zero-Touch (apps/cms-api/src/plugins/<custom>/, apps/cms-api/src/themes/<custom>/, atau via createCmsMuApp()).",
    lockedAt: new Date().toISOString(),
    lockedDirectories: activeDirs,
    extensibleZones: EXTENSIBLE_ZONES,
    totalLockedFiles: files.length,
    files: hashes,
  };

  fs.writeFileSync(lockFile, JSON.stringify(payload, null, 2) + "\n", "utf-8");
  return { count: files.length, activeDirs, lockFile };
}

/**
 * Memverifikasi integritas SHA-256 + Anti-Injection Guard seluruh Core cmsMu.
 */
export function verifyCoreLock(rootDir = process.cwd()) {
  const lockFile = path.join(rootDir, "core-lock.json");
  if (!fs.existsSync(lockFile)) {
    return {
      ok: false,
      totalLocked: 0,
      violations: [
        {
          path: "core-lock.json",
          code: "ERR_LOCK_FILE_MISSING",
          reason:
            "Berkas core-lock.json tidak ditemukan! Jalankan `pnpm run core:relock` untuk menginisialisasi.",
        },
      ],
    };
  }

  const lockData = JSON.parse(fs.readFileSync(lockFile, "utf-8"));
  const lockedFiles = lockData.files || {};
  const lockedKeys = Object.keys(lockedFiles);
  const violations = [];

  // Lapis 1: Verifikasi integritas SHA-256 setiap berkas Core terkunci
  for (const [relPath, expectedHash] of Object.entries(lockedFiles)) {
    const actualHash = computeSha256(rootDir, relPath);
    if (!actualHash) {
      violations.push({
        path: relPath,
        code: "ERR_CORE_FILE_DELETED",
        reason: "Berkas Core yang dikunci telah DIHAPUS!",
      });
    } else if (actualHash !== expectedHash) {
      violations.push({
        path: relPath,
        code: "ERR_CORE_HASH_MISMATCH",
        reason: "Isi berkas Core telah DIMODIFIKASI (SHA-256 mismatch)!",
      });
    }
  }

  // Lapis 2: Anti-Injection Directory Guard — tolak file baru/liar di dalam direktori Core terkunci
  const guardedDirs =
    Array.isArray(lockData.lockedDirectories) && lockData.lockedDirectories.length > 0
      ? lockData.lockedDirectories
      : LOCKED_CORE_DIRECTORIES.filter(d => fs.existsSync(path.join(rootDir, d)));

  const lockedSet = new Set(lockedKeys);
  for (const relDir of guardedDirs) {
    const currentFiles = walkFiles(rootDir, relDir);
    for (const filePath of currentFiles) {
      if (!lockedSet.has(filePath)) {
        violations.push({
          path: filePath,
          code: "ERR_CORE_UNAUTHORIZED_INJECTION",
          reason:
            "Berkas baru/liar disisipkan ke dalam direktori Core terkunci! Pindahkan fitur kustom ke apps/cms-api/src/plugins/<custom-plugin>/ atau apps/cms-api/src/themes/<custom-theme>/.",
        });
      }
    }
  }

  return {
    ok: violations.length === 0,
    totalLocked: lockedKeys.length,
    guardedDirectories: guardedDirs.length,
    violations,
  };
}

function main() {
  const args = process.argv.slice(2);
  const rootFlagIdx = args.indexOf("--root");
  const rootDir =
    rootFlagIdx !== -1 && args[rootFlagIdx + 1]
      ? path.resolve(args[rootFlagIdx + 1])
      : process.cwd();
  const isRelock = args.includes("--relock");

  if (isRelock) {
    const { count, activeDirs } = relockCore(rootDir);
    console.log(
      `🔒 [CORE LOCK v${LOCK_SCHEMA_VERSION}] Berhasil menyegel penuh ${count} berkas Core cmsMu (${activeDirs.length} direktori terkunci) ke dalam core-lock.json.`
    );
    process.exit(0);
  }

  const result = verifyCoreLock(rootDir);
  if (!result.ok) {
    console.error(
      "\n🚨 ==================================================================="
    );
    console.error(
      "❌ [CORE LOCK VIOLATION] TERDETEKSI PELANGGARAN PADA CORE CMSMU TERKUNCI!"
    );
    console.error(
      "🚨 ==================================================================="
    );
    for (const v of result.violations) {
      console.error(`   • [${v.code}] ${v.path} -> ${v.reason}`);
    }
    console.error("\n🛡️  ATURAN ZERO-TOUCH CORE CMSMU:");
    console.error(
      "   Seluruh Core cmsMu terkunci mutlak di `core-lock.json` (SHA-256 + Anti-Injection)."
    );
    console.error(
      "   Penambahan fitur, modul, koleksi, atau tema kustom DILARANG menyentuh Core!"
    );
    console.error(
      "   👉 Buat modul/fitur baru HANYA di Zona Ekstensi Zero-Touch:"
    );
    console.error(
      "      • Plugin & API/Admin/Koleksi : apps/cms-api/src/plugins/<nama-plugin>/"
    );
    console.error(
      "      • Tema Publik Kustom         : apps/cms-api/src/themes/<nama-tema>/"
    );
    console.error(
      "      • Lalu jalankan              : pnpm run generate:registries"
    );
    console.error(
      "   👉 Jika perubahan Core memang diinstruksikan eksplisit oleh User,"
    );
    console.error("      jalankan `pnpm run core:relock`.\n");
    process.exit(1);
  }

  console.log(
    `✅ [CORE LOCK v${LOCK_SCHEMA_VERSION}] Integritas penuh ${result.totalLocked} berkas Core cmsMu (${result.guardedDirectories} direktori terproteksi Anti-Injection) terverifikasi aman (100% utuh & terkunci).`
  );
}

const isExecutedDirectly =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename);

if (isExecutedDirectly) {
  main();
}

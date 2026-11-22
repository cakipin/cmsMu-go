/**
 * 🩺 @cmsmu/cli — System & Security Diagnostics (`cmsmu doctor`)
 *
 * Memeriksa kesehatan proyek dalam 1 perintah terpadu:
 * 1. Status integritas `core-lock.json` (20 berkas).
 * 2. Status Cloudflare bindings (`wrangler.jsonc` parity).
 * 3. Audit Zero-Overquota (memastikan tidak ada kueri raw `LIKE '%..%'` tanpa guard).
 * 4. Audit panjang berkas kode (< 1000 baris).
 */

import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";

export interface DoctorCheckItem {
  readonly id:
    | "core-lock"
    | "wrangler-bindings"
    | "zero-overquota"
    | "file-line-limit";
  readonly label: string;
  readonly passed: boolean;
  readonly details: string;
}

export interface DoctorReport {
  readonly healthy: boolean;
  readonly exitCode: 0 | 1;
  readonly checks: readonly DoctorCheckItem[];
}

function walkSourceFiles(dir: string, out: string[] = []): string[] {
  if (!fs.existsSync(dir)) return out;
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const e of entries) {
    if (
      e.name === "node_modules" ||
      e.name === "dist" ||
      e.name === ".wrangler" ||
      e.name === ".astro" ||
      e.name === ".turbo" ||
      e.name === ".git"
    ) {
      continue;
    }
    const full = path.join(dir, e.name);
    if (e.isDirectory()) {
      walkSourceFiles(full, out);
    } else if (
      e.isFile() &&
      (e.name.endsWith(".ts") ||
        e.name.endsWith(".tsx") ||
        e.name.endsWith(".mjs"))
    ) {
      out.push(full);
    }
  }
  return out;
}

/**
 * Menjalankan seluruh 4 pemeriksaan `cmsmu doctor` pada `repoRoot`.
 */
export function runCmsmuDoctor(repoRoot: string): DoctorReport {
  const checks: DoctorCheckItem[] = [];

  // 1. Cek Integritas Penuh `core-lock.json` (SHA-256 + Anti-Injection Directory Guard)
  const lockPath = path.join(repoRoot, "core-lock.json");
  if (!fs.existsSync(lockPath)) {
    checks.push({
      id: "core-lock",
      label: "Core Lock Integrity (Full Core Seal)",
      passed: false,
      details: "Berkas core-lock.json tidak ditemukan.",
    });
  } else {
    try {
      const lockData = JSON.parse(fs.readFileSync(lockPath, "utf8")) as {
        lockedDirectories?: string[];
        files?: Record<string, string>;
      };
      const fileMap = lockData.files ?? {};
      const entries = Object.entries(fileMap);
      let mismatchCount = 0;
      for (const [relPath, expectedHash] of entries) {
        const abs = path.join(repoRoot, relPath);
        if (!fs.existsSync(abs)) {
          mismatchCount++;
          continue;
        }
        const actualHash = crypto
          .createHash("sha256")
          .update(fs.readFileSync(abs))
          .digest("hex");
        if (actualHash !== expectedHash) {
          mismatchCount++;
        }
      }

      // Anti-Injection check pada direktori Core terkunci
      let injectedCount = 0;
      const lockedSet = new Set(Object.keys(fileMap));
      const lockedDirs = Array.isArray(lockData.lockedDirectories)
        ? lockData.lockedDirectories
        : [];
      for (const relDir of lockedDirs) {
        const absDir = path.join(repoRoot, relDir);
        const currentFiles = walkSourceFiles(absDir);
        for (const absFile of currentFiles) {
          const relPosix = path.relative(repoRoot, absFile).replace(/\\/g, "/");
          if (!lockedSet.has(relPosix)) {
            injectedCount++;
          }
        }
      }

      const passed =
        entries.length >= 20 && mismatchCount === 0 && injectedCount === 0;
      checks.push({
        id: "core-lock",
        label: `Core Lock Integrity (${entries.length} locked files)`,
        passed,
        details: passed
          ? `${entries.length}/${entries.length} berkas Core Engine terverifikasi utuh (0 modifikasi, 0 injeksi liar).`
          : `Ditemukan ${mismatchCount} pelanggaran hash & ${injectedCount} berkas injeksi liar pada core-lock.json.`,
      });
    } catch (err) {
      checks.push({
        id: "core-lock",
        label: "Core Lock Integrity (Full Core Seal)",
        passed: false,
        details: `Gagal membaca core-lock.json: ${err instanceof Error ? err.message : String(err)}`,
      });
    }
  }

  // 2. Cek Cloudflare Bindings (wrangler.jsonc parity)
  const apiWrangler = path.join(repoRoot, "apps/cms-api/wrangler.jsonc");
  const rootWrangler = path.join(repoRoot, "wrangler.jsonc");
  const hasBothWranglers =
    fs.existsSync(apiWrangler) && fs.existsSync(rootWrangler);
  if (!hasBothWranglers) {
    checks.push({
      id: "wrangler-bindings",
      label: "Cloudflare Bindings Parity (wrangler.jsonc)",
      passed: false,
      details:
        "wrangler.jsonc pada root atau apps/cms-api tidak ditemukan.",
    });
  } else {
    const apiRaw = fs.readFileSync(apiWrangler, "utf8");
    const rootRaw = fs.readFileSync(rootWrangler, "utf8");
    const hasDb = apiRaw.includes('"DB"') && rootRaw.includes('"DB"');
    const hasBucket =
      apiRaw.includes('"BUCKET"') && rootRaw.includes('"BUCKET"');
    const hasSession =
      apiRaw.includes('"SESSION"') && rootRaw.includes('"SESSION"');
    const passed = hasDb && hasBucket && hasSession;
    checks.push({
      id: "wrangler-bindings",
      label: "Cloudflare Bindings Parity (wrangler.jsonc)",
      passed,
      details: passed
        ? "Binding D1 (DB), R2 (BUCKET), dan KV (SESSION) sinkron di root & apps/cms-api."
        : "Binding D1/R2/KV belum sinkron antara root dan apps/cms-api.",
    });
  }

  // 3. Cek Zero-Overquota Query Guard & Anti Wildcard LIKE
  const packagesDir = path.join(repoRoot, "packages");
  const pluginsDir = path.join(repoRoot, "apps/cms-api/src/plugins");
  const scannedFiles = [
    ...walkSourceFiles(packagesDir),
    ...walkSourceFiles(pluginsDir),
  ];
  let wildcardViolations = 0;
  for (const file of scannedFiles) {
    const content = fs.readFileSync(file, "utf8");
    // Cek raw SQL SELECT ... LIKE '%...%' di luar definisi regex guard
    if (
      !file.endsWith("query-guard.ts") &&
      !file.endsWith("ddl-generator.ts") &&
      !file.endsWith("doctor.ts") &&
      /SELECT\s+.+\s+FROM\s+.+\s+WHERE\s+.+LIKE\s+['"]%[^'"]+%/i.test(content)
    ) {
      wildcardViolations++;
    }
  }
  checks.push({
    id: "zero-overquota",
    label: "Zero-Overquota SQL Guard (No Full-Table LIKE Scan)",
    passed: wildcardViolations === 0,
    details:
      wildcardViolations === 0
        ? `0 pelanggaran full-table wildcard LIKE pada ${scannedFiles.length} berkas.`
        : `Ditemukan ${wildcardViolations} berkas dengan pola raw LIKE '%..%'.`,
  });

  // 4. Audit Panjang Berkas Kode (< 1000 baris)
  const allCodeFiles = [
    ...walkSourceFiles(path.join(repoRoot, "packages")),
    ...walkSourceFiles(path.join(repoRoot, "apps/cms-api/src")),
  ];
  const oversizedFiles: string[] = [];
  for (const file of allCodeFiles) {
    const lines = fs.readFileSync(file, "utf8").split("\n").length;
    if (lines >= 1000) {
      oversizedFiles.push(
        `${path.relative(repoRoot, file).replace(/\\/g, "/")} (${lines} baris)`
      );
    }
  }
  checks.push({
    id: "file-line-limit",
    label: "Modular File Size Gate (< 1000 lines)",
    passed: oversizedFiles.length === 0,
    details:
      oversizedFiles.length === 0
        ? `Seluruh ${allCodeFiles.length} berkas kode berada di bawah batas 1000 baris.`
        : `Berkas melebihi 1000 baris: ${oversizedFiles.join(", ")}`,
  });

  const healthy = checks.every(c => c.passed);
  return {
    healthy,
    exitCode: healthy ? 0 : 1,
    checks,
  };
}

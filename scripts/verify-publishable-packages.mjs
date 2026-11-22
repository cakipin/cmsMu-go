#!/usr/bin/env node
/**
 * 📦 CMSMu Publishable SemVer Packages Builder, ESM Normalizer & External Tarball Smoke Gate
 *
 * Mode 1 (`--fix-esm <dir>`): Menormalisasi specifier relatif ESM pada hasil `tsc` (`dist/*.js` & `dist/*.d.ts`)
 *   agar 100% kompatibel dengan Node.js ESM native & Cloudflare Workers tanpa loader kustom.
 * Mode 2 (default): Kompilasi 6 paket inti secara topologis, verifikasi `pnpm pack`, audit bebas secret/test,
 *   dan uji `import()` nyata dari direktori `/tmp` di luar monorepo (tanpa TS loader!).
 */

import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import * as url from "node:url";

const __dirname = path.dirname(url.fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, "..");

const PUBLISHABLE_PACKAGES = [
  { name: "@cmsmu/schema-sdui", dir: "packages/schema-sdui", expectExports: ["SDUIPageSchema", "buildCollectionSduiSchema"] },
  { name: "@cmsmu/db", dir: "packages/db", expectExports: ["getDb", "nowIso", "createGuardedD1", "createCollectionRepository"] },
  { name: "@cmsmu/core", dir: "packages/core", expectExports: ["createCmsMuApp", "wrapEdgeSecurity", "kernelHooks", "defineCollection"] },
  { name: "@cmsmu/sdk", dir: "packages/sdk", expectExports: ["CmsMuClient", "createCmsMuClient", "CmsMuApiError"] },
  { name: "@cmsmu/cli", dir: "packages/cli", expectExports: ["runCmsmuCli"] },
  { name: "create-cmsmu", dir: "packages/create-cmsmu", expectExports: ["runCreateCmsmu", "VALID_STARTER_TEMPLATES"] },
];

const FORBIDDEN_TARBALL_PATTERNS = [/(^|\/)\.env(?!\.example$)(\.|$)/i, /(^|\/)\.dev\.vars$/i, /\.sqlite/i, /(^|\/)tests\//i, /credentials\.json/i];
const SPEC_REGEX = /(\b(?:from|import)\s*\(?\s*["'])(\.\.?\/[^"']+)(["'])/g;

function walkFiles(dir, exts) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkFiles(full, exts));
    else if (exts.some(ext => entry.name.endsWith(ext))) out.push(full);
  }
  return out;
}

export function fixDistEsmExtensions(distDir) {
  const absDist = path.resolve(distDir);
  const files = walkFiles(absDist, [".js", ".d.ts"]);
  let rewritten = 0;

  for (const filePath of files) {
    const isDts = filePath.endsWith(".d.ts");
    const fileDir = path.dirname(filePath);
    const original = fs.readFileSync(filePath, "utf8");
    const updated = original.replace(SPEC_REGEX, (match, prefix, spec, suffix) => {
      if (/\.(?:mjs|cjs|json|node)$/.test(spec)) return match;
      if (spec.endsWith(".ts")) return `${prefix}${spec.slice(0, -3)}.js${suffix}`;
      if (spec.endsWith(".js")) return match;
      const probeFile = isDts ? `${spec}.d.ts` : `${spec}.js`;
      const probeIdx = isDts ? path.join(spec, "index.d.ts") : path.join(spec, "index.js");
      if (fs.existsSync(path.resolve(fileDir, probeFile))) {
        rewritten++;
        return `${prefix}${spec}.js${suffix}`;
      }
      if (fs.existsSync(path.resolve(fileDir, probeIdx))) {
        rewritten++;
        return `${prefix}${spec.replace(/\/+$/, "")}/index.js${suffix}`;
      }
      return match;
    });
    if (updated !== original) fs.writeFileSync(filePath, updated, "utf8");
  }
  return rewritten;
}

function runCommand(cmd, args, cwd) {
  return execFileSync(cmd, args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}

function runVerification() {
  console.log("📦 [SEMVER GATE] Verifikasi 6 paket publishable @cmsmu/*...");
  const pnpmBin = process.platform === "win32" ? "pnpm.cmd" : "pnpm";
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "cmsmu-publish-gate-"));

  try {
    const tarballsDir = path.join(tmpRoot, "tarballs");
    const sandboxDir = path.join(tmpRoot, "sandbox");
    const sandboxNm = path.join(sandboxDir, "node_modules");
    fs.mkdirSync(tarballsDir, { recursive: true });
    fs.mkdirSync(sandboxNm, { recursive: true });

    // Symlink external runtime deps dari workspace node_modules agar smoke import offline & cepat
    for (const dep of ["zod", "drizzle-orm"]) {
      const srcDep = path.join(ROOT_DIR, "node_modules", dep);
      if (fs.existsSync(srcDep)) {
        fs.symlinkSync(srcDep, path.join(sandboxNm, dep), "dir");
      }
    }

    for (const pkg of PUBLISHABLE_PACKAGES) {
      const pkgDir = path.join(ROOT_DIR, pkg.dir);
      const distDir = path.join(pkgDir, "dist");
      fs.rmSync(distDir, { recursive: true, force: true });

      runCommand(pnpmBin, ["run", "build"], pkgDir);

      const jsFiles = walkFiles(distDir, [".js"]);
      const dtsFiles = walkFiles(distDir, [".d.ts"]);
      if (jsFiles.length === 0 || dtsFiles.length === 0) {
        throw new Error(`[${pkg.name}] Build dist/ tidak lengkap (js=${jsFiles.length}, d.ts=${dtsFiles.length}).`);
      }

      // Pack tarball & audit isinya
      const packOut = runCommand(pnpmBin, ["pack", "--pack-destination", tarballsDir], pkgDir).trim();
      const tgzPath = packOut.split(/\r?\n/).pop().trim();
      if (!tgzPath || !fs.existsSync(tgzPath)) {
        throw new Error(`[${pkg.name}] Gagal membuat tarball pnpm pack.`);
      }

      const entries = runCommand("tar", ["-tzf", tgzPath], tmpRoot).split(/\r?\n/).filter(Boolean);
      const hasDist = entries.some(e => e.startsWith("package/dist/") && e.endsWith(".js"));
      const hasDts = entries.some(e => e.startsWith("package/dist/") && e.endsWith(".d.ts"));
      if (!hasDist || !hasDts) {
        throw new Error(`[${pkg.name}] Tarball tidak menyertakan dist/*.js atau dist/*.d.ts.`);
      }
      for (const entry of entries) {
        const rel = entry.replace(/^package\//, "");
        if (FORBIDDEN_TARBALL_PATTERNS.some(rx => rx.test(rel))) {
          throw new Error(`[${pkg.name}] Kebocoran berkas terlarang dalam tarball: ${rel}`);
        }
      }

      // Ekstrak tarball ke sandbox /tmp/node_modules/<pkg.name>
      const destPkgDir = path.join(sandboxNm, ...pkg.name.split("/"));
      fs.mkdirSync(destPkgDir, { recursive: true });
      runCommand("tar", ["-xzf", tgzPath, "-C", destPkgDir, "--strip-components=1"], tmpRoot);
      console.log(`   ✅ ${pkg.name}: built (${jsFiles.length} .js, ${dtsFiles.length} .d.ts) & packed (${entries.length} files)`);
    }

    // Smoke ESM import eksternal di /tmp TANPA custom TS loader
    const smokeFile = path.join(sandboxDir, "smoke.mjs");
    const checks = PUBLISHABLE_PACKAGES.map(
      p => `
      {
        const m = await import(${JSON.stringify(p.name)});
        for (const key of ${JSON.stringify(p.expectExports)}) {
          if (!(key in m)) throw new Error("Missing export '" + key + "' in " + ${JSON.stringify(p.name)});
        }
      }`
    ).join("\n");
    fs.writeFileSync(
      smokeFile,
      `import * as assert from "node:assert/strict";\n${checks}\nconst { createCmsMuApp } = await import("@cmsmu/core");\nconst app = createCmsMuApp({ name: "tmp-smoke" });\nconst res = await app.fetch(new Request("https://example.test/api/health"));\nassert.equal(res.status, 200);\nconsole.log("✅ [EXTERNAL SMOKE] All 6 compiled ESM packages imported cleanly from /tmp!");\n`,
      "utf8"
    );
    const smokeOut = runCommand(process.execPath, [smokeFile], sandboxDir).trim();
    console.log(`   ${smokeOut}`);
    console.log("🏆 [VERDICT: PASS - 6/6 PUBLISHABLE SEMVER PACKAGES VERIFIED]");
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
}

const args = process.argv.slice(2);
if (args[0] === "--fix-esm") {
  const target = args[1] || "dist";
  fixDistEsmExtensions(target);
} else {
  runVerification();
}

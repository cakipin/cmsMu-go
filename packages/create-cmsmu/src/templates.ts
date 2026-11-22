/**
 * 📦 create-cmsmu — Template Extractor & Scaffolder Engine
 *
 * Menyalin dan menginterpolasi ke-4 starter template bersih (`starter-api`,
 * `starter-fullstack-astro`, `starter-hybrid-vps`, `starter-monorepo`) tanpa artefak Control Plane LabMu,
 * serta mengeksekusi opsi `--git`, `--install`, dan `--cloud`.
 */

import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import type { ScaffoldOptions, StarterTemplateId } from "./prompts.ts";

export interface ScaffoldExecutionResult {
  readonly ok: boolean;
  readonly projectName: string;
  readonly targetDir: string;
  readonly template: StarterTemplateId;
  readonly createdFiles: readonly string[];
  readonly gitInitialized: boolean;
  readonly depsInstalled: boolean;
  readonly cloudProvisionPrepared: boolean;
  readonly executedCommands: readonly string[];
}

function getTemplatesRootDir(): string {
  const currentFile = fileURLToPath(import.meta.url);
  return path.resolve(path.dirname(currentFile), "../templates");
}

function copyTemplateDirRecursive(
  srcDir: string,
  destDir: string,
  projectName: string,
  createdFiles: string[],
  baseDestDir: string
): void {
  fs.mkdirSync(destDir, { recursive: true });
  const entries = fs.readdirSync(srcDir, { withFileTypes: true });

  for (const entry of entries) {
    const srcPath = path.join(srcDir, entry.name);
    const destPath = path.join(destDir, entry.name);

    if (entry.isDirectory()) {
      copyTemplateDirRecursive(
        srcPath,
        destPath,
        projectName,
        createdFiles,
        baseDestDir
      );
    } else if (entry.isFile()) {
      const rawContent = fs.readFileSync(srcPath, "utf8");
      const interpolated = rawContent.replace(/__PROJECT_NAME__/g, projectName);
      fs.writeFileSync(destPath, interpolated, "utf8");
      createdFiles.push(
        path.relative(baseDestDir, destPath).replace(/\\/g, "/")
      );
    }
  }
}

/**
 * Mengeksekusi scaffolding proyek baru ke `options.targetDir`.
 */
export function scaffoldProjectFromTemplate(
  options: ScaffoldOptions
): ScaffoldExecutionResult {
  const templatesRoot = getTemplatesRootDir();
  const templateSrcDir = path.join(templatesRoot, options.template);

  if (!fs.existsSync(templateSrcDir)) {
    throw new Error(`Starter template "${options.template}" tidak ditemukan.`);
  }

  const targetDir = path.resolve(options.targetDir);
  const createdFiles: string[] = [];
  const executedCommands: string[] = [];

  copyTemplateDirRecursive(
    templateSrcDir,
    targetDir,
    options.projectName,
    createdFiles,
    targetDir
  );

  // Pastikan .env.example bersih selalu tersedia
  const envExamplePath = path.join(targetDir, ".env.example");
  if (!fs.existsSync(envExamplePath)) {
    const envContent = [
      `# CMSMu Environment Configuration (${options.projectName})`,
      `CMSMU_ENV=development`,
      `CMSMU_TEMPLATE=${options.template}`,
      `JWT_SECRET=replace-with-strong-32-byte-secret`,
      `WEBHOOK_SECRET=replace-with-hmac-sha256-secret`,
      "",
    ].join("\n");
    fs.writeFileSync(envExamplePath, envContent, "utf8");
    createdFiles.push(".env.example");
  }

  // Pastikan .gitignore aman dari kebocoran .env & SQLite lokal
  const gitignorePath = path.join(targetDir, ".gitignore");
  if (!fs.existsSync(gitignorePath)) {
    fs.writeFileSync(
      gitignorePath,
      [
        "node_modules/",
        "dist/",
        ".wrangler/",
        ".astro/",
        ".turbo/",
        ".env",
        ".dev.vars",
        "*.sqlite",
        "*.sqlite-wal",
        "*.sqlite-shm",
        "",
      ].join("\n"),
      "utf8"
    );
    createdFiles.push(".gitignore");
  }

  let gitInitialized = false;
  if (options.initGit) {
    executedCommands.push("git init");
    if (!options.dryRunCommands) {
      execFileSync("git", ["init"], { cwd: targetDir, stdio: "pipe" });
    }
    gitInitialized = true;
  }

  let cloudProvisionPrepared = false;
  if (options.autoProvisionCloud) {
    const provisionScriptPath = path.join(
      targetDir,
      "scripts/provision-cloudflare.mjs"
    );
    fs.mkdirSync(path.dirname(provisionScriptPath), { recursive: true });
    fs.writeFileSync(
      provisionScriptPath,
      [
        `#!/usr/bin/env node`,
        `// Cloudflare BYOC Resource Provisioner for ${options.projectName}`,
        `console.log("☁️ Provisioning Cloudflare D1, KV & R2 for ${options.projectName}...");`,
        `console.log("Run: npx wrangler d1 create ${options.projectName}-db");`,
        `console.log("Run: npx wrangler kv namespace create CMSMU_CACHE");`,
        `console.log("Run: npx wrangler r2 bucket create ${options.projectName}-media");`,
        "",
      ].join("\n"),
      "utf8"
    );
    createdFiles.push("scripts/provision-cloudflare.mjs");
    executedCommands.push("node scripts/provision-cloudflare.mjs");
    if (!options.dryRunCommands) {
      execFileSync(process.execPath, [provisionScriptPath], {
        cwd: targetDir,
        stdio: "pipe",
      });
    }
    cloudProvisionPrepared = true;
  }

  let depsInstalled = false;
  if (options.installDeps) {
    executedCommands.push("npm install");
    if (!options.dryRunCommands) {
      const npmBin = process.platform === "win32" ? "npm.cmd" : "npm";
      execFileSync(npmBin, ["install"], { cwd: targetDir, stdio: "pipe" });
    }
    depsInstalled = true;
  }

  return {
    ok: true,
    projectName: options.projectName,
    targetDir,
    template: options.template,
    createdFiles,
    gitInitialized,
    depsInstalled,
    cloudProvisionPrepared,
    executedCommands,
  };
}

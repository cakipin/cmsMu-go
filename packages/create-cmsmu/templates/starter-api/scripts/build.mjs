/**
 * 🏗️ starter-api Build & Static Verification Pipeline
 */

import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

const root = process.cwd();
const entryFile = path.join(root, "src/index.mjs");
const wranglerFile = path.join(root, "wrangler.jsonc");
const schemaFile = path.join(root, "schema/0001_init.sql");

if (!fs.existsSync(entryFile)) {
  throw new Error("Missing Worker entrypoint: src/index.mjs");
}
if (!fs.existsSync(wranglerFile)) {
  throw new Error("Missing Cloudflare configuration: wrangler.jsonc");
}
if (!fs.existsSync(schemaFile)) {
  throw new Error("Missing D1 SQL migration: schema/0001_init.sql");
}

// 1. Validasi sintaks ESM Worker
execFileSync(process.execPath, ["--check", entryFile], { stdio: "pipe" });

// 2. Validasi struktur wrangler.jsonc (strip comments)
const wranglerRaw = fs
  .readFileSync(wranglerFile, "utf8")
  .replace(/\/\/.*$/gm, "");
const wranglerCfg = JSON.parse(wranglerRaw);
if (!wranglerCfg.name || !Array.isArray(wranglerCfg.d1_databases)) {
  throw new Error("Invalid wrangler.jsonc: d1_databases binding required.");
}

// 3. Emit verified dist bundle
const distDir = path.join(root, "dist");
fs.mkdirSync(distDir, { recursive: true });
fs.copyFileSync(entryFile, path.join(distDir, "worker.mjs"));
fs.writeFileSync(
  path.join(distDir, "build-manifest.json"),
  JSON.stringify(
    {
      name: wranglerCfg.name,
      template: "starter-api",
      entry: "dist/worker.mjs",
      builtAt: new Date().toISOString(),
    },
    null,
    2
  ) + "\n",
  "utf8"
);

console.log(`✅ [starter-api] Built dist/worker.mjs for ${wranglerCfg.name}`);

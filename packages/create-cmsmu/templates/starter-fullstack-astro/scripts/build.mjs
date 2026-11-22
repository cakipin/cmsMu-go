/**
 * 🏗️ starter-fullstack-astro Build & Verification Pipeline
 */

import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

const root = process.cwd();
const entryFile = path.join(root, "src/index.mjs");
const astroConfig = path.join(root, "astro.config.mjs");
const astroPage = path.join(root, "src/pages/index.astro");
const wranglerFile = path.join(root, "wrangler.jsonc");

for (const reqFile of [entryFile, astroConfig, astroPage, wranglerFile]) {
  if (!fs.existsSync(reqFile)) {
    throw new Error(`Missing required file: ${path.relative(root, reqFile)}`);
  }
}

execFileSync(process.execPath, ["--check", entryFile], { stdio: "pipe" });
execFileSync(process.execPath, ["--check", astroConfig], { stdio: "pipe" });

const distDir = path.join(root, "dist");
fs.mkdirSync(distDir, { recursive: true });
fs.copyFileSync(entryFile, path.join(distDir, "_worker.js"));

console.log("✅ [starter-fullstack-astro] Built Cloudflare Pages dist/_worker.js");

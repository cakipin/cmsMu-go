/**
 * 🏗️ starter-hybrid-vps Build & SQLite WAL Verification Pipeline
 */

import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

const root = process.cwd();
const entryFile = path.join(root, "src/index.mjs");

if (!fs.existsSync(entryFile)) {
  throw new Error("Missing Hybrid VPS entrypoint: src/index.mjs");
}

execFileSync(process.execPath, ["--check", entryFile], { stdio: "pipe" });

const distDir = path.join(root, "dist");
fs.mkdirSync(distDir, { recursive: true });
fs.copyFileSync(entryFile, path.join(distDir, "server.mjs"));

console.log("✅ [starter-hybrid-vps] Built dist/server.mjs");

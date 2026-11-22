/**
 * 🏗️ starter-monorepo Workspace Build & Verification Pipeline
 */

import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

const root = process.cwd();
const targets = [
  "apps/cms-api/src/index.mjs",
  "apps/web/src/index.mjs",
  "packages/plugins/index.mjs",
];

for (const rel of targets) {
  const abs = path.join(root, rel);
  if (!fs.existsSync(abs)) {
    throw new Error(`Missing workspace entrypoint: ${rel}`);
  }
  execFileSync(process.execPath, ["--check", abs], { stdio: "pipe" });
}

const distDir = path.join(root, "dist");
fs.mkdirSync(distDir, { recursive: true });
fs.copyFileSync(
  path.join(root, "apps/cms-api/src/index.mjs"),
  path.join(distDir, "cms-api.worker.mjs")
);

console.log("✅ [starter-monorepo] Verified all workspaces and built dist/cms-api.worker.mjs");

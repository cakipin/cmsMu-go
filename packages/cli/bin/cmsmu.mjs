#!/usr/bin/env node
/**
 * ⚡ @cmsmu/cli — Node ESM Executable Wrapper (`cmsmu`)
 *
 * Menjalankan `src/bin/cmsmu.ts` pada Node.js >= 22.12 tanpa membutuhkan bundler eksternal.
 */

import { spawnSync } from "node:child_process";
import * as path from "node:path";
import * as url from "node:url";

const __dirname = path.dirname(url.fileURLToPath(import.meta.url));
const entryTs = path.resolve(__dirname, "../src/bin/cmsmu.ts");

async function main() {
  try {
    const mod = await import(url.pathToFileURL(entryTs).href);
    if (typeof mod.runCmsmuCli === "function") {
      const res = await mod.runCmsmuCli(process.argv.slice(2), process.cwd());
      if (res.output) {
        const stream = res.exitCode === 0 ? process.stdout : process.stderr;
        stream.write(res.output.endsWith("\n") ? res.output : `${res.output}\n`);
      }
      process.exitCode = res.exitCode;
    }
  } catch (err) {
    const code = err && typeof err === "object" ? err.code : "";
    if (code === "ERR_UNKNOWN_FILE_EXTENSION") {
      const child = spawnSync(
        process.execPath,
        ["--experimental-strip-types", entryTs, ...process.argv.slice(2)],
        { stdio: "inherit", cwd: process.cwd() }
      );
      process.exitCode = child.status ?? 1;
      return;
    }
    console.error(
      "❌ [@cmsmu/cli] Fatal error:",
      err instanceof Error ? err.message : String(err)
    );
    process.exitCode = 1;
  }
}

void main();

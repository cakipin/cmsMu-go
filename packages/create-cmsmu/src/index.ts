#!/usr/bin/env node
/**
 * 🚀 create-cmsmu — Official Project Scaffolder CLI
 */

import * as path from "node:path";
import * as url from "node:url";
import {
  parseCreateCmsmuArgs,
  resolveInteractiveScaffoldOptions,
  VALID_STARTER_TEMPLATES,
  type ScaffoldOptions,
  type StarterTemplateId,
} from "./prompts.ts";
import {
  scaffoldProjectFromTemplate,
  type ScaffoldExecutionResult,
} from "./templates.ts";

export { VALID_STARTER_TEMPLATES };
export type { ScaffoldOptions, StarterTemplateId, ScaffoldExecutionResult };

export function parseCliArguments(
  argv: readonly string[],
  cwd = process.cwd()
): ScaffoldOptions {
  return parseCreateCmsmuArgs(argv, cwd);
}

/**
 * API sinkron untuk pengujian E2E & pemanggilan non-interaktif (`--yes`).
 */
export function runCreateCmsmu(
  argv: readonly string[],
  cwd = process.cwd()
): ScaffoldExecutionResult {
  const options = parseCreateCmsmuArgs(argv, cwd);
  return scaffoldProjectFromTemplate(options);
}

/**
 * API asinkron untuk CLI interaktif di terminal TTY.
 */
export async function runCreateCmsmuInteractive(
  argv: readonly string[],
  cwd = process.cwd()
): Promise<ScaffoldExecutionResult> {
  const options = await resolveInteractiveScaffoldOptions(argv, cwd);
  return scaffoldProjectFromTemplate(options);
}

const isMainModule =
  Boolean(process.argv[1]) &&
  path.resolve(process.argv[1]) ===
    path.resolve(url.fileURLToPath(import.meta.url));

if (isMainModule) {
  void runCreateCmsmuInteractive(process.argv.slice(2))
    .then(res => {
      console.log(
        `✅ [create-cmsmu] Proyek "${res.projectName}" (${res.template}) berhasil dibuat di ${res.targetDir}`
      );
    })
    .catch(err => {
      console.error(
        `❌ [create-cmsmu] Gagal:`,
        err instanceof Error ? err.message : String(err)
      );
      process.exitCode = 1;
    });
}

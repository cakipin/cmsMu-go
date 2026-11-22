/**
 * 🧭 create-cmsmu — Interactive & Flag-Based Prompt Parser
 *
 * Mendukung mode interaktif di terminal maupun mode non-interaktif (`--yes`, `--template`, `--dir`)
 * untuk CI/CD dan pengujian otomatis E2E.
 */

import * as path from "node:path";
import * as readline from "node:readline/promises";

export type StarterTemplateId =
  | "starter-api"
  | "starter-fullstack-astro"
  | "starter-hybrid-vps"
  | "starter-monorepo";

export interface ScaffoldOptions {
  readonly projectName: string;
  readonly targetDir: string;
  readonly template: StarterTemplateId;
  readonly initGit: boolean;
  readonly installDeps: boolean;
  readonly autoProvisionCloud: boolean;
  readonly nonInteractive: boolean;
  readonly dryRunCommands: boolean;
}

export const VALID_STARTER_TEMPLATES: readonly StarterTemplateId[] =
  Object.freeze([
    "starter-api",
    "starter-fullstack-astro",
    "starter-hybrid-vps",
    "starter-monorepo",
  ]);

export function isValidStarterTemplate(val: string): val is StarterTemplateId {
  return (VALID_STARTER_TEMPLATES as readonly string[]).includes(val);
}

export function sanitizeProjectName(raw: string): string {
  const cleaned = raw
    .trim()
    .replace(/[^a-zA-Z0-9._-]/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .toLowerCase();
  return cleaned || "my-cmsmu-app";
}

/**
 * Mem-parsing argumen CLI (`process.argv.slice(2)`) menjadi `ScaffoldOptions`.
 */
export function parseCreateCmsmuArgs(
  argv: readonly string[],
  cwd = process.cwd()
): ScaffoldOptions {
  let projectName = "my-cmsmu-app";
  let targetDir = "";
  let template: StarterTemplateId = "starter-api";
  let initGit = false;
  let installDeps = false;
  let autoProvisionCloud = false;
  let nonInteractive = false;
  let dryRunCommands = process.env.CMSMU_SCAFFOLD_DRY_RUN === "1";

  const positional: string[] = [];

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--template" || arg === "-t") {
      const next = argv[i + 1] ?? "";
      if (!isValidStarterTemplate(next)) {
        throw new Error(
          `Template "${next}" tidak dikenal. Pilihan valid: ${VALID_STARTER_TEMPLATES.join(", ")}`
        );
      }
      template = next;
      i++;
    } else if (arg.startsWith("--template=")) {
      const val = arg.slice("--template=".length);
      if (!isValidStarterTemplate(val)) {
        throw new Error(
          `Template "${val}" tidak dikenal. Pilihan valid: ${VALID_STARTER_TEMPLATES.join(", ")}`
        );
      }
      template = val;
    } else if (arg === "--dir" || arg === "-d") {
      targetDir = argv[i + 1] ?? "";
      i++;
    } else if (arg.startsWith("--dir=")) {
      targetDir = arg.slice("--dir=".length);
    } else if (arg === "--git") {
      initGit = true;
    } else if (arg === "--install") {
      installDeps = true;
    } else if (arg === "--cloud") {
      autoProvisionCloud = true;
    } else if (arg === "--dry-run") {
      dryRunCommands = true;
    } else if (arg === "--yes" || arg === "-y") {
      nonInteractive = true;
    } else if (!arg.startsWith("-")) {
      positional.push(arg);
    }
  }

  if (positional.length > 0 && positional[0].trim()) {
    projectName = sanitizeProjectName(positional[0]);
  }

  const resolvedDir = targetDir.trim()
    ? path.resolve(cwd, targetDir.trim())
    : path.resolve(cwd, projectName);

  return {
    projectName,
    targetDir: resolvedDir,
    template,
    initGit,
    installDeps,
    autoProvisionCloud,
    nonInteractive,
    dryRunCommands,
  };
}

/**
 * Menjalankan wizard interaktif di terminal TTY bila `--yes` tidak diberikan.
 */
export async function resolveInteractiveScaffoldOptions(
  argv: readonly string[],
  cwd = process.cwd()
): Promise<ScaffoldOptions> {
  const parsed = parseCreateCmsmuArgs(argv, cwd);
  const hasExplicitTemplate = argv.some(
    a => a === "--template" || a === "-t" || a.startsWith("--template=")
  );
  const hasPositionalName = argv.some(a => !a.startsWith("-"));

  if (
    parsed.nonInteractive ||
    !process.stdin.isTTY ||
    (hasPositionalName && hasExplicitTemplate)
  ) {
    return parsed;
  }

  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  try {
    const rawName = hasPositionalName
      ? parsed.projectName
      : await rl.question(`? Nama proyek (${parsed.projectName}): `);
    const projectName = rawName.trim()
      ? sanitizeProjectName(rawName)
      : parsed.projectName;

    let template = parsed.template;
    if (!hasExplicitTemplate) {
      const rawTpl = await rl.question(
        `? Pilih template [${VALID_STARTER_TEMPLATES.join(" / ")}] (${parsed.template}): `
      );
      const cleanTpl = rawTpl.trim();
      if (cleanTpl && isValidStarterTemplate(cleanTpl)) {
        template = cleanTpl;
      }
    }

    const gitAns = parsed.initGit
      ? "y"
      : await rl.question("? Inisialisasi repositori Git? (Y/n): ");
    const initGit =
      parsed.initGit || gitAns.trim() === "" || /^y(es)?$/i.test(gitAns.trim());

    return {
      ...parsed,
      projectName,
      targetDir: path.resolve(cwd, projectName),
      template,
      initGit,
    };
  } finally {
    rl.close();
  }
}

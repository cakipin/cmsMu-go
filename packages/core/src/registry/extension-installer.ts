/**
 * 🛡️ @cmsmu/core — Extension Installer & Security Verifier (Anti-Zip Slip & SHA-256 Sandbox)
 *
 * Melindungi proses instalasi plugin/tema dari Public Extension Registry terhadap:
 * 1. Tampering Tarball (Verifikasi kriptografis SHA-256 Web Crypto + Constant-Time Compare)
 * 2. Path Traversal / Zip Slip (`../../`, `..\\`, leading `/`, null byte, Windows drive letters)
 * 3. Overwrite 20 berkas Core Engine yang terkunci di `core-lock.json`
 */

import type { ExtensionManifest, ExtensionType } from "./extension-protocol";
import {
  LOCKED_CORE_EXACT_FILES,
  isLockedCorePath,
  isReservedCoreExtensionId,
} from "./core-boundary";

export interface ArchiveValidationResult {
  readonly valid: boolean;
  readonly sanitizedPaths: readonly string[];
  readonly violations: readonly {
    readonly entry: string;
    readonly code:
      | "ERR_ZIP_SLIP_TRAVERSAL"
      | "ERR_CORE_LOCK_VIOLATION"
      | "ERR_SANDBOX_ESCAPE"
      | "ERR_FORBIDDEN_FILE_CONTENT";
    readonly message: string;
  }[];
}

export interface InstallSimulationResult {
  readonly ok: boolean;
  readonly extensionId: string;
  readonly targetDirectory: string;
  readonly verifiedChecksum: string;
  readonly extractedFiles: readonly string[];
  readonly errorCode?: string;
  readonly errorMessage?: string;
}

/**
 * Daftar berkas inti kanonik (backward-compatible export).
 * Penegakan penuh seluruh Core Engine menggunakan `isLockedCorePath()` dari `core-boundary.ts`.
 */
export const LOCKED_CORE_FILES = new Set<string>([
  ...LOCKED_CORE_EXACT_FILES,
  "apps/cms-api/src/core/hooks.ts",
  "apps/cms-api/src/middleware/auth.ts",
  "apps/cms-api/src/middleware/rbac.ts",
  "apps/cms-api/src/modules/ai/ai.router.ts",
  "apps/cms-api/src/modules/webhooks/webhooks.router.ts",
  "apps/cms-api/src/modules/admin/init.ts",
  "apps/cms-api/src/modules/admin/session-guard.ts",
  "apps/cms-api/src/modules/admin/ui/core-client.ts",
  "apps/cms-api/src/modules/admin/ui/view.ts",
  "apps/cms-api/src/modules/admin/ui/blocks/cms.logic.ts",
  "apps/cms-api/src/modules/admin/ui/blocks/logic/core.logic.ts",
  "apps/cms-api/src/modules/admin/ui/blocks/sidebar.ts",
  "apps/cms-api/src/modules/admin/ui/blocks/custom-editor.ts",
  "apps/cms-api/src/modules/admin/ui/blocks/editor.page.ts",
  "apps/cms-api/src/modules/admin/ui/blocks/editor/editor-form.ts",
  "apps/cms-api/src/modules/admin/ui/blocks/editor/editor-autosave.ts",
  "apps/cms-api/src/modules/admin/ui/blocks/editor/custom-editor/custom-editor.cleaner.ts",
  "apps/cms-api/src/modules/admin/ui/blocks/editor/custom-editor/custom-editor.logic.ts",
  "apps/cms-api/src/modules/admin/ui/blocks/editor/custom-editor/custom-editor.styles.ts",
  "apps/cms-api/src/modules/admin/ui/blocks/editor/custom-editor/custom-editor.template.ts",
  "packages/db/src/schema.ts",
]);

function constantTimeCompare(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

/**
 * Menghitung digest `sha256-<hex>` untuk payload tarball biner.
 */
export async function computeTarballSha256(
  bytes: Uint8Array | ArrayBuffer
): Promise<string> {
  const view =
    bytes instanceof Uint8Array
      ? Uint8Array.from(bytes)
      : new Uint8Array(bytes);
  const digest = await crypto.subtle.digest("SHA-256", view);
  const hex = Array.from(new Uint8Array(digest))
    .map(b => b.toString(16).padStart(2, "0"))
    .join("");
  return `sha256-${hex}`;
}

/**
 * Memverifikasi checksum SHA-256 tarball sebelum ekstraksi dilakukan.
 */
export async function verifyTarballChecksum(
  bytes: Uint8Array | ArrayBuffer,
  expectedChecksum: string
): Promise<boolean> {
  if (!expectedChecksum || typeof expectedChecksum !== "string") return false;
  const computed = await computeTarballSha256(bytes);
  return constantTimeCompare(computed, expectedChecksum.trim().toLowerCase());
}

/**
 * Memvalidasi daftar entry path di dalam tarball terhadap serangan Zip Slip / Path Traversal
 * serta memastikan seluruh file terkunci di dalam direktori sandbox `src/plugins/<id>/` atau `src/themes/<id>/`.
 */
export function validateArchiveEntries(
  entryPaths: readonly string[],
  extensionType: ExtensionType,
  extensionId: string
): ArchiveValidationResult {
  const violations: {
    entry: string;
    code:
      | "ERR_ZIP_SLIP_TRAVERSAL"
      | "ERR_CORE_LOCK_VIOLATION"
      | "ERR_SANDBOX_ESCAPE"
      | "ERR_FORBIDDEN_FILE_CONTENT";
    message: string;
  }[] = [];
  const sanitizedPaths: string[] = [];

  if (isReservedCoreExtensionId(extensionType, extensionId)) {
    violations.push({
      entry: extensionId,
      code: "ERR_CORE_LOCK_VIOLATION",
      message: `ID ekstensi "${extensionId}" dicadangkan untuk Core Platform cmsMu yang terkunci dan tidak boleh ditimpa.`,
    });
    return {
      valid: false,
      sanitizedPaths,
      violations,
    };
  }

  const sandboxPrefix =
    extensionType === "plugin"
      ? `apps/cms-api/src/plugins/${extensionId}/`
      : `apps/cms-api/src/themes/${extensionId}/`;

  for (const rawEntry of entryPaths) {
    const entry = String(rawEntry ?? "");

    // 1. Cek karakter berbahaya, null-byte, leading slash, Windows drive, atau '..'
    if (
      !entry ||
      entry.includes("\0") ||
      entry.startsWith("/") ||
      entry.startsWith("\\") ||
      /^[a-zA-Z]:/.test(entry) ||
      entry.includes("..")
    ) {
      violations.push({
        entry,
        code: "ERR_ZIP_SLIP_TRAVERSAL",
        message: `Path traversal (Zip Slip) terdeteksi pada entry "${entry}".`,
      });
      continue;
    }

    const normalized = entry.replace(/\\/g, "/").replace(/^\.\//, "");
    const segments = normalized.split("/");
    if (segments.some(seg => seg === ".." || seg === "." || seg.length === 0)) {
      violations.push({
        entry,
        code: "ERR_ZIP_SLIP_TRAVERSAL",
        message: `Segmen path tidak valid pada entry "${entry}".`,
      });
      continue;
    }

    // 2. Cek apakah entry mencoba menargetkan berkas Core Engine mana pun di Zona A (`core-lock.json` v2)
    if (isLockedCorePath(normalized) || LOCKED_CORE_FILES.has(normalized)) {
      violations.push({
        entry,
        code: "ERR_CORE_LOCK_VIOLATION",
        message: `Entry "${entry}" mencoba menimpa berkas Core Engine yang terkunci di core-lock.json.`,
      });
      continue;
    }

    // 3. Resolusi ke dalam sandbox direktori ekstensi
    const resolvedTarget = normalized.startsWith(sandboxPrefix)
      ? normalized
      : `${sandboxPrefix}${normalized}`;

    if (
      isLockedCorePath(resolvedTarget) ||
      LOCKED_CORE_FILES.has(resolvedTarget)
    ) {
      violations.push({
        entry,
        code: "ERR_CORE_LOCK_VIOLATION",
        message: `Target "${resolvedTarget}" melanggar proteksi core-lock.json.`,
      });
      continue;
    }

    if (!resolvedTarget.startsWith(sandboxPrefix)) {
      violations.push({
        entry,
        code: "ERR_SANDBOX_ESCAPE",
        message: `Entry "${entry}" keluar dari direktori sandbox "${sandboxPrefix}".`,
      });
      continue;
    }

    sanitizedPaths.push(resolvedTarget);
  }

  return {
    valid: violations.length === 0,
    sanitizedPaths,
    violations,
  };
}

/**
 * Menjalankan verifikasi menyeluruh instalasi ekstensi (Manifest + Checksum SHA-256 + Anti-Zip Slip Sandbox).
 */
export async function verifyAndPrepareExtensionInstall(params: {
  manifest: ExtensionManifest;
  tarballBytes: Uint8Array | ArrayBuffer;
  archiveEntries: readonly string[];
}): Promise<InstallSimulationResult> {
  const { manifest, tarballBytes, archiveEntries } = params;
  const targetDirectory =
    manifest.type === "plugin"
      ? `apps/cms-api/src/plugins/${manifest.id}`
      : `apps/cms-api/src/themes/${manifest.id}`;

  // 1. Verifikasi Checksum SHA-256
  const checksumOk = await verifyTarballChecksum(
    tarballBytes,
    manifest.checksum
  );
  if (!checksumOk) {
    return {
      ok: false,
      extensionId: manifest.id,
      targetDirectory,
      verifiedChecksum: manifest.checksum,
      extractedFiles: [],
      errorCode: "ERR_TARBALL_CHECKSUM_MISMATCH",
      errorMessage:
        "Integritas paket gagal: Hash SHA-256 tarball tidak cocok dengan manifest.",
    };
  }

  // 2. Verifikasi Path Traversal (Zip Slip) & Core Lock Sandbox
  const archiveCheck = validateArchiveEntries(
    archiveEntries,
    manifest.type,
    manifest.id
  );
  if (!archiveCheck.valid) {
    const firstViolation = archiveCheck.violations[0];
    return {
      ok: false,
      extensionId: manifest.id,
      targetDirectory,
      verifiedChecksum: manifest.checksum,
      extractedFiles: [],
      errorCode: firstViolation.code,
      errorMessage: firstViolation.message,
    };
  }

  return {
    ok: true,
    extensionId: manifest.id,
    targetDirectory,
    verifiedChecksum: manifest.checksum,
    extractedFiles: archiveCheck.sanitizedPaths,
  };
}

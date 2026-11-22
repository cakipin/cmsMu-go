/**
 * 📦 @cmsmu/core — Public Extension Registry Protocol & Manifest Validator
 *
 * Memvalidasi manifest `extension.json` secara ketat (tanpa `any`),
 * memverifikasi kompatibilitas semver `cmsmu_version`, dan membatasi izin (`permissions`).
 */

import {
  LOCKED_CORE_EXACT_FILES,
  LOCKED_CORE_PREFIXES,
  isLockedCorePath,
} from "./core-boundary";

export type ExtensionType = "plugin" | "theme";

export interface ExtensionManifest {
  readonly id: string;
  readonly name: string;
  readonly version: string;
  readonly type: ExtensionType;
  readonly cmsmu_version: string;
  readonly author: string;
  readonly description?: string;
  readonly permissions: readonly string[];
  readonly checksum: string;
  readonly tarball_url: string;
  readonly files?: readonly string[];
}

export interface ExtensionCatalogResponse {
  readonly version: "1.0";
  readonly updated_at: string;
  readonly extensions: readonly ExtensionManifest[];
}

export interface ExtensionValidationIssue {
  path: string;
  code: string;
  message: string;
}

export type ExtensionValidationResult<T> =
  | { success: true; data: T }
  | {
      success: false;
      error: {
        message: string;
        issues: ExtensionValidationIssue[];
      };
    };

const EXTENSION_ID_REGEX = /^[a-z][a-z0-9-]{2,48}$/;
const SEMVER_REGEX = /^\d+\.\d+\.\d+(-[a-zA-Z0-9.-]+)?$/;
const SEMVER_RANGE_REGEX = /^(>=|\^|~)?\d+\.\d+\.\d+$/;
const SHA256_CHECKSUM_REGEX = /^sha256-[a-f0-9]{64}$/i;
const PERMISSION_REGEX =
  /^(db:col_[a-z0-9_]+|network:[a-z0-9.-]+|hooks:[a-z0-9:_-]+|storage:r2|cache:kv)$/;

/**
 * Daftar referensi Core Engine yang terkunci penuh di `core-lock.json` v2 —
 * Ekstensi DILARANG KERAS mendeklarasikan atau menyentuh path di Zona A (`isLockedCorePath`).
 */
export const LOCKED_CORE_PATHS = new Set<string>([
  ...LOCKED_CORE_EXACT_FILES,
  ...LOCKED_CORE_PREFIXES,
  "packages/db/src/schema.ts",
  "apps/cms-api/src/middleware/auth.ts",
  "apps/cms-api/src/core/hooks.ts",
  "apps/cms-api/src/modules/admin/ui/view.ts",
  "apps/cms-api/src/modules/admin/ui/blocks/sidebar.ts",
  "apps/cms-api/src/modules/admin/ui/blocks/cms.logic.ts",
]);

function parseSemverTuple(ver: string): [number, number, number] | null {
  const clean = ver.replace(/^(>=|\^|~)/, "").split("-")[0];
  const parts = clean.split(".");
  if (parts.length !== 3) return null;
  const nums = parts.map(p => Number(p));
  if (nums.some(n => !Number.isInteger(n) || n < 0)) return null;
  return [nums[0], nums[1], nums[2]];
}

/**
 * Mengecek apakah versi kernel `currentCoreVersion` memenuhi syarat `requiredRange` (contoh: `>=0.2.0`).
 */
export function isCmsmuVersionCompatible(
  currentCoreVersion: string,
  requiredRange: string
): boolean {
  const cur = parseSemverTuple(currentCoreVersion);
  const req = parseSemverTuple(requiredRange);
  if (!cur || !req) return false;

  for (let i = 0; i < 3; i++) {
    if (cur[i] > req[i]) return true;
    if (cur[i] < req[i]) return false;
  }
  return true;
}

/**
 * Memvalidasi objek manifest `extension.json` secara ketat.
 */
export function validateExtensionManifest(
  raw: unknown
): ExtensionValidationResult<ExtensionManifest> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return {
      success: false,
      error: {
        message: "Manifest harus berupa JSON object.",
        issues: [
          {
            path: "",
            code: "ERR_MANIFEST_NOT_OBJECT",
            message: "Manifest harus berupa JSON object.",
          },
        ],
      },
    };
  }

  const obj = raw as Record<string, unknown>;
  const issues: ExtensionValidationIssue[] = [];

  const id = typeof obj.id === "string" ? obj.id.trim() : "";
  if (!EXTENSION_ID_REGEX.test(id)) {
    issues.push({
      path: "id",
      code: "ERR_INVALID_EXTENSION_ID",
      message: "Field 'id' wajib memenuhi pola ^[a-z][a-z0-9-]{2,48}$.",
    });
  }

  const name = typeof obj.name === "string" ? obj.name.trim() : "";
  if (name.length < 3 || name.length > 100) {
    issues.push({
      path: "name",
      code: "ERR_INVALID_EXTENSION_NAME",
      message: "Field 'name' wajib berisi 3 hingga 100 karakter.",
    });
  }

  const version = typeof obj.version === "string" ? obj.version.trim() : "";
  if (!SEMVER_REGEX.test(version)) {
    issues.push({
      path: "version",
      code: "ERR_INVALID_SEMVER",
      message: "Field 'version' wajib berformat SemVer (contoh: 1.0.0).",
    });
  }

  const type = obj.type;
  if (type !== "plugin" && type !== "theme") {
    issues.push({
      path: "type",
      code: "ERR_INVALID_EXTENSION_TYPE",
      message: "Field 'type' wajib bernilai 'plugin' atau 'theme'.",
    });
  }

  const cmsmuVersion =
    typeof obj.cmsmu_version === "string" ? obj.cmsmu_version.trim() : "";
  if (!SEMVER_RANGE_REGEX.test(cmsmuVersion)) {
    issues.push({
      path: "cmsmu_version",
      code: "ERR_INVALID_CMSMU_VERSION",
      message:
        "Field 'cmsmu_version' wajib berformat range SemVer (contoh: >=0.2.0).",
    });
  }

  const author = typeof obj.author === "string" ? obj.author.trim() : "";
  if (!author) {
    issues.push({
      path: "author",
      code: "ERR_MISSING_AUTHOR",
      message: "Field 'author' wajib diisi.",
    });
  }

  const permissions: string[] = [];
  if (!Array.isArray(obj.permissions)) {
    issues.push({
      path: "permissions",
      code: "ERR_INVALID_PERMISSIONS",
      message: "Field 'permissions' wajib berupa array string.",
    });
  } else {
    for (const p of obj.permissions) {
      if (typeof p !== "string" || !PERMISSION_REGEX.test(p)) {
        issues.push({
          path: "permissions",
          code: "ERR_UNSAFE_PERMISSION_SCOPE",
          message: `Permission "${String(p)}" tidak diizinkan oleh sandbox keamanan CMSMu.`,
        });
      } else {
        permissions.push(p);
      }
    }
  }

  const checksum = typeof obj.checksum === "string" ? obj.checksum.trim() : "";
  if (!SHA256_CHECKSUM_REGEX.test(checksum)) {
    issues.push({
      path: "checksum",
      code: "ERR_INVALID_CHECKSUM_FORMAT",
      message:
        "Field 'checksum' wajib berformat 'sha256-<64_hex_chars>'.",
    });
  }

  const tarballUrl =
    typeof obj.tarball_url === "string" ? obj.tarball_url.trim() : "";
  try {
    const parsedUrl = new URL(tarballUrl);
    if (parsedUrl.protocol !== "https:") {
      issues.push({
        path: "tarball_url",
        code: "ERR_INSECURE_TARBALL_URL",
        message: "Field 'tarball_url' wajib menggunakan protokol HTTPS.",
      });
    }
  } catch {
    issues.push({
      path: "tarball_url",
      code: "ERR_INVALID_TARBALL_URL",
      message: "Field 'tarball_url' harus berupa URL HTTPS yang valid.",
    });
  }

  const files: string[] = [];
  if (obj.files !== undefined) {
    if (!Array.isArray(obj.files)) {
      issues.push({
        path: "files",
        code: "ERR_INVALID_FILES_LIST",
        message: "Field 'files' harus berupa array string path.",
      });
    } else {
      for (const f of obj.files) {
        const fStr = String(f).replace(/\\/g, "/").replace(/^\/+/, "");
        if (isLockedCorePath(fStr) || LOCKED_CORE_PATHS.has(fStr)) {
          issues.push({
            path: "files",
            code: "ERR_CORE_LOCK_VIOLATION",
            message: `Ekstensi dilarang keras memodifikasi berkas inti terkunci "${fStr}".`,
          });
        } else {
          files.push(fStr);
        }
      }
    }
  }

  if (issues.length > 0) {
    return {
      success: false,
      error: {
        message: issues.map(i => i.message).join(" "),
        issues,
      },
    };
  }

  return {
    success: true,
    data: Object.freeze({
      id,
      name,
      version,
      type: type as ExtensionType,
      cmsmu_version: cmsmuVersion,
      author,
      description:
        typeof obj.description === "string" ? obj.description.trim() : "",
      permissions: Object.freeze(permissions),
      checksum: checksum.toLowerCase(),
      tarball_url: tarballUrl,
      ...(files.length > 0 ? { files: Object.freeze(files) } : {}),
    }),
  };
}

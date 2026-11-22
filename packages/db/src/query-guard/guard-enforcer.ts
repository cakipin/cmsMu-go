/**
 * 🛡️ CMSMU ZERO-OVERQUOTA QUERY GUARD ENFORCER
 * Mencegah kueri berisiko Full Table Scan (tanpa LIMIT, LIKE '%...', live COUNT(*))
 * serta memblokir kebocoran mutasi telemetri ke Cloudflare D1.
 * Otoritas: @db-architect
 */

export function isTelemetryMutation(sqlQuery: string): boolean {
  if (!sqlQuery || typeof sqlQuery !== "string") return false;
  const sql = sqlQuery.toLowerCase();

  const isViewCounter =
    /set\s+[`"]?views[`"]?\s*=\s*(?:[`"]?\w+[`"]?\.|)?[`"]?views[`"]?\s*\+\s*1/i.test(
      sql
    );
  const isDailyStats =
    /\bdaily_stats\b/i.test(sql) &&
    (sql.includes("insert") || sql.includes("update") || sql.includes("delete"));
  const isVisitors =
    /\bvisitors\b/i.test(sql) &&
    (sql.includes("insert") || sql.includes("update") || sql.includes("delete"));

  return isViewCounter || isDailyStats || isVisitors;
}

export type QueryGuardMode = "strict" | "warn";

export type QueryGuardViolationCode =
  | "D1_TELEMETRY_MUTATION"
  | "LEADING_WILDCARD_LIKE"
  | "LIVE_PUBLIC_COUNT"
  | "UNBOUNDED_PUBLIC_SELECT";

export interface QueryGuardViolation {
  code: QueryGuardViolationCode;
  message: string;
}

export interface QueryGuardOptions {
  /**
   * "strict" (dev/staging): melempar QueryGuardError (ERR_QUERY_GUARD_OVERQUOTA_RISK)
   * "warn" (production): mencatat peringatan tanpa menghentikan eksekusi
   * @default "strict"
   */
  mode?: QueryGuardMode;
  /**
   * Apakah kueri dieksekusi pada rute publik (pembacaan trafik tinggi).
   * @default true
   */
  isPublicContext?: boolean;
  /**
   * Izinkan SELECT tanpa klausa LIMIT untuk keperluan migrasi/job internal.
   * Wajib disertai `reason` yang tidak kosong.
   * @default false
   */
  allowUnbounded?: boolean;
  /**
   * Alasan eksplisit mengapa kueri diizinkan berjalan tanpa LIMIT.
   */
  reason?: string;
  /**
   * Custom logger opsional untuk mode "warn" (memudahkan unit test tanpa efek samping).
   */
  logger?: (message: string, violations: QueryGuardViolation[]) => void;
}

export interface QueryGuardVerdict {
  safe: boolean;
  sql: string;
  violations: QueryGuardViolation[];
}

export class QueryGuardError extends Error {
  public readonly code = "ERR_QUERY_GUARD_OVERQUOTA_RISK" as const;
  public readonly violations: QueryGuardViolation[];
  public readonly sql: string;

  constructor(message: string, sql: string, violations: QueryGuardViolation[]) {
    super(message);
    this.name = "QueryGuardError";
    this.sql = sql;
    this.violations = violations;
  }
}

/**
 * Normalisasi komentar dan literal string agar deteksi pola SQL akurat dan bebas false-positive.
 */
function stripComments(sql: string): string {
  return sql
    .replace(/--.*$/gm, " ")
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .trim();
}

/**
 * Memeriksa apakah kueri SQL aman untuk dieksekusi terhadap Cloudflare D1.
 * Fungsi murni (pure function) tanpa operasi I/O.
 */
export function assertSafeQuery(
  rawSql: string,
  options: QueryGuardOptions = {}
): QueryGuardVerdict {
  const mode: QueryGuardMode = options.mode ?? "strict";
  const isPublicContext = options.isPublicContext ?? true;
  const allowUnbounded =
    options.allowUnbounded === true &&
    typeof options.reason === "string" &&
    options.reason.trim().length > 0;

  if (typeof rawSql !== "string" || rawSql.trim().length === 0) {
    return { safe: true, sql: "", violations: [] };
  }

  const cleanedSql = stripComments(rawSql);
  const violations: QueryGuardViolation[] = [];

  // 1. Cek Mutasi Telemetri ke D1 (Berlaku di SEMUA konteks — ERR-012)
  if (isTelemetryMutation(cleanedSql)) {
    violations.push({
      code: "D1_TELEMETRY_MUTATION",
      message:
        "Mutasi telemetri (views + 1, daily_stats, visitors) dilarang keras ditulis ke Cloudflare D1 (ERR-012).",
    });
  }

  // 2. Cek Leading-Wildcard LIKE '%...' (Memicu Full Table Scan — ERR-001)
  // Mendeteksi LIKE '%...' atau LIKE "%..." atau LIKE '%' || ...
  const hasLeadingWildcardLike =
    /\blike\s+(?:['"`]%|\?\s*\/\*\s*leading_wildcard)/i.test(cleanedSql);
  if (hasLeadingWildcardLike) {
    violations.push({
      code: "LEADING_WILDCARD_LIKE",
      message:
        "Pencarian LIKE dengan awalan wildcard ('%...') memicu Full Table Scan pada D1 dan dilarang.",
    });
  }

  // 3. Cek Live COUNT(*) atau SUM(views) pada Konteks Publik
  if (isPublicContext) {
    const isSelectQuery = /^\s*(?:with\b[\s\S]+?\bselect\b|select\b)/i.test(
      cleanedSql
    );

    if (isSelectQuery) {
      const hasLiveCountOrSumViews =
        /\bcount\s*\(\s*(?:\*|1|distinct\b|\w+(?:\.\w+)?)\s*\)/i.test(
          cleanedSql
        ) || /\bsum\s*\(\s*[`"]?(?:\w+\.)?[`"]?views[`"]?\s*\)/i.test(cleanedSql);

      if (hasLiveCountOrSumViews) {
        violations.push({
          code: "LIVE_PUBLIC_COUNT",
          message:
            "Kalkulasi COUNT(*) atau SUM(views) secara live di rute publik dilarang. Gunakan Lookahead Pagination (LIMIT N+1) atau nilai agregat ter-cache.",
        });
      }

      // 4. Cek SELECT Publik Tanpa Klausa LIMIT
      const hasLimitClause = /\blimit\s+(?:\d+|\?|:\w+|\$\d+)/i.test(cleanedSql);
      const isPragmaOrMeta = /^\s*select\s+(?:1|sqlite_version\(\))\s*;?\s*$/i.test(
        cleanedSql
      );

      if (!hasLimitClause && !isPragmaOrMeta && !allowUnbounded) {
        violations.push({
          code: "UNBOUNDED_PUBLIC_SELECT",
          message:
            "Kueri SELECT publik wajib menyertakan klausa LIMIT untuk mencegah pembacaan baris tak terbatas.",
        });
      }
    }
  }

  if (violations.length === 0) {
    return { safe: true, sql: rawSql, violations: [] };
  }

  const summaryMessage = `[ERR_QUERY_GUARD_OVERQUOTA_RISK] Ditemukan ${violations.length} pelanggaran Query Guard: ${violations
    .map(v => `${v.code} (${v.message})`)
    .join("; ")}`;

  if (mode === "strict") {
    throw new QueryGuardError(summaryMessage, rawSql, violations);
  }

  if (typeof options.logger === "function") {
    options.logger(summaryMessage, violations);
  } else {
    // eslint-disable-next-line no-console
    console.warn(summaryMessage);
  }

  return {
    safe: false,
    sql: rawSql,
    violations,
  };
}

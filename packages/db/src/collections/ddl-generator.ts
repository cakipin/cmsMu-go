export type DdlCollectionFieldType =
  | "text"
  | "textarea"
  | "richtext"
  | "integer"
  | "number"
  | "boolean"
  | "date"
  | "datetime"
  | "select"
  | "media"
  | "relation";

export interface DdlCollectionFieldDef {
  type: DdlCollectionFieldType;
  label?: string;
  required?: boolean;
  default?: string | number | boolean | null;
  min?: number;
  max?: number;
  options?: string[];
  to?: string;
}

export interface DdlCollectionDefinition {
  readonly name: string;
  readonly tableName: string;
  readonly fields: Record<string, DdlCollectionFieldDef>;
  readonly indexes: string[][];
}

const SAFE_TABLE_REGEX = /^col_[a-z][a-z0-9_]{1,40}$/;
const SAFE_COLUMN_REGEX = /^[a-z][a-z0-9_]{1,40}$/;

export interface GeneratedCollectionDdl {
  tableName: string;
  createTableSql: string;
  createIndexSqls: string[];
  alterColumnSqls: string[];
  allStatements: string[];
  schemaHash: string;
}

function assertSafeTableName(tableName: string): void {
  if (!SAFE_TABLE_REGEX.test(tableName)) {
    throw new Error(
      `[ERR_DDL_UNSAFE_TABLE] Unsafe or invalid collection table name "${tableName}".`
    );
  }
}

function assertSafeColumnName(columnName: string): void {
  if (!SAFE_COLUMN_REGEX.test(columnName)) {
    throw new Error(
      `[ERR_DDL_UNSAFE_COLUMN] Unsafe or invalid column identifier "${columnName}".`
    );
  }
}

function mapFieldSqlType(type: DdlCollectionFieldType): "TEXT" | "INTEGER" | "REAL" {
  switch (type) {
    case "integer":
    case "boolean":
    case "relation":
      return "INTEGER";
    case "number":
      return "REAL";
    case "text":
    case "textarea":
    case "richtext":
    case "date":
    case "datetime":
    case "select":
    case "media":
    default:
      return "TEXT";
  }
}

function formatSqlDefaultValue(
  type: DdlCollectionFieldType,
  defaultVal: string | number | boolean | null | undefined
): string {
  if (defaultVal === undefined || defaultVal === null) return "";

  if (type === "boolean") {
    return ` DEFAULT ${defaultVal === true || defaultVal === 1 || defaultVal === "1" ? 1 : 0}`;
  }
  if (type === "integer" || type === "number" || type === "relation") {
    const num = Number(defaultVal);
    if (Number.isFinite(num)) {
      return ` DEFAULT ${num}`;
    }
    return "";
  }

  const escaped = String(defaultVal).replace(/'/g, "''");
  return ` DEFAULT '${escaped}'`;
}

function buildColumnDefinition(
  fieldName: string,
  fieldDef: DdlCollectionFieldDef,
  forAlterTable = false
): string {
  assertSafeColumnName(fieldName);
  const sqlType = mapFieldSqlType(fieldDef.type);
  const defaultClause = formatSqlDefaultValue(fieldDef.type, fieldDef.default);

  // Pada ALTER TABLE ADD COLUMN di SQLite, kolom NOT NULL wajib memiliki DEFAULT
  let notNullClause = "";
  if (fieldDef.required) {
    if (!forAlterTable || defaultClause !== "") {
      notNullClause = " NOT NULL";
    } else {
      const fallbackDefault =
        sqlType === "INTEGER" || sqlType === "REAL"
          ? " DEFAULT 0"
          : " DEFAULT ''";
      return `${fieldName} ${sqlType} NOT NULL${fallbackDefault}`;
    }
  }

  return `${fieldName} ${sqlType}${notNullClause}${defaultClause}`;
}

/**
 * Menghasilkan hash FNV-1a 32-bit deterministik dari seluruh statement DDL skema koleksi.
 */
function computeDeterministicHash(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

/**
 * Menghasilkan DDL SQLite/D1 yang deterministik, idempoten, dan additive-only
 * dari CollectionDefinition yang telah tervalidasi.
 */
export function generateCollectionDdl(
  collection: DdlCollectionDefinition,
  existingColumns?: string[]
): GeneratedCollectionDdl {
  if (!collection || typeof collection !== "object") {
    throw new Error("[ERR_DDL_INVALID_DEF] Invalid collection definition.");
  }

  const tableName = collection.tableName;
  assertSafeTableName(tableName);

  const sortedFieldEntries = Object.entries(collection.fields);
  const columnDefs: string[] = ["id INTEGER PRIMARY KEY AUTOINCREMENT"];

  for (const [fieldName, fieldDef] of sortedFieldEntries) {
    columnDefs.push(buildColumnDefinition(fieldName, fieldDef, false));
  }

  columnDefs.push("created_by INTEGER");
  columnDefs.push("created_at TEXT NOT NULL");
  columnDefs.push("updated_at TEXT NOT NULL");
  columnDefs.push("deleted_at TEXT");

  const createTableSql = `CREATE TABLE IF NOT EXISTS ${tableName} (${columnDefs.join(", ")});`;

  const createIndexSqls: string[] = [
    `CREATE INDEX IF NOT EXISTS idx_${tableName}_active_id ON ${tableName}(deleted_at, id DESC);`,
  ];

  for (const idxCols of collection.indexes) {
    for (const col of idxCols) {
      assertSafeColumnName(col);
    }
    const idxName = `idx_${tableName}_${idxCols.join("_")}`;
    // Sertakan deleted_at di awal atau akhir composite index agar query aktif tetap memanfaatkan index
    const colsWithSoftDelete = idxCols.includes("deleted_at")
      ? idxCols
      : ["deleted_at", ...idxCols];
    createIndexSqls.push(
      `CREATE INDEX IF NOT EXISTS ${idxName} ON ${tableName}(${colsWithSoftDelete.join(", ")});`
    );
  }

  const alterColumnSqls: string[] = [];
  if (Array.isArray(existingColumns) && existingColumns.length > 0) {
    const existingSet = new Set(existingColumns.map(c => c.toLowerCase()));
    for (const [fieldName, fieldDef] of sortedFieldEntries) {
      if (!existingSet.has(fieldName.toLowerCase())) {
        const colSpec = buildColumnDefinition(fieldName, fieldDef, true);
        alterColumnSqls.push(
          `ALTER TABLE ${tableName} ADD COLUMN ${colSpec};`
        );
      }
    }
  }

  const canonicalStatements = [createTableSql, ...createIndexSqls];
  const schemaHash = computeDeterministicHash(canonicalStatements.join("\n"));

  return {
    tableName,
    createTableSql,
    createIndexSqls,
    alterColumnSqls,
    allStatements: [createTableSql, ...alterColumnSqls, ...createIndexSqls],
    schemaHash,
  };
}

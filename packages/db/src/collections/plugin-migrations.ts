import type { D1Database } from "@cloudflare/workers-types";
import type { DdlCollectionDefinition, GeneratedCollectionDdl } from "./ddl-generator";

/**
 * Memo per-isolate & per-DB instance agar skema koleksi tidak pernah dieksekusi ulang.
 * Key: `${collectionName}:${schemaHash}`
 */
const isolateDbState = new WeakMap<
  object,
  { trackingTableEnsured: boolean; migratedSet: Set<string> }
>();
const fallbackMigratedSet = new Set<string>();
let fallbackTrackingEnsured = false;

export const CREATE_PLUGIN_MIGRATIONS_TABLE_SQL = `
CREATE TABLE IF NOT EXISTS _plugin_migrations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  collection_name TEXT NOT NULL UNIQUE,
  schema_hash TEXT NOT NULL,
  applied_at TEXT NOT NULL
);
`.trim();

let memoGeneration = 0;

/**
 * Mereset cache memo migrasi di memori isolate (khusus pengujian unit/E2E).
 */
export function resetPluginMigrationsMemo(): void {
  memoGeneration++;
  fallbackMigratedSet.clear();
  fallbackTrackingEnsured = false;
}

function getDbMigrationState(db: D1Database): {
  gen: number;
  trackingTableEnsured: boolean;
  migratedSet: Set<string>;
} {
  if (db && typeof db === "object") {
    let state = isolateDbState.get(db) as
      | { gen: number; trackingTableEnsured: boolean; migratedSet: Set<string> }
      | undefined;
    if (!state || state.gen !== memoGeneration) {
      state = {
        gen: memoGeneration,
        trackingTableEnsured: false,
        migratedSet: new Set<string>(),
      };
      isolateDbState.set(db, state);
    }
    return state;
  }
  return {
    gen: memoGeneration,
    get trackingTableEnsured() {
      return fallbackTrackingEnsured;
    },
    set trackingTableEnsured(v: boolean) {
      fallbackTrackingEnsured = v;
    },
    migratedSet: fallbackMigratedSet,
  };
}

function inlineGenerateDdl(
  collection: DdlCollectionDefinition,
  existingColumns?: string[]
): GeneratedCollectionDdl {
  const tableName = collection.tableName;
  if (!/^col_[a-z][a-z0-9_]{1,40}$/.test(tableName)) {
    throw new Error(`[ERR_DDL_UNSAFE_TABLE] Unsafe table name "${tableName}".`);
  }

  const sortedFieldEntries = Object.entries(collection.fields);
  const columnDefs: string[] = ["id INTEGER PRIMARY KEY AUTOINCREMENT"];

  const buildCol = (fieldName: string, fieldDef: any, forAlter = false) => {
    if (!/^[a-z][a-z0-9_]{1,40}$/.test(fieldName)) {
      throw new Error(`[ERR_DDL_UNSAFE_COLUMN] Unsafe column "${fieldName}".`);
    }
    const sqlType =
      fieldDef.type === "integer" ||
      fieldDef.type === "boolean" ||
      fieldDef.type === "relation"
        ? "INTEGER"
        : fieldDef.type === "number"
          ? "REAL"
          : "TEXT";

    let defaultClause = "";
    if (fieldDef.default !== undefined && fieldDef.default !== null) {
      if (fieldDef.type === "boolean") {
        defaultClause = ` DEFAULT ${fieldDef.default === true || fieldDef.default === 1 || fieldDef.default === "1" ? 1 : 0}`;
      } else if (
        fieldDef.type === "integer" ||
        fieldDef.type === "number" ||
        fieldDef.type === "relation"
      ) {
        const num = Number(fieldDef.default);
        if (Number.isFinite(num)) defaultClause = ` DEFAULT ${num}`;
      } else {
        defaultClause = ` DEFAULT '${String(fieldDef.default).replace(/'/g, "''")}'`;
      }
    }

    if (fieldDef.required) {
      if (!forAlter || defaultClause !== "") {
        return `${fieldName} ${sqlType} NOT NULL${defaultClause}`;
      }
      const fallback =
        sqlType === "INTEGER" || sqlType === "REAL"
          ? " DEFAULT 0"
          : " DEFAULT ''";
      return `${fieldName} ${sqlType} NOT NULL${fallback}`;
    }
    return `${fieldName} ${sqlType}${defaultClause}`;
  };

  for (const [fieldName, fieldDef] of sortedFieldEntries) {
    columnDefs.push(buildCol(fieldName, fieldDef, false));
  }
  columnDefs.push(
    "created_by INTEGER",
    "created_at TEXT NOT NULL",
    "updated_at TEXT NOT NULL",
    "deleted_at TEXT"
  );

  const createTableSql = `CREATE TABLE IF NOT EXISTS ${tableName} (${columnDefs.join(", ")});`;
  const createIndexSqls: string[] = [
    `CREATE INDEX IF NOT EXISTS idx_${tableName}_active_id ON ${tableName}(deleted_at, id DESC);`,
  ];

  for (const idxCols of collection.indexes) {
    const idxName = `idx_${tableName}_${idxCols.join("_")}`;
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
        alterColumnSqls.push(
          `ALTER TABLE ${tableName} ADD COLUMN ${buildCol(fieldName, fieldDef, true)};`
        );
      }
    }
  }

  const canonical = [createTableSql, ...createIndexSqls].join("\n");
  let hash = 0x811c9dc5;
  for (let i = 0; i < canonical.length; i++) {
    hash ^= canonical.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  const schemaHash = (hash >>> 0).toString(16).padStart(8, "0");

  return {
    tableName,
    createTableSql,
    createIndexSqls,
    alterColumnSqls,
    allStatements: [createTableSql, ...alterColumnSqls, ...createIndexSqls],
    schemaHash,
  };
}

async function getExistingTableColumns(
  db: D1Database,
  tableName: string
): Promise<string[]> {
  try {
    const res = await db.prepare(`PRAGMA table_info(${tableName});`).all<{
      name: string;
    }>();
    const rows = res?.results || [];
    return rows.map(r => r.name).filter(Boolean);
  } catch {
    return [];
  }
}

/**
 * Menjalankan migrasi DDL koleksi secara lazy & idempoten.
 * - Menggunakan memo in-memory per isolate (0 D1 query bila sudah dimigrasi di isolate ini).
 * - Mengecek `_plugin_migrations` di D1 bila isolate baru menyala.
 * - Hanya mengeksekusi DDL jika `schema_hash` belum tercatat atau berubah (additive column/index).
 */
export async function ensureCollectionMigrated(
  db: D1Database,
  collection: DdlCollectionDefinition
): Promise<{ migrated: boolean; schemaHash: string; statementsRun: number }> {
  const state = getDbMigrationState(db);
  const initialDdl = inlineGenerateDdl(collection);
  const memoKey = `${collection.name}:${initialDdl.schemaHash}`;

  if (state.migratedSet.has(memoKey)) {
    return {
      migrated: false,
      schemaHash: initialDdl.schemaHash,
      statementsRun: 0,
    };
  }

  if (!state.trackingTableEnsured) {
    await db.prepare(CREATE_PLUGIN_MIGRATIONS_TABLE_SQL).run();
    state.trackingTableEnsured = true;
  }

  // Cek apakah koleksi dengan schema_hash yang sama sudah termigrasi di database
  const existingRecord = await db
    .prepare(
      `SELECT schema_hash FROM _plugin_migrations WHERE collection_name = ? LIMIT 1;`
    )
    .bind(collection.name)
    .first<{ schema_hash: string }>();

  if (existingRecord && existingRecord.schema_hash === initialDdl.schemaHash) {
    state.migratedSet.add(memoKey);
    return {
      migrated: false,
      schemaHash: initialDdl.schemaHash,
      statementsRun: 0,
    };
  }

  const existingCols = await getExistingTableColumns(db, collection.tableName);
  const fullDdl = inlineGenerateDdl(collection, existingCols);

  let statementsRun = 0;
  await db.prepare(fullDdl.createTableSql).run();
  statementsRun++;

  for (const alterSql of fullDdl.alterColumnSqls) {
    try {
      await db.prepare(alterSql).run();
      statementsRun++;
    } catch (err: any) {
      const msg = String(err?.message || "");
      if (!/duplicate column name/i.test(msg)) {
        throw err;
      }
    }
  }

  for (const indexSql of fullDdl.createIndexSqls) {
    await db.prepare(indexSql).run();
    statementsRun++;
  }

  const nowIso = new Date().toISOString();
  await db
    .prepare(
      `INSERT INTO _plugin_migrations (collection_name, schema_hash, applied_at)
       VALUES (?, ?, ?)
       ON CONFLICT(collection_name) DO UPDATE SET
         schema_hash = excluded.schema_hash,
         applied_at = excluded.applied_at;`
    )
    .bind(collection.name, fullDdl.schemaHash, nowIso)
    .run();

  state.migratedSet.add(memoKey);

  return {
    migrated: true,
    schemaHash: fullDdl.schemaHash,
    statementsRun,
  };
}

/**
 * Memastikan seluruh koleksi dalam daftar telah dimigrasi secara lazy.
 */
export async function ensureAllCollectionsMigrated(
  db: D1Database,
  collections: DdlCollectionDefinition[]
): Promise<void> {
  for (const col of collections) {
    await ensureCollectionMigrated(db, col);
  }
}

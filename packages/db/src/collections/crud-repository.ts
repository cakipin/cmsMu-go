import type { D1Database } from "@cloudflare/workers-types";
import type { DdlCollectionDefinition } from "./ddl-generator";
import { assertSafeQuery } from "#query-guard";

const SAFE_TABLE_REGEX = /^col_[a-z][a-z0-9_]{1,40}$/;
const SAFE_COL_REGEX = /^[a-z][a-z0-9_]{1,40}$/;

export interface RepoListQuery {
  limit: number;
  cursor?: number;
  sort?: string;
  filters?: Record<string, string | number | boolean>;
}

export interface CollectionListResult<T = Record<string, unknown>> {
  items: T[];
  hasNextPage: boolean;
  nextCursor: number | null;
}

export interface CollectionRepository<T = Record<string, unknown>> {
  list(query: RepoListQuery): Promise<CollectionListResult<T>>;
  getById(id: number): Promise<T | null>;
  create(
    data: Record<string, unknown>,
    actorId?: number | null
  ): Promise<T>;
  update(
    id: number,
    data: Record<string, unknown>
  ): Promise<T | null>;
  softDelete(id: number): Promise<boolean>;
  buildListSql(query: RepoListQuery): { sql: string; params: unknown[] };
}

function assertValidTable(tableName: string): void {
  if (!SAFE_TABLE_REGEX.test(tableName)) {
    throw new Error(
      `[ERR_REPO_UNSAFE_TABLE] Unsafe table identifier "${tableName}".`
    );
  }
}

function assertValidColumn(colName: string): void {
  if (!SAFE_COL_REGEX.test(colName)) {
    throw new Error(
      `[ERR_REPO_UNSAFE_COLUMN] Unsafe column identifier "${colName}".`
    );
  }
}

function assertRepoQuerySafe(sql: string): void {
  assertSafeQuery(sql, { mode: "strict", isPublicContext: true });
  if (/\boffset\s+\d+/i.test(sql)) {
    throw new Error(
      "[ERR_QUERY_GUARD_OVERQUOTA_RISK] OFFSET pagination is forbidden; use keyset cursor."
    );
  }
}

/**
 * Membangun repository CRUD yang aman (100% parameterized prepare().bind()),
 * bebas COUNT(*) & OFFSET, menggunakan Lookahead LIMIT N+1 + Keyset Cursor Pagination,
 * serta terintegrasi langsung dengan assertSafeQuery (@cmsmu/db/query-guard).
 */
export function createCollectionRepository<
  T extends Record<string, unknown> = Record<string, unknown>,
>(db: D1Database, collection: DdlCollectionDefinition): CollectionRepository<T> {
  const tableName = collection.tableName;
  assertValidTable(tableName);

  const allowedColumns = new Set<string>([
    ...Object.keys(collection.fields),
    "id",
    "created_by",
    "created_at",
    "updated_at",
    "deleted_at",
  ]);

  const indexedFilterColumns = new Set<string>([
    "id",
    "created_by",
    "created_at",
    "updated_at",
  ]);
  for (const idxGroup of collection.indexes || []) {
    for (const col of idxGroup) {
      indexedFilterColumns.add(col);
    }
  }

  const selectColumns = [
    "id",
    ...Object.keys(collection.fields),
    "created_by",
    "created_at",
    "updated_at",
  ];
  for (const col of selectColumns) {
    assertValidColumn(col);
  }
  const selectColumnList = selectColumns.join(", ");

  function buildListSql(query: RepoListQuery): {
    sql: string;
    params: unknown[];
  } {
    const limit = Math.min(Math.max(Number(query.limit) || 20, 1), 50);
    const lookaheadLimit = limit + 1;

    const whereClauses: string[] = ["deleted_at IS NULL"];
    const params: unknown[] = [];

    if (query.filters && typeof query.filters === "object") {
      for (const [col, val] of Object.entries(query.filters)) {
        if (val === undefined || val === "") continue;
        if (!allowedColumns.has(col)) {
          throw new Error(
            `[ERR_REPO_UNKNOWN_FILTER] Column "${col}" is not in collection "${collection.name}".`
          );
        }
        if (!indexedFilterColumns.has(col)) {
          throw new Error(
            `[ERR_REPO_UNINDEXED_FILTER] Filtering on unindexed column "${col}" in collection "${collection.name}" is forbidden.`
          );
        }
        assertValidColumn(col);
        whereClauses.push(`${col} = ?`);
        params.push(val);
      }
    }

    let orderByClause = "id DESC";
    let isIdAscending = false;
    let isIdSort = true;
    if (query.sort) {
      const desc = query.sort.startsWith("-");
      const sortCol = desc ? query.sort.slice(1) : query.sort;
      if (!allowedColumns.has(sortCol)) {
        throw new Error(
          `[ERR_REPO_UNKNOWN_SORT] Sort column "${sortCol}" is not in collection "${collection.name}".`
        );
      }
      assertValidColumn(sortCol);
      if (sortCol === "id") {
        isIdAscending = !desc;
        orderByClause = `id ${desc ? "DESC" : "ASC"}`;
      } else {
        isIdSort = false;
        orderByClause = `${sortCol} ${desc ? "DESC" : "ASC"}, id DESC`;
      }
    }

    if (
      query.cursor !== undefined &&
      Number.isInteger(query.cursor) &&
      query.cursor > 0
    ) {
      if (!isIdSort) {
        throw new Error(
          `[ERR_REPO_UNSUPPORTED_CURSOR_SORT] Keyset cursor pagination on collection "${collection.name}" requires default or id sort.`
        );
      }
      whereClauses.push(isIdAscending ? "id > ?" : "id < ?");
      params.push(query.cursor);
    }

    const sql = `SELECT ${selectColumnList} FROM ${tableName} WHERE ${whereClauses.join(" AND ")} ORDER BY ${orderByClause} LIMIT ${lookaheadLimit};`;

    assertRepoQuerySafe(sql);

    return { sql, params };
  }

  return {
    buildListSql,

    async list(query: RepoListQuery): Promise<CollectionListResult<T>> {
      const limit = Math.min(Math.max(Number(query.limit) || 20, 1), 50);
      const { sql, params } = buildListSql(query);

      const res = await db
        .prepare(sql)
        .bind(...params)
        .all<T>();
      const rows = Array.isArray(res?.results) ? res.results : [];

      const hasNextPage = rows.length > limit;
      const items = hasNextPage ? rows.slice(0, limit) : rows;
      const lastItem = items.length > 0 ? items[items.length - 1] : null;
      const sortCol = query.sort
        ? query.sort.startsWith("-")
          ? query.sort.slice(1)
          : query.sort
        : "id";
      const nextCursor =
        sortCol === "id" &&
        hasNextPage &&
        lastItem &&
        typeof lastItem.id === "number"
          ? (lastItem.id as number)
          : null;

      return {
        items,
        hasNextPage,
        nextCursor,
      };
    },

    async getById(id: number): Promise<T | null> {
      const sql = `SELECT ${selectColumnList} FROM ${tableName} WHERE deleted_at IS NULL AND id = ? LIMIT 1;`;
      assertRepoQuerySafe(sql);

      const row = await db.prepare(sql).bind(id).first<T>();
      return row ?? null;
    },

    async create(
      data: Record<string, unknown>,
      actorId?: number | null
    ): Promise<T> {
      const nowIso = new Date().toISOString();
      const cols: string[] = [];
      const placeholders: string[] = [];
      const params: unknown[] = [];

      for (const fieldName of Object.keys(collection.fields)) {
        if (data[fieldName] !== undefined) {
          assertValidColumn(fieldName);
          cols.push(fieldName);
          placeholders.push("?");
          params.push(data[fieldName]);
        }
      }

      cols.push("created_by", "created_at", "updated_at", "deleted_at");
      placeholders.push("?", "?", "?", "NULL");
      params.push(actorId ?? null, nowIso, nowIso);

      const insertSql = `INSERT INTO ${tableName} (${cols.join(", ")}) VALUES (${placeholders.join(", ")});`;
      assertRepoQuerySafe(insertSql);

      const runRes = await db
        .prepare(insertSql)
        .bind(...params)
        .run();

      const lastRowId = Number(runRes?.meta?.last_row_id || 0);
      if (lastRowId > 0) {
        const created = await this.getById(lastRowId);
        if (created) return created;
      }

      return {
        id: lastRowId || 1,
        ...data,
        created_by: actorId ?? null,
        created_at: nowIso,
        updated_at: nowIso,
      } as unknown as T;
    },

    async update(
      id: number,
      data: Record<string, unknown>
    ): Promise<T | null> {
      const existing = await this.getById(id);
      if (!existing) return null;

      const nowIso = new Date().toISOString();
      const setClauses: string[] = [];
      const params: unknown[] = [];

      for (const fieldName of Object.keys(collection.fields)) {
        if (Object.prototype.hasOwnProperty.call(data, fieldName) && data[fieldName] !== undefined) {
          assertValidColumn(fieldName);
          setClauses.push(`${fieldName} = ?`);
          params.push(data[fieldName]);
        }
      }

      setClauses.push("updated_at = ?");
      params.push(nowIso);
      params.push(id);

      const updateSql = `UPDATE ${tableName} SET ${setClauses.join(", ")} WHERE id = ? AND deleted_at IS NULL;`;
      assertRepoQuerySafe(updateSql);

      await db
        .prepare(updateSql)
        .bind(...params)
        .run();

      return await this.getById(id);
    },

    async softDelete(id: number): Promise<boolean> {
      const existing = await this.getById(id);
      if (!existing) return false;

      const nowIso = new Date().toISOString();
      const deleteSql = `UPDATE ${tableName} SET deleted_at = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL;`;
      assertRepoQuerySafe(deleteSql);

      await db.prepare(deleteSql).bind(nowIso, nowIso, id).run();
      return true;
    },
  };
}

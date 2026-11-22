/**
 * 🖥️ CMSMu Hybrid VPS Runtime (Node.js 22+ Local SQLite WAL + MySQL Hyperdrive Ready)
 * Project: __PROJECT_NAME__
 */

import * as http from "node:http";
import * as path from "node:path";
import * as url from "node:url";
import { DatabaseSync } from "node:sqlite";

export function createHybridServerConfig() {
  return {
    project: "__PROJECT_NAME__",
    template: "starter-hybrid-vps",
    sqliteWalMode: true,
    sqlitePath: process.env.SQLITE_DB_PATH || ":memory:",
    hyperdriveMysqlUrl: process.env.HYPERDRIVE_MYSQL_URL || null,
    port: Number(process.env.PORT || 8787),
  };
}

export function initSqliteWalDatabase(dbPath = ":memory:") {
  const db = new DatabaseSync(dbPath);
  if (dbPath !== ":memory:") {
    db.exec("PRAGMA journal_mode = WAL;");
  }
  db.exec("PRAGMA synchronous = NORMAL;");
  db.exec("PRAGMA busy_timeout = 5000;");
  db.exec(`
    CREATE TABLE IF NOT EXISTS posts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      slug TEXT NOT NULL UNIQUE,
      title TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'draft',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_posts_status_id ON posts (status, id DESC);
  `);
  return db;
}

export function createHybridHttpServer(dbPath = ":memory:") {
  const cfg = createHybridServerConfig();
  const db = initSqliteWalDatabase(dbPath);

  return http.createServer((req, res) => {
    const reqUrl = new URL(req.url || "/", `http://localhost:${cfg.port}`);
    if (reqUrl.pathname === "/api/health") {
      res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
      res.end(
        JSON.stringify({
          status: "ok",
          project: cfg.project,
          template: cfg.template,
          sqliteWalMode: cfg.sqliteWalMode,
        })
      );
      return;
    }

    if (req.method === "GET" && reqUrl.pathname === "/api/posts") {
      const limit = Math.min(
        Math.max(Number(reqUrl.searchParams.get("limit") || 12), 1),
        50
      );
      const rows = db
        .prepare(
          "SELECT id, slug, title, status, created_at FROM posts WHERE status = ? ORDER BY id DESC LIMIT ?"
        )
        .all("published", limit + 1);
      const hasNextPage = rows.length > limit;
      const items = hasNextPage ? rows.slice(0, limit) : rows;
      res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
      res.end(
        JSON.stringify({
          items,
          hasNextPage,
          nextCursor: hasNextPage ? items[items.length - 1]?.id ?? null : null,
        })
      );
      return;
    }

    res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ name: cfg.project, runtime: "CMSMu Hybrid VPS" }));
  });
}

const isMain =
  Boolean(process.argv[1]) &&
  path.resolve(process.argv[1]) ===
    path.resolve(url.fileURLToPath(import.meta.url));

if (isMain) {
  const cfg = createHybridServerConfig();
  const server = createHybridHttpServer(cfg.sqlitePath);
  server.listen(cfg.port, () => {
    console.log(
      `🖥️ [${cfg.project}] CMSMu Hybrid VPS listening on http://localhost:${cfg.port}`
    );
  });
}

import type { D1Database } from "@cloudflare/workers-types";
import { runAutoMigration } from "./migration-runner";

async function safeRun(db: D1Database, sql: string) {
  try {
    await db.prepare(sql).run();
  } catch (_) {}
}

export const updateSchema = async (db: D1Database) => {
  const logs: string[] = [];

  try {
    // 1. TABEL OPTIONS
    // Menyimpan konfigurasi autoload
    await db
      .prepare(
        `
      CREATE TABLE IF NOT EXISTS options (
        key TEXT PRIMARY KEY, 
        value TEXT,
        autoload INTEGER DEFAULT 0
      );
    `
      )
      .run();
    logs.push("✅ Table 'options' checked (Safe).");

    // 2. TABEL USERS
    // Menyimpan data login admin/editor
    await db
      .prepare(
        `
      CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        username TEXT UNIQUE,
        password TEXT,
        email TEXT,
        name TEXT,
        role TEXT DEFAULT 'author',
        avatar TEXT,
        subscription_plan TEXT,
        subscription_expires_at TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );
    `
      )
      .run();
    await safeRun(db, "ALTER TABLE users ADD COLUMN subscription_plan TEXT;");
    await safeRun(db, "ALTER TABLE users ADD COLUMN subscription_expires_at TEXT;");
    await safeRun(db, "ALTER TABLE users ADD COLUMN avatar TEXT;");
    logs.push("✅ Table 'users' checked (Safe).");

    // 3. TABEL CONTENTS (Legacy/Alternative)
    await db
      .prepare(
        `
      CREATE TABLE IF NOT EXISTS contents (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        title TEXT,
        slug TEXT UNIQUE,
        body TEXT,
        type TEXT DEFAULT 'post',
        status TEXT DEFAULT 'draft',
        author_id INTEGER,
        category TEXT,
        tags TEXT,
        featured_image TEXT,
        wp_id INTEGER, 
        old_url TEXT,
        attributes TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );
    `
      )
      .run();
    await safeRun(db, "ALTER TABLE contents ADD COLUMN attributes TEXT;");
    await safeRun(
      db,
      "CREATE INDEX IF NOT EXISTS idx_contents_status_type_date ON contents (status, type, created_at DESC);"
    );
    await safeRun(
      db,
      "CREATE UNIQUE INDEX IF NOT EXISTS idx_contents_slug ON contents (slug);"
    );
    logs.push("✅ Table 'contents' checked (Safe).");

    // 3A. TABEL POSTS (100% Parity dengan packages/db/src/schema.ts)
    await db
      .prepare(
        `
      CREATE TABLE IF NOT EXISTS posts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        title TEXT,
        slug TEXT UNIQUE,
        body TEXT,
        excerpt TEXT,
        meta_title TEXT,
        meta_description TEXT,
        og_image TEXT,
        status TEXT DEFAULT 'draft',
        category TEXT DEFAULT 'Uncategorized',
        tags TEXT,
        featured_image TEXT,
        featured_image_caption TEXT,
        featured_image_alt TEXT,
        author TEXT DEFAULT 'Admin',
        author_id INTEGER,
        type TEXT DEFAULT 'post',
        video_url TEXT DEFAULT '',
        views INTEGER DEFAULT 0,
        allow_comments INTEGER DEFAULT 1,
        is_premium INTEGER DEFAULT 0,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );
    `
      )
      .run();
    await safeRun(db, "ALTER TABLE posts ADD COLUMN excerpt TEXT;");
    await safeRun(db, "ALTER TABLE posts ADD COLUMN meta_title TEXT;");
    await safeRun(db, "ALTER TABLE posts ADD COLUMN meta_description TEXT;");
    await safeRun(db, "ALTER TABLE posts ADD COLUMN og_image TEXT;");
    await safeRun(db, "ALTER TABLE posts ADD COLUMN author_id INTEGER;");
    await safeRun(db, "ALTER TABLE posts ADD COLUMN type TEXT DEFAULT 'post';");
    await safeRun(db, "ALTER TABLE posts ADD COLUMN video_url TEXT DEFAULT '';");
    await safeRun(db, "ALTER TABLE posts ADD COLUMN views INTEGER DEFAULT 0;");
    await safeRun(db, "ALTER TABLE posts ADD COLUMN allow_comments INTEGER DEFAULT 1;");
    await safeRun(db, "ALTER TABLE posts ADD COLUMN is_premium INTEGER DEFAULT 0;");
    await safeRun(db, "ALTER TABLE posts ADD COLUMN featured_image_caption TEXT;");
    await safeRun(db, "ALTER TABLE posts ADD COLUMN featured_image_alt TEXT;");
    logs.push("✅ Table 'posts' checked (Full Schema Parity).");

    // 3A.1 INDEX POSTS (Performance Composite Indexes)
    await safeRun(
      db,
      "CREATE INDEX IF NOT EXISTS idx_posts_status_cat_date ON posts (status, category, created_at DESC);"
    );
    await safeRun(
      db,
      "CREATE INDEX IF NOT EXISTS idx_posts_status_views ON posts (status, views DESC, created_at DESC);"
    );
    await safeRun(
      db,
      "CREATE INDEX IF NOT EXISTS idx_posts_status_date ON posts (status, created_at DESC);"
    );
    await safeRun(
      db,
      "CREATE INDEX IF NOT EXISTS idx_posts_status_type_date ON posts (status, type, created_at DESC);"
    );
    await safeRun(
      db,
      "CREATE UNIQUE INDEX IF NOT EXISTS idx_posts_slug ON posts (slug);"
    );
    logs.push("✅ Composite indexes on 'posts' checked (Performance).");

    // 3A.2 TABEL POST_TAGS (Relasional Anti-LIKE Full Table Scan)
    await db
      .prepare(
        `
      CREATE TABLE IF NOT EXISTS post_tags (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        post_id INTEGER NOT NULL,
        tag_slug TEXT NOT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );
    `
      )
      .run();
    await safeRun(
      db,
      "CREATE INDEX IF NOT EXISTS idx_post_tags_slug_date ON post_tags (tag_slug, created_at);"
    );
    await safeRun(
      db,
      "CREATE INDEX IF NOT EXISTS idx_post_tags_post_id ON post_tags (post_id);"
    );
    logs.push("✅ Table 'post_tags' checked (Safe).");

    // 3B. TABEL PAGES (100% Parity dengan packages/db/src/schema.ts)
    await db
      .prepare(
        `
      CREATE TABLE IF NOT EXISTS pages (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        title TEXT,
        slug TEXT UNIQUE,
        body TEXT,
        excerpt TEXT,
        meta_title TEXT,
        meta_description TEXT,
        status TEXT DEFAULT 'publish',
        featured_image TEXT,
        layout TEXT DEFAULT 'standard',
        views INTEGER DEFAULT 0,
        author_id INTEGER,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );
    `
      )
      .run();
    await safeRun(db, "ALTER TABLE pages ADD COLUMN excerpt TEXT;");
    await safeRun(db, "ALTER TABLE pages ADD COLUMN meta_title TEXT;");
    await safeRun(db, "ALTER TABLE pages ADD COLUMN meta_description TEXT;");
    await safeRun(db, "ALTER TABLE pages ADD COLUMN layout TEXT DEFAULT 'standard';");
    await safeRun(db, "ALTER TABLE pages ADD COLUMN views INTEGER DEFAULT 0;");
    await safeRun(db, "ALTER TABLE pages ADD COLUMN author_id INTEGER;");
    logs.push("✅ Table 'pages' checked (Full Schema Parity).");

    // 3C. TABEL MEDIA_META
    await db
      .prepare(
        `
      CREATE TABLE IF NOT EXISTS media_meta (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        key TEXT NOT NULL,
        url TEXT NOT NULL,
        type TEXT,
        size INTEGER,
        alt TEXT,
        title TEXT,
        description TEXT,
        caption TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );
    `
      )
      .run();
    try {
      await db
        .prepare(
          "CREATE INDEX IF NOT EXISTS idx_media_meta_key ON media_meta (key);"
        )
        .run();
    } catch (e: any) {}
    logs.push("✅ Table 'media_meta' checked (Safe).");

    // 3D. TABEL DAILY_STATS
    await db
      .prepare(
        `
      CREATE TABLE IF NOT EXISTS daily_stats (
        date TEXT PRIMARY KEY,
        views INTEGER DEFAULT 0,
        visitors INTEGER DEFAULT 0,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );
    `
      )
      .run();
    try {
      await db
        .prepare(
          "CREATE INDEX IF NOT EXISTS idx_daily_stats_date ON daily_stats (date);"
        )
        .run();
    } catch (e: any) {}
    logs.push("✅ Table 'daily_stats' checked (Safe).");

    // 4. TABEL SETTINGS
    // Menyimpan Judul Situs, Favicon, Deskripsi
    await db
      .prepare(
        `
      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value TEXT
      );
    `
      )
      .run();
    logs.push("✅ Table 'settings' checked (Safe).");

    // 5. TABEL MENUS (FIXED & STABLE)
    // ID menggunakan TEXT agar support UUID
    await db
      .prepare(
        `
      CREATE TABLE IF NOT EXISTS menus (
        id TEXT PRIMARY KEY, 
        label TEXT,
        url TEXT,
        order_num INTEGER DEFAULT 0,
        parent_id TEXT DEFAULT NULL
      );
    `
      )
      .run();
    logs.push("✅ Table 'menus' checked (Safe - ID TEXT with parent_id).");

    // 6. TABEL THEMES
    // Menyimpan daftar tema dan status aktif
    await db
      .prepare(
        `
      CREATE TABLE IF NOT EXISTS themes (
        id TEXT PRIMARY KEY,
        name TEXT,
        description TEXT,
        author TEXT,
        version TEXT,
        active INTEGER DEFAULT 0
      );
    `
      )
      .run();
    logs.push("✅ Table 'themes' checked (Safe).");

    // 7. TABEL PLUGINS
    // Menyimpan daftar plugin
    await db
      .prepare(
        `
      CREATE TABLE IF NOT EXISTS plugins (
        id TEXT PRIMARY KEY,
        name TEXT,
        description TEXT,
        author TEXT,
        version TEXT,
        active INTEGER DEFAULT 0
      );
    `
      )
      .run();
    logs.push("✅ Table 'plugins' checked (Safe).");

    // 8. TABEL NOTIFICATIONS
    await db
      .prepare(
        `
      CREATE TABLE IF NOT EXISTS notifications (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER,
        title TEXT,
        message TEXT,
        type TEXT DEFAULT 'warning',
        link TEXT,
        read INTEGER DEFAULT 0,
        is_read INTEGER DEFAULT 0,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );
    `
      )
      .run();
    await safeRun(db, "ALTER TABLE notifications ADD COLUMN read INTEGER DEFAULT 0;");
    await safeRun(db, "ALTER TABLE notifications ADD COLUMN is_read INTEGER DEFAULT 0;");
    logs.push("✅ Table 'notifications' checked (Safe).");

    // 8B. TABEL COMMENTS, VISITORS & I18N (100% Parity schema.ts + schema-i18n.ts)
    await db
      .prepare(
        `
      CREATE TABLE IF NOT EXISTS comments (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        post_id INTEGER NOT NULL,
        user_id INTEGER NOT NULL DEFAULT 0,
        content TEXT NOT NULL,
        status TEXT DEFAULT 'approved',
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );
    `
      )
      .run();
    await safeRun(db, "ALTER TABLE comments ADD COLUMN user_id INTEGER DEFAULT 0;");
    await safeRun(
      db,
      "CREATE INDEX IF NOT EXISTS idx_comments_post_status ON comments (post_id, status, created_at DESC);"
    );

    await db
      .prepare(
        `
      CREATE TABLE IF NOT EXISTS visitors (
        ip TEXT PRIMARY KEY,
        last_seen TEXT DEFAULT CURRENT_TIMESTAMP
      );
    `
      )
      .run();
    await safeRun(
      db,
      "CREATE INDEX IF NOT EXISTS idx_visitors_last_seen ON visitors (last_seen DESC);"
    );

    await db
      .prepare(
        `
      CREATE TABLE IF NOT EXISTS locales (
        code TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        direction TEXT DEFAULT 'ltr',
        is_default INTEGER DEFAULT 0,
        is_active INTEGER DEFAULT 1
      );
    `
      )
      .run();
    await db
      .prepare(
        `
      CREATE TABLE IF NOT EXISTS translation_groups (
        id TEXT PRIMARY KEY,
        type TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
    `
      )
      .run();
    logs.push("✅ Tables 'comments', 'visitors', 'locales', 'translation_groups' checked (Safe).");

    // 9. AUTO MIGRATIONS RUNNER (Incremental Version Tracking)
    try {
      const migResult = await runAutoMigration(db);
      if (migResult.applied.length > 0) {
        logs.push(
          `✅ Auto-applied ${migResult.applied.length} new migrations: ${migResult.applied.join(", ")}`
        );
      } else {
        logs.push(
          `✅ System migrations up-to-date (Version: ${migResult.latestVersion}).`
        );
      }
    } catch (migErr: any) {
      logs.push(`⚠️ Migration runner note: ${migErr.message}`);
    }

    return logs;
  } catch (e: any) {
    console.error("Schema Update Error:", e);
    // Kita return error log biar tampil di browser/API
    logs.push("❌ ERROR: " + e.message);
    return logs;
  }
};

-- =========================================================================
-- Core cmsMu — Idempotent SQLite / Cloudflare D1 Initial Schema DDL
-- 100% Parity dengan packages/db/src/schema.ts & packages/db/src/schema-i18n.ts
-- ZERO Destructive DDL (100% Idempotent CREATE IF NOT EXISTS — SOP §2A & PRD §6.3)
-- =========================================================================

-- 1. Users (RBAC 6-Tier & PBKDF2 Auth)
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
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);

-- 2. Posts (Konten & Artikel Utama)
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
  created_at TEXT DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (author_id) REFERENCES users(id)
);

-- 3. Pages (Halaman Statis & Kanvas Theme Builder)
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
  created_at TEXT DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (author_id) REFERENCES users(id)
);

-- 4. Media Meta (Metadata Objek Cloudflare R2)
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
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);

-- 5. Settings & Options
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT
);

CREATE TABLE IF NOT EXISTS options (
  key TEXT PRIMARY KEY,
  value TEXT,
  autoload INTEGER DEFAULT 0
);

-- 6. Menus (Navigasi Dinamis)
CREATE TABLE IF NOT EXISTS menus (
  id TEXT PRIMARY KEY,
  label TEXT,
  url TEXT,
  order_num INTEGER DEFAULT 0,
  parent_id TEXT
);

-- 7. Themes & Plugins (Fail-Closed Registry)
CREATE TABLE IF NOT EXISTS themes (
  id TEXT PRIMARY KEY,
  name TEXT,
  description TEXT,
  author TEXT,
  version TEXT,
  active INTEGER DEFAULT 0
);

CREATE TABLE IF NOT EXISTS plugins (
  id TEXT PRIMARY KEY,
  name TEXT,
  description TEXT,
  author TEXT,
  version TEXT,
  active INTEGER DEFAULT 0
);

-- 8. Comments (Anti-Impersonation JWT Bound)
CREATE TABLE IF NOT EXISTS comments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  post_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  content TEXT NOT NULL,
  status TEXT DEFAULT 'approved',
  created_at TEXT DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (post_id) REFERENCES posts(id) ON DELETE CASCADE,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

-- 9. Visitors & Daily Stats
CREATE TABLE IF NOT EXISTS visitors (
  ip TEXT PRIMARY KEY,
  last_seen TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS daily_stats (
  date TEXT PRIMARY KEY,
  views INTEGER DEFAULT 0,
  visitors INTEGER DEFAULT 0,
  updated_at TEXT DEFAULT CURRENT_TIMESTAMP
);

-- 10. Notifications
CREATE TABLE IF NOT EXISTS notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER,
  title TEXT,
  message TEXT,
  type TEXT DEFAULT 'warning',
  link TEXT,
  read INTEGER DEFAULT 0,
  is_read INTEGER DEFAULT 0,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id) REFERENCES users(id)
);

-- 11. Contents (Entitas Konten Generik)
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
  created_at TEXT DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT DEFAULT CURRENT_TIMESTAMP
);

-- 12. Post Tags (Relasi Tag Ternormalisasi Anti-Full-Scan)
CREATE TABLE IF NOT EXISTS post_tags (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  post_id INTEGER NOT NULL,
  tag_slug TEXT NOT NULL,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (post_id) REFERENCES posts(id) ON DELETE CASCADE
);

-- 13. Multi-Language / i18n (packages/db/src/schema-i18n.ts)
CREATE TABLE IF NOT EXISTS locales (
  code TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  direction TEXT DEFAULT 'ltr',
  is_default INTEGER DEFAULT 0,
  is_active INTEGER DEFAULT 1
);

CREATE TABLE IF NOT EXISTS translation_groups (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL,
  created_at TEXT NOT NULL
);

-- 14. System Migrations Tracking
CREATE TABLE IF NOT EXISTS system_migrations (
  id TEXT PRIMARY KEY,
  version TEXT NOT NULL,
  description TEXT,
  applied_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- =========================================================================
-- Composite Performance Indexes (Anti-Full-Scan & Zero-Overquota D1)
-- =========================================================================
CREATE INDEX IF NOT EXISTS idx_posts_type ON posts(type);
CREATE UNIQUE INDEX IF NOT EXISTS idx_posts_slug ON posts(slug);
CREATE INDEX IF NOT EXISTS idx_posts_status ON posts(status);
CREATE INDEX IF NOT EXISTS idx_posts_status_date ON posts(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_posts_status_cat_date ON posts(status, category, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_posts_status_views ON posts(status, views DESC, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_posts_status_type_date ON posts(status, type, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_posts_category_status ON posts(category, status);
CREATE INDEX IF NOT EXISTS idx_posts_author_status ON posts(author_id, status);
CREATE INDEX IF NOT EXISTS idx_posts_title ON posts(title);

CREATE INDEX IF NOT EXISTS idx_pages_slug ON pages(slug);
CREATE INDEX IF NOT EXISTS idx_pages_status_slug ON pages(status, slug);
CREATE INDEX IF NOT EXISTS idx_pages_views ON pages(views DESC);

CREATE INDEX IF NOT EXISTS idx_media_meta_key ON media_meta(key);
CREATE INDEX IF NOT EXISTS idx_media_meta_created ON media_meta(created_at DESC);

CREATE INDEX IF NOT EXISTS idx_comments_post_status ON comments(post_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_visitors_last_seen ON visitors(last_seen DESC);
CREATE INDEX IF NOT EXISTS idx_daily_stats_date ON daily_stats(date);
CREATE INDEX IF NOT EXISTS idx_menus_order ON menus(order_num ASC);
CREATE INDEX IF NOT EXISTS idx_options_autoload ON options(autoload);

CREATE INDEX IF NOT EXISTS idx_post_tags_slug_date ON post_tags(tag_slug, created_at);
CREATE INDEX IF NOT EXISTS idx_post_tags_post_id ON post_tags(post_id);

CREATE INDEX IF NOT EXISTS idx_contents_status_type_date ON contents(status, type, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_contents_slug ON contents(slug);

-- =========================================================================
-- Idempotent Default Seeding (Fail-Closed Plugins & Default Locales)
-- =========================================================================
INSERT OR IGNORE INTO plugins (id, name, description, author, version, active) VALUES
  ('content-plugin', 'CMS Content & Public Website Engine', 'Modul inti penerbitan artikel dan portal publik CMSMu', 'CMSMu Core', '1.0.0', 1);

INSERT OR IGNORE INTO locales (code, name, direction, is_default, is_active) VALUES
  ('id', 'Bahasa Indonesia', 'ltr', 1, 1),
  ('en', 'English', 'ltr', 0, 1),
  ('ar', 'العربية', 'rtl', 0, 1);

# Skema Database & Relasi (Cloudflare D1 & Drizzle ORM)
## Core cmsMu: Edge-Native Application Framework & Headless CMS

Dokumen ini merupakan *Single Source of Truth* skema basis data relasional **Core cmsMu** yang diimplementasikan menggunakan **Drizzle ORM** pada **Cloudflare D1 (Serverless SQLite at the Edge)**.

> **Referensi Kode Sumber Resmi:**
> - Skema Inti Terkunci (`core-lock.json`): `packages/db/src/schema.ts`
> - Skema Modular Multi-Bahasa (i18n): `packages/db/src/schema-i18n.ts`
> - Skema Log Antrean & Webhook: `packages/db/src/queues/schema-jobs.ts`
> - Migrasi Koleksi Dinamis Plugin: `packages/db/src/collections/plugin-migrations.ts`
> - DDL SQLite Idempoten: `packages/db/src/schema.sql` & `packages/db/src/migration-runner.ts`

---

## 1. Diagram Relasi Entitas (ER Diagram)

```mermaid
erDiagram
    users ||--o{ posts : "author_id"
    users ||--o{ pages : "author_id"
    users ||--o{ comments : "user_id"
    users ||--o{ notifications : "user_id"
    posts ||--o{ comments : "post_id (CASCADE)"
    posts ||--o{ post_tags : "post_id (CASCADE)"

    users {
        integer id PK
        text username UK
        text password
        text email
        text name
        text role
        text avatar
        text subscription_plan
        text subscription_expires_at
        text created_at
    }

    posts {
        integer id PK
        text title
        text slug UK
        text body
        text excerpt
        text meta_title
        text meta_description
        text status
        text category
        text tags
        text featured_image
        text author
        integer author_id FK
        text type
        text video_url
        integer views
        integer allow_comments
        integer is_premium
        text created_at
        text updated_at
    }

    post_tags {
        integer id PK
        integer post_id FK
        text tag_slug
        text created_at
    }

    pages {
        integer id PK
        text title
        text slug UK
        text body
        text excerpt
        text meta_title
        text meta_description
        text status
        text featured_image
        text layout
        integer views
        integer author_id FK
        text created_at
        text updated_at
    }

    comments {
        integer id PK
        integer post_id FK
        integer user_id FK
        text content
        text status
        text created_at
    }

    notifications {
        integer id PK
        integer user_id FK
        text title
        text message
        text type
        text link
        integer read
        text created_at
    }
```

---

## 2. Daftar Lengkap Tabel Inti (`packages/db/src/schema.ts`)

### 2.1 Autentikasi, Pengguna & Notifikasi
1. **`users`** — Akun pengguna & RBAC 6-tier (`superadmin`, `admin`, `editor`, `author`, `subscriber`, `public`):
   - Kolom: `id` (PK autoincrement), `username` (UNIQUE), `password` (PBKDF2 SHA-256 100.000 iterasi), `email`, `name`, `role` (default `'author'`), `avatar`, `subscription_plan`, `subscription_expires_at`, `created_at`.
2. **`notifications`** — Notifikasi sistem & editorial internal:
   - Kolom: `id` (PK), `user_id` (FK -> `users.id`), `title`, `message`, `type` (default `'warning'`), `link`, `read` (default `0`), `created_at` (default `CURRENT_TIMESTAMP`).

### 2.2 Konten, Halaman, Taksonomi & Komentar
3. **`posts`** — Entitas konten/artikel utama:
   - Kolom: `id` (PK), `title`, `slug` (UNIQUE), `body`, `excerpt`, `meta_title`, `meta_description`, `status` (default `'draft'`), `category` (default `'Uncategorized'`), `tags`, `featured_image`, `author` (default `'Admin'`), `author_id` (FK -> `users.id`), `type` (default `'post'`), `video_url` (default `''`), `views` (default `0`), `allow_comments` (default `1`), `is_premium` (default `0`), `created_at`, `updated_at`.
   - Kolom tambahan kompatibilitas editor pada `init.ts` / `migration-runner.ts` / `schema.sql`: `og_image`, `featured_image_caption`, `featured_image_alt`.
   - Composite Indexes:
     - `idx_posts_status_cat_date` ON `(status, category, created_at)`
     - `idx_posts_status_views` ON `(status, views, created_at)`
     - `idx_posts_status_date` ON `(status, created_at)`
     - `idx_posts_status_type_date` ON `(status, type, created_at)`
     - `idx_posts_slug` UNIQUE ON `(slug)`
     - Tambahan migrasi performa: `idx_posts_category_status`, `idx_posts_author_status`, `idx_posts_title`, `idx_posts_type`.
4. **`post_tags`** — Relasi ternormalisasi Many-to-Many tag artikel (anti wildcard `LIKE '%...%'` full-scan):
   - Kolom: `id` (PK), `post_id` (NOT NULL, FK -> `posts.id ON DELETE CASCADE`), `tag_slug` (NOT NULL), `created_at`.
   - Indexes: `idx_post_tags_slug_date` ON `(tag_slug, created_at)`, `idx_post_tags_post_id` ON `(post_id)`.
5. **`pages`** — Halaman statis & kanvas Theme Builder (Puck JSON):
   - Kolom: `id` (PK), `title`, `slug` (UNIQUE), `body`, `excerpt`, `meta_title`, `meta_description`, `status` (default `'publish'`), `featured_image`, `layout` (default `'standard'`), `views` (default `0`), `author_id` (FK -> `users.id`), `created_at`, `updated_at`.
   - Indexes: `idx_pages_status_slug` ON `(status, slug)`, `idx_pages_views` ON `(views)`.
6. **`contents`** — Entitas konten generik lintas tipe & atribut JSON:
   - Kolom: `id` (PK), `title`, `slug` (UNIQUE), `body`, `type` (default `'post'`), `status` (default `'draft'`), `author_id`, `category`, `tags`, `featured_image`, `wp_id`, `old_url`, `attributes`, `created_at`, `updated_at`.
   - Indexes: `idx_contents_status_type_date` ON `(status, type, created_at)`, `idx_contents_slug` UNIQUE ON `(slug)`.
7. **`comments`** — Komentar terautentikasi (Anti-Impersonation terikat JWT `user_id`):
   - Kolom: `id` (PK), `post_id` (NOT NULL, FK -> `posts.id ON DELETE CASCADE`), `user_id` (NOT NULL, FK -> `users.id ON DELETE CASCADE`), `content` (NOT NULL), `status` (default `'approved'`), `created_at`.
   - Index: `idx_comments_post_status` ON `(post_id, status, created_at)`.

### 2.3 Media, Navigasi, Pengaturan & Ekstensi
8. **`media_meta`** — Metadata berkas aset Cloudflare R2:
   - Kolom: `id` (PK), `key` (NOT NULL), `url` (NOT NULL), `type`, `size`, `alt`, `title`, `description`, `caption`, `created_at`.
   - Indexes: `idx_media_meta_key` ON `(key)`, `idx_media_meta_created` ON `(created_at DESC)`.
9. **`settings`** — Pengaturan global situs (`key` PK, `value`).
10. **`options`** — Opsi sistem dengan flag autoload (`key` PK, `value`, `autoload` default `0`; index `idx_options_autoload`).
11. **`menus`** — Struktur navigasi dinamis (`id` PK, `label`, `url`, `order_num` default `0`, `parent_id`; index `idx_menus_order`).
12. **`themes`** — Registri tema aktif (`id` PK, `name`, `description`, `author`, `version`, `active` default `0`).
13. **`plugins`** — Registri plugin fail-closed (`id` PK, `name`, `description`, `author`, `version`, `active` default `0`; hanya `content-plugin` default `1`).

### 2.4 Statistik & Pelacakan Sistem
14. **`visitors`** — Pelacak pengunjung aktif (`ip` PK, `last_seen`; index `idx_visitors_last_seen`).
15. **`daily_stats`** — Rekap statistik harian (`date` PK, `views` default `0`, `visitors` default `0`, `updated_at`; index `idx_daily_stats_date`).
16. **`system_migrations`** — Tabel pelacak versi migrasi inti pada `packages/db/src/migration-runner.ts` (`id` PK, `version`, `description`, `applied_at`).

---

## 3. Skema Modular Multi-Language / i18n (`packages/db/src/schema-i18n.ts`)

```typescript
import { sqliteTable, text, integer } from "drizzle-orm/sqlite-core";

export const locales = sqliteTable("locales", {
  code: text("code", { length: 10 }).primaryKey(), // 'id', 'en', 'ar'
  name: text("name", { length: 50 }).notNull(),
  direction: text("direction", { length: 3 }).default("ltr"), // 'ltr' | 'rtl'
  isDefault: integer("is_default").default(0),
  isActive: integer("is_active").default(1),
});

export const translationGroups = sqliteTable("translation_groups", {
  id: text("id", { length: 36 }).primaryKey(),
  type: text("type", { length: 20 }).notNull(), // 'post' | 'page' | 'block'
  createdAt: text("created_at").notNull(),
});
```

---

## 4. Skema Dynamic Collections & `_plugin_migrations` (Fase 3)

Tanpa memodifikasi `packages/db/src/schema.ts` yang terkunci di `core-lock.json`, setiap koleksi plugin (`defineCollection()`) menghasilkan tabel fisik berprefiks `col_<slug>` beserta indeks komposit deterministik melalui `packages/db/src/collections/plugin-migrations.ts`:

```sql
CREATE TABLE IF NOT EXISTS _plugin_migrations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  collection_name TEXT NOT NULL UNIQUE,
  schema_hash TEXT NOT NULL,
  applied_at TEXT NOT NULL
);
```

- Aturan penamaan tabel wajib `^col_[a-z][a-z0-9_]{1,40}$` dan menolak nama tabel inti terproteksi.
- Setiap tabel koleksi otomatis dilengkapi kolom audit (`id`, `created_by`, `created_at`, `updated_at`, `deleted_at`) dan indeks aktif `idx_col_<slug>_active_id ON col_<slug>(deleted_at, id DESC)`.

---

## 5. Skema Log Antrean & Webhook Asinkron (`packages/db/src/queues/schema-jobs.ts`)

```sql
CREATE TABLE IF NOT EXISTS _webhook_delivery_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event TEXT NOT NULL,
  endpoint_url TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  http_status INTEGER NOT NULL DEFAULT 0,
  duration_ms INTEGER NOT NULL DEFAULT 0,
  attempt INTEGER NOT NULL DEFAULT 1,
  error_message TEXT,
  payload_json TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_webhook_delivery_logs_status_id
  ON _webhook_delivery_logs(status, id DESC);
```

- Menggunakan *Keyset Cursor Pagination* (`WHERE id < ? ORDER BY id DESC LIMIT N+1`) serta *auto-pruning* retensi (`LIMIT 500` per batch) agar penyimpanan D1 tidak membengkak.

---

## 6. Aturan Zero-Overquota & Indeks Komposit Cloudflare D1

Untuk menjaga kuota Cloudflare D1 (batas Free: 5 Juta *Rows Read*/hari & 100 Ribu *Rows Written*/hari):

1. **Multi-Tier Caching (`L1 RAM` ➔ `L2 Workers KV` ➔ `D1 Index Seek`):** Rute publik (`/`, `/berita`, `/tag/:slug`, `/search`, `/api/public/*`) diserap oleh KV cache sehingga *cache hit* menghasilkan **0 D1 rows read**.
2. **Lookahead Pagination (`LIMIT N+1`) & Zero Live `COUNT(*)`:** Seluruh daftar konten publik maupun log webhook menentukan `hasNextPage` lewat `LIMIT limit + 1` tanpa mengeksekusi live `COUNT(*)`.
3. **Zero Wildcard `LIKE '%...%'` pada Tabel Besar:** Filter tag wajib menggunakan *Indexed JOIN* pada tabel `post_tags` melalui `idx_post_tags_slug_date`.
4. **D1 Telemetry Exemption (`ERR-012`):** Mutasi telemetri berfrekuensi tinggi (`views + 1`, `visitors`, `daily_stats`) dibuffer di RAM/KV atau diarahkan ke MySQL via Hyperdrive (`ssl: false`, `ERR-011`) dan tidak boleh memicu *write amplification* pada D1.
5. **Zero Destructive DDL:** Seluruh inisialisasi & migrasi skema (`packages/db/src/schema.sql`, `init.ts`, `migration-runner.ts`) bersifat 100% idempoten (`CREATE TABLE IF NOT EXISTS` / `ALTER TABLE ADD COLUMN` aman) dan melarang keras `DROP TABLE`.

> 📖 **Referensi Tambahan:**
> - [DB_ARCHITECT_ZERO_READ_WORKERS_PAGES.md](./DB_ARCHITECT_ZERO_READ_WORKERS_PAGES.md)
> - [ZERO_OVERQUOTA_ROADMAP_AND_DB_ARCHITECTURE.md](./ZERO_OVERQUOTA_ROADMAP_AND_DB_ARCHITECTURE.md)
> - [DUAL_LAYER_D1_AND_HYPERDRIVE_ARCHITECTURE_STANDARDS.md](./DUAL_LAYER_D1_AND_HYPERDRIVE_ARCHITECTURE_STANDARDS.md)

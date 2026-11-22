# 🔒 ARSITEKTUR PENGUNCIAN PENUH CORE `cmsMu` (`CORE LOCK` v2 — ZERO-TOUCH EXTENSIBILITY)

Dokumen ini adalah **Kontrak Batas Mutlak (Immutable Core vs Zero-Touch Extensible Zone)** bagi seluruh developer dan agen AI yang bekerja di repositori **Core cmsMu** maupun **Tenant Runtime (`cmsMu-go`)**.

---

## 1. Prinsip Mutlak: Seluruh Core Terkunci Penuh, Semua Kustomisasi di Zona Ekstensi

1. **Segel Kriptografis Penuh + Anti-Injection Guard (`core-lock.json` v2):**
   - Seluruh berkas **Zona A (Core `cmsMu`)** dikunci dengan hash **SHA-256** di [`core-lock.json`](../core-lock.json) dan dijaga oleh 2 lapis proteksi pada [`scripts/verify-core-lock.mjs`](../scripts/verify-core-lock.mjs):
     - **Lapis 1 (SHA-256 Integrity):** Perubahan 1 byte atau penghapusan 1 berkas Core langsung memicu `EXIT 1`.
     - **Lapis 2 (Anti-Injection Directory Guard):** Penambahan berkas baru/liar di dalam direktori Core terkunci (`ERR_CORE_UNAUTHORIZED_INJECTION`) langsung memicu `EXIT 1`.
   - Verifikasi berjalan otomatis di `pnpm run check:lock`, `pnpm run check:packages`, `pnpm run ci:check`, `pnpm run predeploy`, `cmsmu doctor`, serta sandbox installer ekstensi (`packages/core/src/registry/core-boundary.ts`).

2. **Penambahan Fitur / Modul Kustom 100% Zero-Touch Core:**
   - Menambahkan fitur baru, API publik/privat, halaman SSR publik, tabel D1 + Auto-CRUD + SDUI, menu & halaman Admin, hook lifecycle, queue job, maupun tema publik **TIDAK PERNAH MENYENTUH 1 FILE CORE PUN**.

---

## 2. Peta 2 Zona Mutlak

### 🔒 Zona A — Immutable Locked Core (DILARANG KERAS Disentuh untuk Custom Fitur)

| Lapisan Core | Direktori / Berkas Terkunci Penuh |
| :--- | :--- |
| **Kernel, Security, Collections, Hooks, Queues, Webhooks, Registry** | `packages/core/src/**` |
| **Database Schema, Drizzle ORM, Migrations, Query Guard, Hyperdrive** | `packages/db/src/**` |
| **SDUI Schema Engine** | `packages/schema-sdui/src/**` |
| **Edge Runtime, Auth/RBAC, Storage, Admin Registry, Addons, Modules** | `apps/cms-api/src/{index,worker,types,migration}.ts`<br>`apps/cms-api/src/{core,middleware,storage,registry,services,addons,modules}/**`<br>`apps/cms-api/src/plugins/index.ts`<br>`apps/web/src/utils/honoHandler.ts` |
| **Core Theme Contract & Default Theme** | `apps/cms-api/src/themes/{types.ts,registry.ts,default/**}` |
| **8 Built-in Platform Plugins** | `apps/cms-api/src/plugins/{analytics,byoc-deployer,collections,content,extensions-market,hyperdrive-engine,queues,theme-editor}/**` |

> *Catatan `cmsMu-go`:* Saat rilis *upstream* (`scripts/push-to-git-upstream.mjs`), modul Control Plane (`byoc-deployer`, `schema-deployer.ts`, `deployer.ts`) dibersihkan dan `core-lock.json` disegel ulang secara otomatis untuk *snapshot* Tenant Runtime.

### 🔓 Zona B — Zero-Touch Extensible Zone (100% TERBUKA untuk Fitur & Modul Kustom)

| Jalur Ekstensi | Lokasi Kerja Developer / Agen | Kemampuan (0 Sentuhan Core) |
| :--- | :--- | :--- |
| **Custom Plugin / Modul Fitur** | `apps/cms-api/src/plugins/<nama-plugin>/` | • Protected API `/api/plugins/<id>/*` (auto `authMiddleware` + `isPluginActive`)<br>• Public API `/api/public/plugins/<id>/*` (auto public + `isPluginActive`)<br>• Public SSR Pages (`/ppdb`, `/shop`, `/donasi` — selalu dimount **SEBELUM** catch-all `content-plugin` `/:slug`!)<br>• Admin Sidebar Menu, View, Client Script, & `window.__CMS_PLUGIN_EXTENSIONS`<br>• Dynamic Collections `defineCollection()` (DDL `col_<slug>`, Auto-CRUD, SDUI)<br>• `kernelHooks.addFilter/addAction` & Queues/Webhooks |
| **Custom Tema Publik** | `apps/cms-api/src/themes/<nama-tema>/` | Implementasi penuh `ThemeStructure` + `theme.json`, otomatis muncul di Admin → Themes |
| **Auto-Generated & Boilerplate** | `apps/cms-api/src/plugins/registry.generated.ts`<br>`apps/cms-api/src/themes/registry.generated.ts`<br>`apps/cms-api/src/plugins/{starter,collections-demo}/**`<br>`apps/cms-api/src/themes/starter/**` | Di-generate otomatis oleh `pnpm run generate:registries` |
| **Standalone Downstream Apps & SDK** | `createCmsMuApp()` (`@cmsmu/core`, `@cmsmu/db`, `@cmsmu/sdk*`, `create-cmsmu`) | Membangun portal/ERP/newsroom terpisah sebagai *npm consumer* tanpa *fork* Core |

---

## 3. Alur Resmi Menambah Fitur / Modul Baru (Zero-Touch Core)

1. Buat direktori baru di `apps/cms-api/src/plugins/<nama-fitur>/` (atau pakai `cmsmu make:plugin <nama-fitur>`).
2. Buat `plugin.json` + `index.ts` (opsional `router.ts`, `view.ts`, `collections.ts`).
3. Jalankan:
   ```bash
   pnpm run generate:registries
   pnpm run check:lock
   ```
4. Pastikan `pnpm run check:lock` melaporkan **`100% utuh & terkunci`**.

---

## 4. Perintah Verifikasi & Pembukaan Segel

- **Verifikasi Gembok Penuh Core:**
  ```bash
  pnpm run check:lock
  ```
- **Perbarui Segel Core (HANYA atas perintah eksplisit User saat upgrade resmi Core Engine):**
  ```bash
  pnpm run core:relock
  ```

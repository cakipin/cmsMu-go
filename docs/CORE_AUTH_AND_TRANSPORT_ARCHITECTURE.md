# 🏛️ ARSITEKTUR RESMI CORE AUTH, SESSION & TRANSPORT FRAMEWORK CMSMU

Dokumen ini adalah kontrak arsitektur permanen untuk seluruh modul inti (**Core**) maupun ekstensi (**Addon / Plugin / Visual Builder**) di dalam ekosistem **CMSMu Core Framework**.

Seluruh perubahan kode pada Admin UI, Editor Standalone, Plugin Client View, maupun Backend Auth Middleware **WAJIB mematuhi 4 pilar arsitektur** di bawah ini dan lolos pengujian otomatis `tests/core-framework-fitness.test.mjs`.

---

## 1. Pilar 1 — Backend Canonical Auth & Single Token Extractor

* **Single Source of Truth:** `extractAuthToken(c)` dan `resolveVerifiedUser(c)` di `apps/cms-api/src/middleware/rbac.ts`.
* `apps/cms-api/src/middleware/auth.ts` (`authMiddleware` & `adminOnlyMiddleware`) wajib mendelegasikan ekstraksi token ke `extractAuthToken(c)` serta menormalisasi peran dengan `normalizeUserRole()`.
* **Aturan Ekstraksi Token:**
  1. Prioritas `Authorization: Bearer <jwt>` hanya jika token non-kosong dan bukan string literal `"null"` / `"undefined"`.
  2. Jika header kosong/tidak valid, fallback otomatis ke Cookie `HttpOnly` `labmu_token`.
  3. Verifikasi tanda tangan kriptografi **HMAC-SHA256 (`HS256`)** menggunakan secret tervalidasi (`getJwtSecret(c.env)`).
* **Cookie Sesi Resmi:** `Set-Cookie: labmu_token=<JWT>; Path=/; HttpOnly; SameSite=Strict; Secure; Max-Age=2592000`.
* **Logout Terpusat:** `POST /api/users/logout` dan `POST /api/users/login/clear` (whitelisted pada `/api/*` agar sesi kadaluwarsa tetap dapat dibersihkan) menghapus cookie `HttpOnly` dengan `Max-Age=0`.

---

## 2. Pilar 2 — SSR Edge Auth Gate & `window.__CMS_BOOTSTRAP__`

* **Implementasi:** `apps/cms-api/src/modules/admin/session-guard.ts` (`resolveAdminSsrSession(c)`), dipasang pada:
  - `GET /admin` dan `GET /admin/:view` (selain `login`) di `apps/cms-api/src/index.ts`.
  - `GET /admin/`, `GET /admin/:type/new`, `GET /admin/:type/:id/edit` di `apps/cms-api/src/modules/admin/admin.router.ts`.
* **Perilaku Deterministik (0 D1 Read untuk Verifikasi JWT):**
  1. **Anonim / Token Invalid / Expired:** Mengembalikan **HTTP 302** ke `/admin/login?redirect=<encodedRelativePath>` dengan header `Cache-Control: private, no-store, no-cache, must-revalidate` — **0 byte HTML panel admin bocor ke anonim**.
  2. **Role Non-Staff (`subscriber`):** Mengembalikan **HTTP 302** ke `/@<username>`.
  3. **Role Staff (`superadmin` | `admin` | `editor` | `author`):** Merender HTML dashboard + menyuntikkan payload `window.__CMS_BOOTSTRAP__` yang ter-escape anti-XSS (`serializeBootstrapPayload`) secara sinkron pada frame pertama.
* **Kontrak `window.__CMS_BOOTSTRAP__` (ZERO JWT, ZERO SECRET):**
  ```ts
  interface CmsBootstrapPayload {
    authenticated: boolean;
    coreVersion: string;
    user: {
      id: number;
      username: string;
      name: string;
      email: string;
      role: "superadmin" | "admin" | "editor" | "author" | "subscriber";
      avatar: string;
    } | null;
    activePlugins: Record<string, boolean>; // fail-closed map dari D1 / WeakMap RAM cache 15s
  }
  ```

---

## 3. Pilar 3 — Unified Core HTTP Transport (`window.cmsApi`)

* **Implementasi:** `apps/cms-api/src/modules/admin/ui/core-client.ts` (disuntikkan global ke seluruh halaman `/admin/*` melalui `view.ts` dan standalone editor melalui `editor.page.ts`).
* **Antarmuka Resmi:**
  - `window.cmsApi.request(url, options)`
  - `window.cmsApi.get(url, options)`
  - `window.cmsApi.post(url, body, options)`
  - `window.cmsApi.put(url, body, options)`
  - `window.cmsApi.patch(url, body, options)`
  - `window.cmsApi.delete(url, body, options)`
  - `window.cmsApi.upload(url, formData, options)`
  - `window.cmsApi.logout()`
  - `window.cmsApi.getBootstrap()` / `window.cmsApi.isPluginActive(id)`
* **Delegasi `this._fetch(...)`:** `core.logic.ts:_fetch` mendelegasikan 100% panggilan ke `window.cmsApi.request()`.
* **Jaminan Transport:**
  - Selalu mengirim `credentials: "include"` (sesi cookie `HttpOnly` otomatis dikirim browser).
  - Menyetel `Content-Type: application/json` secara otomatis kecuali bila body berupa `FormData` / `Blob`.
  - Membuang header `Authorization: Bearer null` / `Bearer undefined` secara defensif.
  - Penanganan HTTP `401` terpusat dengan guard anti-redirect-storm (maksimal 1 redirect ke `/admin/login?redirect=...`).

---

## 4. Pilar 4 — Pantangan Keras & CI Architectural Fitness Gate

Setiap pengembang modul Core maupun Plugin **WAJIB** mematuhi larangan berikut (diverifikasi otomatis oleh `tests/core-framework-fitness.test.mjs`):

1. **DILARANG** membaca atau menulis token autentikasi (`labmu_token`, `admin_token`) ke `localStorage`, `sessionStorage`, atau `document.cookie` dari JavaScript browser.
2. **DILARANG** memasang *shim* pembajakan `Storage.prototype` (`view.ts`).
3. **DILARANG** menulis guard `if (!token) return` di modul Admin UI, Editor, Addon, Plugin, atau Visual Builder.
4. **WAJIB** menggunakan `window.cmsApi.*` (atau `this._fetch(...)` pada modul logic Alpine) untuk seluruh panggilan `/api/*` di Panel Admin & Plugin, serta `credentials: "include"` pada komponen React/Astro (`/theme-editor`).
5. **WAJIB** lolos `node --test tests/core-framework-fitness.test.mjs` (Static Fitness Gate + Full-Cycle `HttpOnly` E2E Test untuk 14 endpoint Core) sebelum deploy ke Staging.

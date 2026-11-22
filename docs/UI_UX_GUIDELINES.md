# Panduan UI/UX & Standar Desain (Semantic Tokens & Anti-Slop Design)
## Core cmsMu: Edge-Native Application Framework & Headless CMS

Dokumen ini memuat standar desain antarmuka pengguna (UI), arsitektur *Semantic Design Tokens* (Mode Siang & Malam WCAG AA), aturan *Collapsible Dual-State Rail Sidebar*, *4 UI States*, *SafeArea Mobile*, serta sistem *In-System Modal/Toast* untuk seluruh modul Admin SPA, Visual Builder, dan Tema Publik di ekosistem **Core cmsMu**.

---

## 1. Arsitektur Token Desain (*Semantic CSS Variables*)

Dilarang menggunakan kode warna *hardcoded hex* di dalam komponen UI. Seluruh komponen wajib mengacu pada *Semantic Design Tokens* yang terpusat pada `packages/ui/src/tokens/tokens.css` dan `apps/cms-api/src/modules/admin/ui/blocks/styles.ts`:

```css
:root {
  /* Mode Siang (Light Theme — Kontras >= 4.5:1 WCAG AA) */
  --bg-canvas: #f8fafc;           /* Latar belakang halaman */
  --bg-surface: #ffffff;          /* Card, Panel, Sidebar */
  --bg-surface-elevated: #ffffff; /* Modal, Dropdown, Floating Popover */

  --border-subtle: #e2e8f0;       /* Garis pemisah halus */
  --border-strong: #cbd5e1;       /* Garis fokus / border input */

  --text-primary: #0f172a;        /* Judul utama & heading */
  --text-secondary: #475569;      /* Body text & deskripsi */
  --text-muted: #64748b;          /* Placeholder, timestamp, metadata */

  /* Brand Accent (Dapat Dikustomisasi Dinamis via Settings/Theme) */
  --accent-primary: #0a6134;
  --accent-hover: #084d29;
  --accent-surface: #e8f5e9;

  --danger: #dc2626;
  --warning: #d97706;
  --success: #16a34a;
}

[data-theme='dark'] {
  /* Mode Malam (Dark Theme — Deep Slate) */
  --bg-canvas: #090d16;
  --bg-surface: #111827;
  --bg-surface-elevated: #1f2937;

  --border-subtle: #1e293b;
  --border-strong: #334155;

  --text-primary: #f8fafc;
  --text-secondary: #94a3b8;
  --text-muted: #64748b;

  --accent-primary: #10b981;
  --accent-hover: #34d399;
  --accent-surface: #064e3b;
}
```

---

## 2. Standar Sidebar Admin SPA (*Collapsible Dual-State Rail*)

Sidebar panel admin dirancang dengan dua status visual yang selalu menjaga akses navigasi:

```
Expanded State (~240-260px)                 Collapsed State (~64-72px Rail)
┌─────────────────────────┐                 ┌──────┐
│ [Logo] Site Title (DB)  │                 │ [L]  │
├─────────────────────────┤                 ├──────┤
│ Dashboard               │  ──[Toggle]──►  │ [🏠] │ ──► [Tooltip: Dashboard]
│ Konten & Halaman        │                 │ [📝] │
│ Galeri Media            │                 │ [🖼️] │
│ Ekstensi & Plugin       │                 │ [🔌] │
│ Pengaturan Situs        │                 │ [⚙️] │
├─────────────────────────┤                 ├──────┤
│ Profil Staff (Bootstrap)│                 │ [👤] │
└─────────────────────────┘                 └──────┘
```

### Aturan Spesifikasi:
1. **Status Terbuka (*Expanded*, `240px–260px`):** Menampilkan logo/judul situs dinamis dari database (`settings`), label menu lengkap, dan strip profil pengguna dari `window.__CMS_BOOTSTRAP__`.
2. **Status Tertutup (*Collapsed*, `64px–72px`):** Sidebar tidak menghilang total, melainkan menyusut menjadi **Icon-Only Rail** simetris berpusat di tengah dengan *floating tooltip* saat ikon di-hover.
3. **Transisi Animasi Halus:**
   ```css
   transition: width 0.25s cubic-bezier(0.4, 0, 0.2, 1);
   ```
4. **Zero Hardcode (SOP 13):** Nama situs, logo, menu navigasi, dan daftar plugin wajib bersumber dari database / `window.__CMS_BOOTSTRAP__`, bukan teks statis hardcode.

---

## 3. Kelengkapan Wajib *4 UI States* & Mikro-Interaksi

Setiap halaman/modul data dinamis (Posts, Pages, Media, Users, Comments, Dynamic Collections, Webhooks) wajib menyediakan 4 state eksplisit:

1. **Loading State:** Skeleton/spinner proporsional yang tidak menyebabkan pergeseran tata letak (*Zero CLS*).
2. **Empty State:** Pesan informatif ramah pengguna beserta tombol aksi utama (*CTA*) untuk membuat data pertama.
3. **Error State:** Pesan galat kontekstual yang jelas beserta tombol **Coba Lagi (*Retry*)**.
4. **Success State:** Tampilan tabel/kartu responsif rapi pada *8-point grid*.

### Standar Pop-up & Dialog (SOP 16):
- **HARAM** menggunakan dialog bawaan browser (`window.alert()`, `window.confirm()`, `window.prompt()`).
- Seluruh notifikasi status wajib menggunakan **Floating Toast** (`window.showToast(message, type, duration)`).
- Seluruh aksi destruktif (hapus post, hapus media, hapus user, nonaktifkan plugin) wajib menggunakan **In-System Confirmation Modal** dengan tombol `[Batal]` dan `[Ya, Lanjutkan]`.

---

## 4. Responsivitas Mobile (`360x800`), SafeArea & Pull-to-Refresh (SOP 9)

1. **Zero Horizontal Overflow:** Seluruh tabel admin, formulir editor, dan pratinjau halaman publik wajib bersih dari *horizontal overflow* pada viewport sempit `360x800`, dengan target sentuh tombol minimal `48x48px`.
2. **SafeArea Bottom Insets:** Tombol aksi utama (*Submit / Simpan / Publikasikan*) di bagian bawah layar mobile maupun klien native (`apps/mobile-react-native`, Flutter) wajib memberi ruang *SafeArea* bawah (`padding-bottom: env(safe-area-inset-bottom)` / minimal `32px` di akhir area *scrollable*) agar tidak tertutup tombol navigasi 3-tombol atau *gesture bar* Android/iOS.
3. **Pull-to-Refresh:** Seluruh layar daftar konten dinamis pada klien mobile wajib membungkus area *scroll* dengan *Pull-to-Refresh* (`RefreshControl` / `RefreshIndicator`) agar pengguna dapat memuat ulang data kapan saja.
4. **Dukungan Multi-Bahasa & RTL (`dir="rtl"`):** Layout tema publik, Next.js Portal, dan klien mobile wajib menghormati arah baca `ltr` (`id`, `en`) maupun `rtl` (`ar`) berdasarkan metadata tabel `locales`.

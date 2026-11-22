/**
 * 🎨 In-Admin Extension Store SPA View (Public Registry & Installed Manager)
 *
 * Mematuhi standar @ui-ux-engineer:
 * - 100% Semantic CSS Tokens (`var(--bg-canvas)`, `var(--bg-surface)`, `var(--bg-surface-elevated)`, `var(--text-primary)`, `var(--text-secondary)`, `var(--border-subtle)`, `var(--border-strong)`, `var(--accent-primary)`)
 * - 4 UI States (Loading, Empty, Error, Success) berbasis Reactive Alpine State (`x-data="createExtensionsMarketState()"`)
 * - Touch targets >= 48px, SafeArea 360x800 responsive
 * - In-System Modal dengan `<template x-teleport="body">` (`z-[999999]`, `m-0`) & Toast (Zero native alert/confirm/prompt)
 * - Transparansi Penuh V8 Isolate: membedakan aktivasi 1-Click modul terbundel vs perintah CLI `npx cmsmu ext:install <id>`
 */

export const extensionsMarketView = /* html */ `
<script>
window.createExtensionsMarketState = function() {
  return {
    activeTab: 'catalog',
    uiState: 'loading',
    errorMessage: '',
    searchQuery: '',
    filterType: '',
    catalogItems: [],
    installedItems: [],
    pendingInstallItem: null,
    cliCommandInstruction: '',
    modalOpen: false,
    isSubmitting: false,
    toastMessage: '',
    toastType: 'success',

    showToast(msg, type = 'success') {
      this.toastMessage = msg;
      this.toastType = type;
      setTimeout(() => {
        if (this.toastMessage === msg) this.toastMessage = '';
      }, 4000);
    },

    getAuthHeaders() {
      const token = typeof window.getCmsToken === 'function' ? window.getCmsToken() : '';
      const headers = { 'Content-Type': 'application/json' };
      if (token) headers['Authorization'] = 'Bearer ' + token;
      return headers;
    },

    async initExtensionsMarket() {
      await this.refresh();
    },

    async switchTab(tab) {
      this.activeTab = tab;
      await this.refresh();
    },

    async refresh() {
      if (this.activeTab === 'catalog') {
        await this.loadCatalog();
      } else {
        await this.loadInstalled();
      }
    },

    async loadCatalog() {
      this.uiState = 'loading';
      this.errorMessage = '';
      try {
        const url = '/api/plugins/extensions-market/catalog?q=' +
          encodeURIComponent(this.searchQuery || '') +
          '&type=' +
          encodeURIComponent(this.filterType || '');
        const res = await fetch(url, {
          credentials: 'include',
          headers: this.getAuthHeaders(),
        });
        const json = await res.json();
        if (!res.ok || !json.success) {
          this.uiState = 'error';
          this.errorMessage = json.error || 'Gagal memuat katalog ekstensi.';
          return;
        }
        this.catalogItems = Array.isArray(json.data) ? json.data : [];
        this.uiState = this.catalogItems.length === 0 ? 'empty' : 'success';
      } catch (err) {
        this.uiState = 'error';
        this.errorMessage = err.message || 'Kesalahan jaringan saat memuat katalog.';
      }
    },

    async loadInstalled() {
      this.uiState = 'loading';
      this.errorMessage = '';
      try {
        const res = await fetch('/api/plugins/extensions-market/installed', {
          credentials: 'include',
          headers: this.getAuthHeaders(),
        });
        const json = await res.json();
        if (!res.ok || !json.success) {
          this.uiState = 'error';
          this.errorMessage = json.error || 'Gagal memuat daftar ekstensi terpasang.';
          return;
        }
        this.installedItems = Array.isArray(json.data) ? json.data : [];
        this.uiState = this.installedItems.length === 0 ? 'empty' : 'success';
      } catch (err) {
        this.uiState = 'error';
        this.errorMessage = err.message || 'Gagal memuat daftar ekstensi terpasang.';
      }
    },

    openInstallModal(item) {
      if (!item) return;
      this.pendingInstallItem = item;
      this.cliCommandInstruction = item.cliCommand || ('npx cmsmu ext:install ' + item.id);
      this.modalOpen = true;
    },

    closeModal() {
      this.modalOpen = false;
      this.pendingInstallItem = null;
      this.cliCommandInstruction = '';
    },

    async copyCliCommand() {
      if (!this.cliCommandInstruction) return;
      try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          await navigator.clipboard.writeText(this.cliCommandInstruction);
          this.showToast('Perintah CLI disalin: ' + this.cliCommandInstruction, 'success');
        } else {
          this.showToast('Salin perintah: ' + this.cliCommandInstruction, 'success');
        }
      } catch (_) {
        this.showToast('Salin perintah: ' + this.cliCommandInstruction, 'success');
      }
    },

    async confirmInstall() {
      if (!this.pendingInstallItem || this.isSubmitting) return;
      const item = this.pendingInstallItem;
      this.isSubmitting = true;
      try {
        const res = await fetch('/api/plugins/extensions-market/install', {
          method: 'POST',
          credentials: 'include',
          headers: this.getAuthHeaders(),
          body: JSON.stringify({ id: item.id }),
        });
        const json = await res.json();
        if (res.ok && json.success) {
          if (json.installMode === 'cli_required') {
            this.cliCommandInstruction = json.cliCommand || ('npx cmsmu ext:install ' + item.id);
            this.showToast(json.message || 'Jalankan perintah CLI untuk memasang kode ekstensi.', 'success');
            return;
          }
          this.closeModal();
          this.showToast(json.message || 'Ekstensi berhasil diaktifkan.', 'success');
          await this.refresh();
        } else {
          this.closeModal();
          this.showToast(json.error || 'Gagal memproses ekstensi.', 'error');
        }
      } catch (err) {
        this.closeModal();
        this.showToast(err.message || 'Kesalahan jaringan saat instalasi.', 'error');
      } finally {
        this.isSubmitting = false;
      }
    },

    async toggleExt(row) {
      if (!row || this.isSubmitting) return;
      const nextStatus = row.status === 'active' ? 'inactive' : 'active';
      this.isSubmitting = true;
      try {
        const res = await fetch('/api/plugins/extensions-market/toggle', {
          method: 'POST',
          credentials: 'include',
          headers: this.getAuthHeaders(),
          body: JSON.stringify({ id: row.id, type: row.type || 'plugin', status: nextStatus }),
        });
        const json = await res.json();
        if (res.ok && json.success) {
          this.showToast('Status ekstensi ' + row.id + ' diubah ke ' + nextStatus + '.', 'success');
          await this.loadInstalled();
        } else {
          this.showToast(json.error || 'Gagal mengubah status ekstensi.', 'error');
        }
      } catch (err) {
        this.showToast(err.message || 'Gagal menghubungi server.', 'error');
      } finally {
        this.isSubmitting = false;
      }
    }
  };
};
</script>

<div id="view-extensions-market"
     x-data="createExtensionsMarketState()"
     x-init="initExtensionsMarket()"
     style="color: var(--text-primary);"
     class="space-y-6 pb-12 max-w-full overflow-x-hidden">

  <!-- IN-SYSTEM TOAST -->
  <div x-show="toastMessage" x-cloak
       role="status"
       aria-live="polite"
       x-transition:enter="transition ease-out duration-200"
       x-transition:enter-start="opacity-0 translate-y-2"
       x-transition:enter-end="opacity-100 translate-y-0"
       x-transition:leave="transition ease-in duration-150"
       x-transition:leave-start="opacity-100 translate-y-0"
       x-transition:leave-end="opacity-0 translate-y-2"
       style="background: var(--bg-surface-elevated); border-color: var(--border-strong); color: var(--text-primary);"
       class="fixed bottom-8 right-6 z-[999995] flex items-center gap-3 px-4 py-3.5 rounded-xl border shadow-2xl text-xs font-bold max-w-sm">
    <i aria-hidden="true" :class="toastType === 'success' ? 'fas fa-check-circle text-emerald-500 text-base' : 'fas fa-exclamation-triangle text-rose-500 text-base'"></i>
    <span x-text="toastMessage" class="leading-snug"></span>
  </div>

  <!-- HEADER BANNER -->
  <div style="background: var(--bg-surface); border-color: var(--border-subtle);"
       class="p-5 sm:p-6 rounded-2xl border shadow-xs flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
    <div class="space-y-1.5">
      <div class="inline-flex items-center gap-2 px-2.5 py-1 rounded-full text-[11px] font-bold uppercase tracking-wider"
           style="background: var(--bg-canvas); border: 1px solid var(--border-subtle); color: var(--accent-primary);">
        <i class="fas fa-store" aria-hidden="true"></i>
        <span>Extension Registry (Dynamic DB &amp; Zero-Trust SHA-256)</span>
      </div>
      <h2 style="color: var(--text-primary);" class="text-lg sm:text-xl font-extrabold tracking-tight m-0 flex items-center gap-2.5">
        <i class="fas fa-cubes" aria-hidden="true" style="color: var(--accent-primary);"></i>
        <span>Extension Store &amp; Marketplace</span>
      </h2>
      <p style="color: var(--text-secondary);" class="text-xs m-0 leading-relaxed">
        Aktifkan modul terbundel secara instan atau pasang paket eksternal terverifikasi SHA-256 melalui CLI resmi tanpa menyentuh Core Engine.
      </p>
    </div>

    <div class="flex flex-wrap items-center gap-2.5 shrink-0" role="tablist" aria-label="Mode Tampilan Extension Store">
      <button type="button"
              role="tab"
              :aria-selected="activeTab === 'catalog'"
              @click="switchTab('catalog')"
              :style="activeTab === 'catalog' ? 'background: var(--accent-primary); border-color: var(--accent-primary); color: var(--bg-surface);' : 'background: var(--bg-canvas); border-color: var(--border-strong); color: var(--text-primary);'"
              class="min-h-[48px] px-4 py-2 rounded-xl border text-xs font-bold inline-flex items-center gap-2 active:scale-[0.98] transition-all cursor-pointer">
        <i class="fas fa-compass" aria-hidden="true"></i>
        <span>Katalog Ekstensi</span>
      </button>

      <button type="button"
              role="tab"
              :aria-selected="activeTab === 'installed'"
              @click="switchTab('installed')"
              :style="activeTab === 'installed' ? 'background: var(--accent-primary); border-color: var(--accent-primary); color: var(--bg-surface);' : 'background: var(--bg-canvas); border-color: var(--border-strong); color: var(--text-primary);'"
              class="min-h-[48px] px-4 py-2 rounded-xl border text-xs font-bold inline-flex items-center gap-2 active:scale-[0.98] transition-all cursor-pointer">
        <i class="fas fa-plug" aria-hidden="true"></i>
        <span>Terpasang di DB</span>
      </button>

      <button type="button"
              @click="refresh()"
              aria-label="Muat Ulang Data Ekstensi"
              style="background: var(--bg-canvas); border-color: var(--border-strong); color: var(--text-primary);"
              class="min-h-[48px] px-4 py-2 rounded-xl border text-xs font-bold inline-flex items-center gap-2 hover:opacity-90 active:scale-[0.98] transition-all cursor-pointer">
        <i class="fas fa-sync-alt" aria-hidden="true" :class="uiState === 'loading' ? 'fa-spin' : ''"></i>
        <span>Muat Ulang</span>
      </button>
    </div>
  </div>

  <!-- SEARCH & FILTER BAR (Catalog Mode) -->
  <div x-show="activeTab === 'catalog'"
       style="background: var(--bg-surface); border-color: var(--border-subtle);"
       class="p-4 rounded-2xl border shadow-xs flex flex-wrap items-center gap-3">
    <div class="flex-1 min-w-[220px]">
      <label for="ext-search-input" class="sr-only">Cari Ekstensi</label>
      <input id="ext-search-input"
             type="search"
             x-model="searchQuery"
             @input.debounce.250ms="loadCatalog()"
             placeholder="Cari plugin atau tema terverifikasi..."
             aria-label="Cari Ekstensi"
             style="background: var(--bg-canvas); border-color: var(--border-strong); color: var(--text-primary);"
             class="w-full min-h-[48px] px-4 py-2.5 rounded-xl border text-xs sm:text-sm font-medium outline-none focus-visible:ring-2">
    </div>
    <div>
      <label for="ext-type-filter" class="sr-only">Filter Tipe Ekstensi</label>
      <select id="ext-type-filter"
              x-model="filterType"
              @change="loadCatalog()"
              aria-label="Filter Tipe Ekstensi"
              style="background: var(--bg-canvas); border-color: var(--border-strong); color: var(--text-primary);"
              class="min-h-[48px] px-4 py-2.5 rounded-xl border text-xs font-bold outline-none focus-visible:ring-2">
        <option value="">Semua Tipe</option>
        <option value="plugin">Plugin</option>
        <option value="theme">Theme</option>
      </select>
    </div>
  </div>

  <!-- 1. UI STATE: LOADING -->
  <template x-if="uiState === 'loading'">
    <div role="status" aria-live="polite" style="background: var(--bg-surface); border-color: var(--border-subtle);" class="p-6 rounded-2xl border space-y-4">
      <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        <div style="background: var(--bg-canvas);" class="h-44 rounded-2xl animate-pulse"></div>
        <div style="background: var(--bg-canvas);" class="h-44 rounded-2xl animate-pulse"></div>
        <div style="background: var(--bg-canvas);" class="h-44 rounded-2xl animate-pulse"></div>
      </div>
    </div>
  </template>

  <!-- 2. UI STATE: ERROR -->
  <template x-if="uiState === 'error'">
    <div role="alert" aria-live="assertive" style="background: var(--bg-surface); border-color: var(--border-strong);" class="p-8 rounded-2xl border text-center space-y-3">
      <div class="w-12 h-12 rounded-2xl bg-rose-500/10 text-rose-500 flex items-center justify-center mx-auto text-xl">
        <i class="fas fa-exclamation-triangle" aria-hidden="true"></i>
      </div>
      <h3 style="color: var(--text-primary);" class="text-base font-bold m-0">Gagal Memuat Data Ekstensi</h3>
      <p style="color: var(--text-secondary);" class="text-xs m-0 max-w-md mx-auto" x-text="errorMessage"></p>
      <div class="pt-1">
        <button type="button"
                @click="refresh()"
                style="background: var(--accent-primary); color: var(--bg-surface);"
                class="min-h-[48px] px-5 py-2 rounded-xl text-xs font-bold cursor-pointer">
          <i class="fas fa-redo mr-1.5" aria-hidden="true"></i> Coba Lagi
        </button>
      </div>
    </div>
  </template>

  <!-- 3. UI STATE: EMPTY -->
  <template x-if="uiState === 'empty'">
    <div style="background: var(--bg-surface); border-color: var(--border-subtle);" class="p-10 rounded-2xl border text-center space-y-3">
      <div class="w-12 h-12 rounded-2xl flex items-center justify-center mx-auto text-xl"
           style="background: var(--bg-canvas); color: var(--accent-primary);">
        <i class="fas fa-box-open" aria-hidden="true"></i>
      </div>
      <h3 style="color: var(--text-primary);" class="text-base font-bold m-0">Tidak Ada Ekstensi Ditemukan</h3>
      <p style="color: var(--text-secondary);" class="text-xs m-0 max-w-md mx-auto">
        Tidak ada plugin atau tema yang cocok dengan filter pencarian saat ini.
      </p>
    </div>
  </template>

  <!-- 4A. UI STATE: SUCCESS (CATALOG GRID) -->
  <template x-if="uiState === 'success' && activeTab === 'catalog'">
    <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
      <template x-for="item in catalogItems" :key="item.id">
        <div style="background: var(--bg-surface); border-color: var(--border-subtle);"
             class="p-5 rounded-2xl border shadow-xs flex flex-col justify-between gap-4">
          <div class="space-y-2.5">
            <div class="flex items-center justify-between gap-2 flex-wrap">
              <span style="background: var(--bg-canvas); border-color: var(--border-subtle); color: var(--text-secondary);"
                    class="px-2.5 py-1 rounded-full border text-[11px] font-bold uppercase tracking-wider"
                    x-text="item.type + ' · v' + item.version"></span>
              <span style="background: var(--bg-canvas); border-color: var(--border-strong); color: var(--accent-primary);"
                    class="px-2.5 py-1 rounded-full border text-[10px] font-extrabold uppercase tracking-wider"
                    x-text="item.bundled ? 'Bundled Runtime' : 'External CLI'"></span>
            </div>
            <h3 style="color: var(--text-primary);" class="text-base font-extrabold m-0" x-text="item.name"></h3>
            <p style="color: var(--text-secondary);" class="text-xs m-0 leading-relaxed" x-text="item.description"></p>
            <div style="color: var(--text-muted);" class="text-[11px] pt-1">
              Oleh <strong style="color: var(--text-secondary);" x-text="item.author"></strong> &bull; Compat: <span x-text="item.cmsmu_version"></span>
            </div>
          </div>

          <button type="button"
                  @click="openInstallModal(item)"
                  style="background: var(--accent-primary); color: var(--bg-surface);"
                  class="min-h-[48px] w-full px-4 py-2.5 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-2 shadow-sm active:scale-[0.98] transition-all cursor-pointer">
            <i class="fas" aria-hidden="true" :class="item.bundled ? 'fa-bolt' : 'fa-terminal'"></i>
            <span x-text="item.bundled ? 'Aktifkan Modul' : 'Pasang via CLI'"></span>
          </button>
        </div>
      </template>
    </div>
  </template>

  <!-- 4B. UI STATE: SUCCESS (INSTALLED LIST) -->
  <template x-if="uiState === 'success' && activeTab === 'installed'">
    <div style="background: var(--bg-surface); border-color: var(--border-subtle);"
         class="rounded-2xl border shadow-xs overflow-hidden">
      <div class="overflow-x-auto">
        <table class="w-full text-left border-collapse min-w-[560px]">
          <thead>
            <tr style="background: var(--bg-canvas); border-color: var(--border-subtle);" class="border-b">
              <th scope="col" style="color: var(--text-secondary);" class="py-3.5 px-4 text-[11px] font-bold uppercase tracking-wider">ID &amp; Nama Ekstensi</th>
              <th scope="col" style="color: var(--text-secondary);" class="py-3.5 px-4 text-[11px] font-bold uppercase tracking-wider">Tipe</th>
              <th scope="col" style="color: var(--text-secondary);" class="py-3.5 px-4 text-[11px] font-bold uppercase tracking-wider">Versi</th>
              <th scope="col" style="color: var(--text-secondary);" class="py-3.5 px-4 text-[11px] font-bold uppercase tracking-wider">Status</th>
              <th scope="col" style="color: var(--text-secondary);" class="py-3.5 px-4 text-[11px] font-bold uppercase tracking-wider text-right">Aksi</th>
            </tr>
          </thead>
          <tbody>
            <template x-for="row in installedItems" :key="row.type + ':' + row.id">
              <tr style="border-color: var(--border-subtle);" class="border-b last:border-b-0">
                <td class="py-3.5 px-4">
                  <div style="color: var(--text-primary);" class="text-xs font-bold" x-text="row.name"></div>
                  <div style="color: var(--text-muted);" class="text-[11px] font-mono" x-text="row.id"></div>
                </td>
                <td style="color: var(--text-secondary);" class="py-3.5 px-4 text-xs uppercase font-bold" x-text="row.type || 'plugin'"></td>
                <td style="color: var(--text-secondary);" class="py-3.5 px-4 text-xs font-mono" x-text="row.version || '1.0.0'"></td>
                <td class="py-3.5 px-4">
                  <span style="background: var(--bg-canvas); border-color: var(--border-strong); color: var(--text-primary);"
                        class="px-2.5 py-1 rounded-full border text-[11px] font-bold uppercase tracking-wide"
                        x-text="row.status"></span>
                </td>
                <td class="py-2.5 px-4 text-right">
                  <button type="button"
                          @click="toggleExt(row)"
                          :disabled="isSubmitting"
                          style="background: var(--bg-canvas); border-color: var(--border-strong); color: var(--text-primary);"
                          class="min-h-[48px] px-3.5 rounded-xl border text-xs font-bold inline-flex items-center gap-1.5 active:scale-[0.98] transition-all cursor-pointer">
                    <i class="fas fa-power-off" aria-hidden="true" style="color: var(--accent-primary);"></i>
                    <span x-text="row.status === 'active' ? 'Nonaktifkan' : 'Aktifkan'"></span>
                  </button>
                </td>
              </tr>
            </template>
          </tbody>
        </table>
      </div>
    </div>
  </template>

  <!-- IN-SYSTEM CONFIRM INSTALL MODAL (Teleported to body for 100% Viewport Coverage) -->
  <template x-teleport="body">
  <div x-show="modalOpen" x-cloak
       role="dialog"
       aria-modal="true"
       aria-labelledby="ext-modal-title"
       @keydown.escape.window="if (modalOpen) closeModal()"
       x-transition.opacity.duration.200ms
       style="background: color-mix(in srgb, var(--bg-canvas) 75%, transparent); margin: 0 !important;"
       class="fixed inset-0 w-screen h-screen m-0 z-[999999] flex items-center justify-center p-4 backdrop-blur-sm">
    <div @click.away="closeModal()"
         style="background: var(--bg-surface-elevated); border-color: var(--border-strong); color: var(--text-primary);"
         class="w-full max-w-lg rounded-2xl border shadow-2xl overflow-hidden">

      <!-- Modal Header -->
      <div style="background: var(--bg-surface); border-color: var(--border-subtle);"
           class="px-6 py-4 border-b flex items-center justify-between gap-3">
        <div class="flex items-center gap-3">
          <div style="background: var(--bg-canvas); color: var(--accent-primary);"
               class="w-10 h-10 rounded-xl flex items-center justify-center shrink-0">
            <i class="fas fa-shield-alt text-sm" aria-hidden="true"></i>
          </div>
          <div>
            <h3 id="ext-modal-title"
                style="color: var(--text-primary);" class="text-base font-extrabold m-0"
                x-text="pendingInstallItem ? (pendingInstallItem.name + ' (v' + pendingInstallItem.version + ')') : 'Konfirmasi Ekstensi'"></h3>
            <p style="color: var(--text-secondary);" class="text-xs m-0 mt-0.5">Verifikasi integritas kriptografi SHA-256 &amp; sandbox</p>
          </div>
        </div>
        <button type="button"
                @click="closeModal()"
                aria-label="Tutup Modal"
                style="background: var(--bg-canvas); border-color: var(--border-subtle); color: var(--text-secondary);"
                class="min-h-[48px] min-w-[48px] rounded-xl border flex items-center justify-center hover:opacity-80 cursor-pointer">
          <i class="fas fa-times text-xs" aria-hidden="true"></i>
        </button>
      </div>

      <!-- Modal Body -->
      <div style="background: var(--bg-surface-elevated);" class="p-6 space-y-4">
        <p style="color: var(--text-secondary);" class="text-xs sm:text-sm m-0 leading-relaxed"
           x-text="pendingInstallItem ? pendingInstallItem.description : ''"></p>

        <div style="background: var(--bg-canvas); border-color: var(--border-subtle); color: var(--text-secondary);"
             class="p-3.5 rounded-xl border text-xs font-mono break-all space-y-1.5">
          <div><strong>Mode:</strong> <span x-text="pendingInstallItem && pendingInstallItem.bundled ? 'Terbundel di Worker (Aktivasi D1 Langsung)' : 'Eksternal Registry (Ekstraksi via @cmsmu/cli)'"></span></div>
          <div><strong>Permissions:</strong> <span x-text="pendingInstallItem && pendingInstallItem.permissions ? pendingInstallItem.permissions.join(', ') : '-'"></span></div>
          <div><strong>SHA-256:</strong> <span x-text="pendingInstallItem && pendingInstallItem.checksum ? pendingInstallItem.checksum : '-'"></span></div>
        </div>

        <template x-if="pendingInstallItem && !pendingInstallItem.bundled">
          <div style="background: var(--bg-canvas); border-color: var(--border-strong);"
               class="p-3.5 rounded-xl border space-y-2">
            <div style="color: var(--text-primary);" class="text-xs font-bold">
              Perintah Instalasi Sandbox (Terminal Proyek):
            </div>
            <div class="flex items-center justify-between gap-2">
              <code style="color: var(--accent-primary);" class="text-xs font-mono break-all" x-text="cliCommandInstruction"></code>
              <button type="button"
                      @click="copyCliCommand()"
                      style="background: var(--bg-surface); border-color: var(--border-strong); color: var(--text-primary);"
                      class="min-h-[48px] px-3.5 rounded-xl border text-xs font-bold shrink-0 cursor-pointer">
                <i class="fas fa-copy mr-1" aria-hidden="true"></i> Salin
              </button>
            </div>
          </div>
        </template>
      </div>

      <!-- Modal Footer -->
      <div style="background: var(--bg-canvas); border-color: var(--border-subtle);"
           class="px-6 py-4 border-t flex items-center justify-end gap-2.5">
        <button type="button"
                @click="closeModal()"
                style="background: var(--bg-surface); border-color: var(--border-strong); color: var(--text-primary);"
                class="min-h-[48px] px-5 py-2 rounded-xl border text-xs font-bold hover:opacity-90 active:scale-[0.98] transition-all cursor-pointer">
          Tutup
        </button>
        <button type="button"
                @click="confirmInstall()"
                :disabled="isSubmitting"
                style="background: var(--accent-primary); color: var(--bg-surface);"
                class="min-h-[48px] px-5 py-2 rounded-xl disabled:opacity-50 text-xs font-bold inline-flex items-center gap-2 shadow-sm active:scale-[0.98] transition-all cursor-pointer">
          <i class="fas" aria-hidden="true" :class="isSubmitting ? 'fa-spinner fa-spin' : 'fa-check-circle'"></i>
          <span x-text="isSubmitting ? 'Memproses...' : (pendingInstallItem && pendingInstallItem.bundled ? 'Aktifkan Sekarang' : 'Verifikasi Manifest')"></span>
        </button>
      </div>
    </div>
  </div>
  </template>

</div>
`;

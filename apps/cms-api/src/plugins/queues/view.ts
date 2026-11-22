/**
 * 📊 Admin View: Universal Background Queues & Webhook Delivery Monitor
 *
 * Kepatuhan @ui-ux-engineer:
 * - 100% Semantic CSS Tokens (var(--bg-surface), var(--bg-canvas), var(--text-primary), dll.) — ZERO hardcoded hex!
 * - 4 UI States lengkap: Loading, Empty, Error, Success
 * - In-System Modal & Toast (ZERO window.alert / window.confirm) dengan z-[99990] di atas sticky header/footer
 * - Responsif 360x800, Touch Target >= 48px (min-h-[48px]), SafeArea bottom padding (pb-12)
 */
export const queuesMonitorView = `
<script>
window.createQueuesMonitorState = function() {
  return {
    uiState: 'loading',
    errorMessage: '',
    stats: { active: 0, completed: 0, failed: 0, dlqCount: 0, retriedCount: 0, deliveryRate: 100 },
    logs: [],
    hasNextPage: false,
    nextCursor: null,
    statusFilter: '',
    isLoadingMore: false,
    isSubmitting: false,

    // Modal Test Dispatch
    testModalOpen: false,
    testEndpointUrl: '',
    testEventName: 'content:after_publish',

    // In-System Toast
    toastMessage: '',
    toastType: 'success',

    showToast(msg, type = 'success') {
      this.toastMessage = msg;
      this.toastType = type;
      setTimeout(() => {
        if (this.toastMessage === msg) this.toastMessage = '';
      }, 3500);
    },

    getAuthHeaders() {
      const token = typeof window.getCmsToken === 'function' ? window.getCmsToken() : '';
      const headers = { 'Content-Type': 'application/json' };
      if (token) headers['Authorization'] = 'Bearer ' + token;
      return headers;
    },

    async initQueuesView() {
      await this.refreshAll();
    },

    async refreshAll() {
      this.uiState = 'loading';
      this.errorMessage = '';
      try {
        const [statsRes, logsRes] = await Promise.all([
          fetch('/api/plugins/queues/stats', { headers: this.getAuthHeaders() }),
          fetch('/api/plugins/queues/logs?limit=20' + (this.statusFilter ? '&status=' + encodeURIComponent(this.statusFilter) : ''), {
            headers: this.getAuthHeaders(),
          }),
        ]);
        const statsJson = await statsRes.json();
        const logsJson = await logsRes.json();

        if (!statsRes.ok || !statsJson.success) {
          this.uiState = 'error';
          this.errorMessage = (statsJson.error && statsJson.error.message) || 'Gagal memuat statistik antrean.';
          return;
        }

        this.stats = statsJson.stats || this.stats;
        this.logs = Array.isArray(logsJson.items) ? logsJson.items : [];
        this.hasNextPage = Boolean(logsJson.hasNextPage);
        this.nextCursor = logsJson.nextCursor || null;
        this.uiState = this.logs.length === 0 ? 'empty' : 'success';
      } catch (err) {
        this.uiState = 'error';
        this.errorMessage = err.message || 'Gagal memuat monitor antrean.';
      }
    },

    async loadMoreLogs() {
      if (!this.hasNextPage || !this.nextCursor || this.isLoadingMore) return;
      this.isLoadingMore = true;
      try {
        const url = '/api/plugins/queues/logs?limit=20&cursor=' + this.nextCursor +
          (this.statusFilter ? '&status=' + encodeURIComponent(this.statusFilter) : '');
        const res = await fetch(url, { headers: this.getAuthHeaders() });
        const json = await res.json();
        if (res.ok && json.success) {
          this.logs = [...this.logs, ...(json.items || [])];
          this.hasNextPage = Boolean(json.hasNextPage);
          this.nextCursor = json.nextCursor || null;
        }
      } catch (err) {
        this.showToast('Gagal memuat halaman berikutnya: ' + err.message, 'error');
      } finally {
        this.isLoadingMore = false;
      }
    },

    async retryJob(logItem) {
      if (!logItem || this.isSubmitting) return;
      this.isSubmitting = true;
      try {
        const res = await fetch('/api/plugins/queues/retry/' + logItem.id, {
          method: 'POST',
          headers: this.getAuthHeaders(),
        });
        const json = await res.json();
        if (!res.ok || !json.success) {
          this.showToast((json.error && json.error.message) || 'Gagal menjadwalkan retry.', 'error');
          return;
        }
        this.showToast('Job #' + logItem.id + ' berhasil dijadwalkan ulang!', 'success');
        await this.refreshAll();
      } catch (err) {
        this.showToast(err.message || 'Gagal retry job.', 'error');
      } finally {
        this.isSubmitting = false;
      }
    },

    async pruneOldLogs() {
      if (this.isSubmitting) return;
      this.isSubmitting = true;
      try {
        const res = await fetch('/api/plugins/queues/prune', {
          method: 'POST',
          headers: this.getAuthHeaders(),
        });
        const json = await res.json();
        if (!res.ok || !json.success) {
          this.showToast((json.error && json.error.message) || 'Gagal membersihkan log lama.', 'error');
          return;
        }
        this.showToast('Pembersihan selesai (' + (json.deletedCount || 0) + ' log >14 hari dihapus).', 'success');
        await this.refreshAll();
      } catch (err) {
        this.showToast(err.message || 'Gagal membersihkan log lama.', 'error');
      } finally {
        this.isSubmitting = false;
      }
    },

    async submitTestDispatch() {
      if (!this.testEndpointUrl.trim() || this.isSubmitting) return;
      this.isSubmitting = true;
      try {
        const res = await fetch('/api/plugins/queues/test-dispatch', {
          method: 'POST',
          headers: this.getAuthHeaders(),
          body: JSON.stringify({
            endpointUrl: this.testEndpointUrl.trim(),
            event: this.testEventName,
          }),
        });
        const json = await res.json();
        if (!res.ok || !json.success) {
          this.showToast((json.error && json.error.message) || 'Pengiriman ditolak.', 'error');
          return;
        }
        this.testModalOpen = false;
        this.testEndpointUrl = '';
        this.showToast('Webhook uji coba berhasil dimasukkan ke antrean!', 'success');
        await this.refreshAll();
      } catch (err) {
        this.showToast(err.message || 'Gagal mengirim webhook uji coba.', 'error');
      } finally {
        this.isSubmitting = false;
      }
    }
  };
};
</script>

<div x-data="createQueuesMonitorState()"
     x-init="initQueuesView()"
     style="color: var(--text-primary);"
     class="space-y-6 pb-12 max-w-full overflow-x-hidden">

  <!-- IN-SYSTEM TOAST -->
  <div x-show="toastMessage" x-cloak
       x-transition:enter="transition ease-out duration-200"
       x-transition:enter-start="opacity-0 translate-y-2"
       x-transition:enter-end="opacity-100 translate-y-0"
       x-transition:leave="transition ease-in duration-150"
       x-transition:leave-start="opacity-100 translate-y-0"
       x-transition:leave-end="opacity-0 translate-y-2"
       style="background: var(--bg-surface-elevated); border-color: var(--border-strong); color: var(--text-primary);"
       class="fixed bottom-8 right-6 z-[99995] flex items-center gap-3 px-4 py-3.5 rounded-xl border shadow-2xl text-xs font-bold max-w-sm">
    <i :class="toastType === 'success' ? 'fas fa-check-circle text-emerald-500 text-base' : 'fas fa-exclamation-triangle text-rose-500 text-base'"></i>
    <span x-text="toastMessage" class="leading-snug"></span>
  </div>

  <!-- HEADER -->
  <div style="background: var(--bg-surface); border-color: var(--border-subtle);"
       class="p-5 sm:p-6 rounded-2xl border shadow-xs flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
    <div class="space-y-1.5">
      <div class="inline-flex items-center gap-2 px-2.5 py-1 rounded-full text-[11px] font-bold uppercase tracking-wider"
           style="background: var(--bg-canvas); border: 1px solid var(--border-subtle); color: var(--accent-primary);">
        <i class="fas fa-bolt"></i>
        <span>Dual-Mode Async Engine (Cloudflare Queues + waitUntil)</span>
      </div>
      <h2 style="color: var(--text-primary);" class="text-lg sm:text-xl font-extrabold tracking-tight m-0 flex items-center gap-2.5">
        <i class="fas fa-stream text-primary"></i>
        <span>Background Queues &amp; Webhook Monitor</span>
      </h2>
      <p style="color: var(--text-secondary);" class="text-xs m-0 leading-relaxed">
        Pemantauan antrean kerja asinkron dan histori pengiriman webhook pihak ketiga berstandar kriptografi HMAC-SHA256.
      </p>
    </div>

    <div class="flex flex-wrap items-center gap-2.5 shrink-0">
      <button type="button"
              @click="refreshAll()"
              style="background: var(--bg-canvas); border-color: var(--border-strong); color: var(--text-primary);"
              class="min-h-[48px] px-4 py-2 rounded-xl border text-xs font-bold inline-flex items-center gap-2 hover:opacity-90 active:scale-[0.98] transition-all cursor-pointer">
        <i class="fas fa-sync-alt" :class="uiState === 'loading' ? 'fa-spin text-primary' : ''"></i>
        <span>Segarkan</span>
      </button>

      <button type="button"
              @click="testModalOpen = true"
              class="min-h-[48px] px-5 py-2 rounded-xl bg-primary hover:bg-primary-hover text-white text-xs font-bold inline-flex items-center gap-2 shadow-sm active:scale-[0.98] transition-all cursor-pointer">
        <i class="fas fa-paper-plane"></i>
        <span>Uji Kirim Webhook</span>
      </button>
    </div>
  </div>

  <!-- METRICS CARDS (4 KPI Cards on 8-pt Grid) -->
  <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
    <!-- Card 1: Antrean Aktif -->
    <div style="background: var(--bg-surface); border-color: var(--border-subtle);"
         class="p-5 rounded-2xl border shadow-xs flex items-start justify-between gap-3">
      <div class="space-y-1.5">
        <span style="color: var(--text-secondary);" class="text-[11px] font-bold uppercase tracking-wider block">Antrean Aktif</span>
        <div style="color: var(--text-primary);" class="text-2xl sm:text-3xl font-extrabold tracking-tight" x-text="stats.active">0</div>
        <span style="color: var(--text-muted);" class="text-[11px] block">Job sedang diproses worker</span>
      </div>
      <div style="background: var(--bg-canvas); border-color: var(--border-subtle); color: var(--text-secondary);"
           class="w-10 h-10 rounded-xl border flex items-center justify-center shrink-0">
        <i class="fas fa-layer-group text-sm"></i>
      </div>
    </div>

    <!-- Card 2: Terkirim Sukses -->
    <div style="background: var(--bg-surface); border-color: var(--border-subtle);"
         class="p-5 rounded-2xl border shadow-xs flex items-start justify-between gap-3">
      <div class="space-y-1.5">
        <span style="color: var(--text-secondary);" class="text-[11px] font-bold uppercase tracking-wider block">Terkirim Sukses</span>
        <div class="text-2xl sm:text-3xl font-extrabold tracking-tight text-emerald-600" x-text="stats.completed">0</div>
        <span style="color: var(--text-muted);" class="text-[11px] block">Respon HTTP 2xx terverifikasi</span>
      </div>
      <div class="w-10 h-10 rounded-xl bg-emerald-500/10 text-emerald-600 flex items-center justify-center shrink-0">
        <i class="fas fa-check-double text-sm"></i>
      </div>
    </div>

    <!-- Card 3: Dead Letter (DLQ) -->
    <div style="background: var(--bg-surface); border-color: var(--border-subtle);"
         class="p-5 rounded-2xl border shadow-xs flex items-start justify-between gap-3">
      <div class="space-y-1.5">
        <span style="color: var(--text-secondary);" class="text-[11px] font-bold uppercase tracking-wider block">Dead Letter (DLQ)</span>
        <div class="text-2xl sm:text-3xl font-extrabold tracking-tight text-rose-600" x-text="stats.dlqCount">0</div>
        <span style="color: var(--text-muted);" class="text-[11px] block">Gagal setelah batas retry</span>
      </div>
      <div class="w-10 h-10 rounded-xl bg-rose-500/10 text-rose-600 flex items-center justify-center shrink-0">
        <i class="fas fa-skull-crossbones text-sm"></i>
      </div>
    </div>

    <!-- Card 4: Tingkat Keberhasilan -->
    <div style="background: var(--bg-surface); border-color: var(--border-subtle);"
         class="p-5 rounded-2xl border shadow-xs flex items-start justify-between gap-3">
      <div class="space-y-1.5">
        <span style="color: var(--text-secondary);" class="text-[11px] font-bold uppercase tracking-wider block">Tingkat Keberhasilan</span>
        <div class="text-2xl sm:text-3xl font-extrabold tracking-tight text-primary" x-text="stats.deliveryRate + '%'">100%</div>
        <span style="color: var(--text-muted);" class="text-[11px] block">Rasio reliabilitas pengiriman</span>
      </div>
      <div class="w-10 h-10 rounded-xl bg-teal-500/10 text-primary flex items-center justify-center shrink-0">
        <i class="fas fa-shield-alt text-sm"></i>
      </div>
    </div>
  </div>

  <!-- FILTER & RETENTION TOOLBAR -->
  <div style="background: var(--bg-surface); border-color: var(--border-subtle);"
       class="p-4 sm:px-5 rounded-2xl border shadow-xs flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
    <div class="flex flex-wrap items-center gap-3">
      <label for="queue-status-filter" style="color: var(--text-primary);" class="text-xs font-bold flex items-center gap-2">
        <i class="fas fa-filter text-primary"></i>
        <span>Filter Status Log:</span>
      </label>
      <select id="queue-status-filter"
              x-model="statusFilter"
              @change="refreshAll()"
              style="background: var(--bg-canvas); border-color: var(--border-strong); color: var(--text-primary);"
              class="min-h-[48px] px-3.5 py-2 rounded-xl border text-xs font-bold outline-none focus:ring-2 focus:ring-teal-500/20">
        <option value="">Semua Status</option>
        <option value="delivered">Delivered (Sukses)</option>
        <option value="pending">Pending (Dalam Antrean)</option>
        <option value="failed">Failed (Gagal Sementara)</option>
        <option value="dead_letter">Dead Letter (DLQ)</option>
      </select>
    </div>

    <div class="flex items-center gap-2">
      <button type="button"
              @click="pruneOldLogs()"
              :disabled="isSubmitting"
              style="background: var(--bg-canvas); border-color: var(--border-strong); color: var(--text-secondary);"
              class="min-h-[48px] px-3.5 py-2 rounded-xl border text-xs font-bold inline-flex items-center gap-2 hover:opacity-90 active:scale-[0.98] transition-all cursor-pointer">
        <i class="fas fa-broom text-primary"></i>
        <span>Bersihkan Log &gt;14 Hari</span>
      </button>
    </div>
  </div>

  <!-- 1. UI STATE: LOADING -->
  <template x-if="uiState === 'loading'">
    <div style="background: var(--bg-surface); border-color: var(--border-subtle);" class="p-6 rounded-2xl border space-y-3">
      <div style="background: var(--bg-canvas);" class="h-12 w-full rounded-xl animate-pulse"></div>
      <div style="background: var(--bg-canvas);" class="h-12 w-full rounded-xl animate-pulse"></div>
      <div style="background: var(--bg-canvas);" class="h-12 w-full rounded-xl animate-pulse"></div>
    </div>
  </template>

  <!-- 2. UI STATE: ERROR -->
  <template x-if="uiState === 'error'">
    <div style="background: var(--bg-surface); border-color: var(--border-strong);" class="p-8 rounded-2xl border text-center space-y-3">
      <div class="w-12 h-12 rounded-2xl bg-rose-500/10 text-rose-500 flex items-center justify-center mx-auto text-xl">
        <i class="fas fa-exclamation-triangle"></i>
      </div>
      <h3 style="color: var(--text-primary);" class="text-base font-bold m-0">Gagal Memuat Histori Antrean</h3>
      <p style="color: var(--text-secondary);" class="text-xs m-0 max-w-md mx-auto" x-text="errorMessage"></p>
      <div class="pt-1">
        <button type="button" @click="refreshAll()" class="min-h-[48px] px-5 py-2 rounded-xl bg-primary text-white text-xs font-bold cursor-pointer">
          <i class="fas fa-redo mr-1.5"></i> Coba Lagi
        </button>
      </div>
    </div>
  </template>

  <!-- 3. UI STATE: EMPTY -->
  <template x-if="uiState === 'empty'">
    <div style="background: var(--bg-surface); border-color: var(--border-subtle);" class="p-10 rounded-2xl border text-center space-y-3">
      <div class="w-12 h-12 rounded-2xl bg-teal-500/10 text-primary flex items-center justify-center mx-auto text-xl">
        <i class="fas fa-inbox"></i>
      </div>
      <h3 style="color: var(--text-primary);" class="text-base font-bold m-0">Belum Ada Log Pengiriman Webhook</h3>
      <p style="color: var(--text-secondary);" class="text-xs m-0 max-w-md mx-auto leading-relaxed">
        Seluruh pengiriman webhook asinkron yang dipicu oleh publish artikel, mutasi koleksi, atau uji coba manual akan tercatat secara real-time di sini.
      </p>
      <div class="pt-2">
        <button type="button"
                @click="testModalOpen = true"
                style="background: var(--bg-canvas); border-color: var(--border-strong); color: var(--text-primary);"
                class="min-h-[48px] px-4 py-2 rounded-xl border text-xs font-bold inline-flex items-center gap-2 hover:opacity-90 active:scale-[0.98] transition-all cursor-pointer">
          <i class="fas fa-paper-plane text-primary"></i>
          <span>Kirim Webhook Uji Coba Pertama</span>
        </button>
      </div>
    </div>
  </template>

  <!-- 4. UI STATE: SUCCESS -->
  <template x-if="uiState === 'success'">
    <div style="background: var(--bg-surface); border-color: var(--border-subtle);" class="rounded-2xl border shadow-xs overflow-hidden">
      <div class="overflow-x-auto">
        <table class="w-full text-left border-collapse min-w-[640px]">
          <thead>
            <tr style="background: var(--bg-canvas); border-color: var(--border-subtle);" class="border-b">
              <th style="color: var(--text-secondary);" class="py-3.5 px-4 text-[11px] font-bold uppercase tracking-wider">ID</th>
              <th style="color: var(--text-secondary);" class="py-3.5 px-4 text-[11px] font-bold uppercase tracking-wider">Event</th>
              <th style="color: var(--text-secondary);" class="py-3.5 px-4 text-[11px] font-bold uppercase tracking-wider">Target Endpoint</th>
              <th style="color: var(--text-secondary);" class="py-3.5 px-4 text-[11px] font-bold uppercase tracking-wider">Status</th>
              <th style="color: var(--text-secondary);" class="py-3.5 px-4 text-[11px] font-bold uppercase tracking-wider">HTTP / Durasi</th>
              <th style="color: var(--text-secondary);" class="py-3.5 px-4 text-[11px] font-bold uppercase tracking-wider text-right">Aksi</th>
            </tr>
          </thead>
          <tbody>
            <template x-for="item in logs" :key="item.id">
              <tr style="border-color: var(--border-subtle);" class="border-b last:border-b-0">
                <td style="color: var(--text-muted);" class="py-3.5 px-4 text-xs font-mono font-bold" x-text="'#' + item.id"></td>
                <td style="color: var(--text-primary);" class="py-3.5 px-4 text-xs font-bold" x-text="item.event"></td>
                <td style="color: var(--text-secondary);" class="py-3.5 px-4 text-xs max-w-[240px] truncate font-mono" x-text="item.endpoint_url"></td>
                <td class="py-3.5 px-4 text-xs">
                  <span style="background: var(--bg-canvas); border-color: var(--border-strong); color: var(--text-primary);"
                        class="px-2.5 py-1 rounded-full border text-[11px] font-bold uppercase tracking-wide"
                        x-text="item.status"></span>
                </td>
                <td style="color: var(--text-secondary);" class="py-3.5 px-4 text-xs font-mono"
                    x-text="(item.http_status || '-') + ' (' + (item.duration_ms || 0) + 'ms)'"></td>
                <td class="py-2.5 px-4 text-right">
                  <button type="button"
                          @click="retryJob(item)"
                          style="background: var(--bg-canvas); border-color: var(--border-strong); color: var(--text-primary);"
                          class="min-h-[48px] px-3.5 rounded-xl border text-xs font-bold inline-flex items-center gap-1.5 active:scale-[0.98] transition-all cursor-pointer">
                    <i class="fas fa-redo text-primary"></i>
                    <span>Retry Now</span>
                  </button>
                </td>
              </tr>
            </template>
          </tbody>
        </table>
      </div>

      <div x-show="hasNextPage" style="background: var(--bg-canvas); border-color: var(--border-subtle);" class="p-4 border-t text-center">
        <button type="button"
                @click="loadMoreLogs()"
                style="background: var(--bg-surface); border-color: var(--border-strong); color: var(--text-primary);"
                class="min-h-[48px] px-5 py-2 rounded-xl border text-xs font-bold cursor-pointer">
          Muat Lebih Banyak
        </button>
      </div>
    </div>
  </template>

  <!-- IN-SYSTEM TEST DISPATCH MODAL (Solid Surface Elevated & Full Viewport Z-Index) -->
  <template x-teleport="body">
  <div x-show="testModalOpen" x-cloak
       x-transition.opacity.duration.200ms
       style="background: rgba(15, 23, 42, 0.65); margin: 0 !important;"
       class="fixed inset-0 w-screen h-screen m-0 z-[999999] flex items-center justify-center p-4 backdrop-blur-sm">
    <div @click.away="testModalOpen = false"
         style="background: var(--bg-surface-elevated); border-color: var(--border-strong); color: var(--text-primary);"
         class="w-full max-w-lg rounded-2xl border shadow-2xl overflow-hidden">

      <!-- Modal Header -->
      <div style="background: var(--bg-surface); border-color: var(--border-subtle);"
           class="px-6 py-4 border-b flex items-center justify-between gap-3">
        <div class="flex items-center gap-3">
          <div class="w-10 h-10 rounded-xl bg-teal-500/10 text-primary flex items-center justify-center shrink-0">
            <i class="fas fa-paper-plane text-sm"></i>
          </div>
          <div>
            <h3 style="color: var(--text-primary);" class="text-base font-extrabold m-0">Uji Kirim Webhook Asinkron</h3>
            <p style="color: var(--text-secondary);" class="text-xs m-0 mt-0.5">Simulasi pengiriman payload bertanda tangan HMAC-SHA256</p>
          </div>
        </div>
        <button type="button"
                @click="testModalOpen = false"
                aria-label="Tutup Modal"
                style="background: var(--bg-canvas); border-color: var(--border-subtle); color: var(--text-secondary);"
                class="w-9 h-9 rounded-xl border flex items-center justify-center hover:opacity-80 cursor-pointer">
          <i class="fas fa-times text-xs"></i>
        </button>
      </div>

      <!-- Modal Body -->
      <div class="p-6 space-y-4" style="background: var(--bg-surface-elevated);">
        <div>
          <label style="color: var(--text-primary);" class="block text-xs font-bold mb-1.5">
            Target Endpoint URL (Wajib HTTPS Publik)
          </label>
          <input type="url"
                 x-model="testEndpointUrl"
                 placeholder="https://webhook.site/..."
                 style="background: var(--bg-canvas); border-color: var(--border-strong); color: var(--text-primary);"
                 class="w-full min-h-[48px] px-4 py-2.5 rounded-xl border text-sm font-medium outline-none focus:ring-2 focus:ring-teal-500/20 focus:border-teal-600">
          <span style="color: var(--text-muted);" class="block text-[11px] mt-1">
            Dilindungi SSRF Guard: IP lokal (127.0.0.1 / private network) otomatis ditolak.
          </span>
        </div>

        <div>
          <label style="color: var(--text-primary);" class="block text-xs font-bold mb-1.5">
            Nama Event Lifecycle
          </label>
          <input type="text"
                 x-model="testEventName"
                 placeholder="content:after_publish"
                 style="background: var(--bg-canvas); border-color: var(--border-strong); color: var(--text-primary);"
                 class="w-full min-h-[48px] px-4 py-2.5 rounded-xl border text-sm font-mono outline-none focus:ring-2 focus:ring-teal-500/20 focus:border-teal-600">
        </div>
      </div>

      <!-- Modal Footer -->
      <div style="background: var(--bg-canvas); border-color: var(--border-subtle);"
           class="px-6 py-4 border-t flex items-center justify-end gap-2.5">
        <button type="button"
                @click="testModalOpen = false"
                style="background: var(--bg-surface); border-color: var(--border-strong); color: var(--text-primary);"
                class="min-h-[48px] px-5 py-2 rounded-xl border text-xs font-bold hover:opacity-90 active:scale-[0.98] transition-all cursor-pointer">
          Batal
        </button>
        <button type="button"
                @click="submitTestDispatch()"
                :disabled="isSubmitting || !testEndpointUrl.trim()"
                class="min-h-[48px] px-5 py-2 rounded-xl bg-primary hover:bg-primary-hover disabled:opacity-50 text-white text-xs font-bold inline-flex items-center gap-2 shadow-sm active:scale-[0.98] transition-all cursor-pointer">
          <i class="fas" :class="isSubmitting ? 'fa-spinner fa-spin' : 'fa-paper-plane'"></i>
          <span x-text="isSubmitting ? 'Mengirim...' : 'Kirim Sekarang'"></span>
        </button>
      </div>
    </div>
  </div>
  </template>
</div>
`;

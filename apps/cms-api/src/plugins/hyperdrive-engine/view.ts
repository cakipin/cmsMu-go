export const hyperdriveEngineView = `
<div x-data="{
  statusData: null,
  apiError: '',
  isLoading: false,
  isTesting: false,
  toastMsg: '',
  toastType: 'success',

  showToast(msg, type = 'success') {
    this.toastMsg = msg;
    this.toastType = type;
    setTimeout(() => { this.toastMsg = ''; }, 3500);
  },

  async loadStatus() {
    this.isLoading = true;
    this.apiError = '';
    try {
      const res = await window.cmsApi.get('/api/plugins/hyperdrive/status');
      const json = await res.json().catch(() => ({}));
      if (res.ok && json.success) {
        this.statusData = json;
      } else {
        this.apiError = json.error || ('Gagal memuat status Hyperdrive (HTTP ' + res.status + ')');
        this.showToast(this.apiError, 'error');
      }
    } catch (e) {
      this.apiError = 'Gagal memuat status Hyperdrive: ' + e.message;
      this.showToast(this.apiError, 'error');
    } finally {
      this.isLoading = false;
    }
  },

  async testConnection() {
    this.isTesting = true;
    this.apiError = '';
    try {
      const res = await window.cmsApi.post('/api/plugins/hyperdrive/test-connection', {});
      const json = await res.json().catch(() => ({}));
      if (res.ok && json.success) {
        this.showToast(json.message + ' (Latensi: ' + json.latency_ms + 'ms, Origin: ' + json.origin + ')', 'success');
        await this.loadStatus();
      } else {
        this.apiError = json.message || json.error || ('Uji coba gagal (HTTP ' + res.status + ')');
        this.showToast(this.apiError, 'error');
      }
    } catch (e) {
      this.apiError = 'Gagal menguji koneksi: ' + e.message;
      this.showToast(this.apiError, 'error');
    } finally {
      this.isTesting = false;
    }
  },

  async resetBreaker() {
    this.apiError = '';
    try {
      const res = await window.cmsApi.post('/api/plugins/hyperdrive/circuit-breaker/reset', {});
      const json = await res.json().catch(() => ({}));
      if (res.ok && json.success) {
        this.showToast(json.message, 'success');
        await this.loadStatus();
      } else {
        this.apiError = json.error || ('Gagal me-reset circuit breaker (HTTP ' + res.status + ')');
        this.showToast(this.apiError, 'error');
      }
    } catch (e) {
      this.apiError = 'Gagal me-reset circuit breaker: ' + e.message;
      this.showToast(this.apiError, 'error');
    }
  }
}" x-init="loadStatus()" class="space-y-6">

  <!-- IN-SYSTEM FLOATING TOAST -->
  <div x-show="toastMsg" x-cloak
       x-transition:enter="transition ease-out duration-300"
       x-transition:enter-start="opacity-0 transform translate-y-2"
       x-transition:enter-end="opacity-100 transform translate-y-0"
       x-transition:leave="transition ease-in duration-200"
       x-transition:leave-start="opacity-100 transform translate-y-0"
       x-transition:leave-end="opacity-0 transform translate-y-2"
       :class="toastType === 'success' ? 'bg-emerald-600 text-white' : 'bg-rose-600 text-white'"
       style="position:fixed; bottom:24px; right:24px; padding:12px 20px; border-radius:12px; font-size:13px; font-weight:700; z-index:99999; box-shadow:0 10px 25px rgba(0,0,0,0.2); display:flex; align-items:center; gap:8px;">
    <i :class="toastType === 'success' ? 'fas fa-check-circle' : 'fas fa-exclamation-circle'"></i>
    <span x-text="toastMsg"></span>
  </div>

  <!-- HEADER -->
  <div class="flex flex-col md:flex-row md:items-center justify-between pb-4 border-b border-slate-200 gap-3">
    <div>
      <h2 class="text-xl font-bold text-slate-800 m-0 flex items-center gap-2">
        <i class="fas fa-bolt text-teal-600"></i> Hyperdrive Zero-D1 Engine
      </h2>
      <p class="text-xs text-slate-500 m-0 mt-1">
        Pemantauan koneksi MySQL Primary via Cloudflare Hyperdrive untuk mencapai 100% Zero Read & Zero Write D1 pada rute terpisah.
      </p>
    </div>
    <div class="flex items-center gap-2">
      <button type="button" @click="testConnection()" :disabled="isTesting" class="px-3.5 py-1.5 text-xs font-semibold bg-teal-600 text-white hover:bg-teal-700 rounded-lg transition-all flex items-center gap-1.5 shadow-sm disabled:opacity-50">
        <i class="fas fa-plug" :class="isTesting ? 'fa-spin' : ''"></i>
        <span x-text="isTesting ? 'Menguji...' : 'Uji Koneksi'"></span>
      </button>
      <button type="button" @click="loadStatus()" class="px-3 py-1.5 text-xs font-semibold bg-slate-100 text-slate-700 hover:bg-slate-200 rounded-lg transition-all flex items-center gap-1.5">
        <i class="fas fa-sync-alt" :class="isLoading ? 'fa-spin' : ''"></i> Refresh
      </button>
    </div>
  </div>

  <!-- ERROR BANNER -->
  <div x-show="apiError" x-cloak class="p-4 rounded-xl border border-rose-200 bg-rose-50 text-rose-800 text-xs flex items-center justify-between gap-3">
    <div class="flex items-center gap-2.5">
      <i class="fas fa-exclamation-triangle text-rose-600"></i>
      <span x-text="apiError"></span>
    </div>
    <button type="button" @click="loadStatus()" class="px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-bold text-[11px] shrink-0">Coba Lagi</button>
  </div>

  <!-- STATUS SUMMARY CARDS -->
  <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
    <!-- Status Engine -->
    <div class="bg-white rounded-2xl border border-slate-200 shadow-sm p-5 space-y-2">
      <span class="text-xs font-bold text-slate-400 uppercase tracking-wider">Status Mesin</span>
      <div class="flex items-center gap-2">
        <span class="w-3 h-3 rounded-full"
              :class="statusData?.status === 'HEALTHY' ? 'bg-emerald-500 animate-pulse' : (statusData?.status === 'DEGRADED' ? 'bg-amber-500' : 'bg-slate-400')"></span>
        <span class="text-lg font-bold text-slate-800" x-text="statusData?.status || 'MEMUAT...'"></span>
      </div>
      <p class="text-[11px] text-slate-500 m-0" x-text="statusData?.binding_detected ? 'Binding Hyperdrive Aktif' : 'Mode Standalone (D1 Fallback)'"></p>
    </div>

    <!-- Circuit Breaker -->
    <div class="bg-white rounded-2xl border border-slate-200 shadow-sm p-5 space-y-2">
      <div class="flex items-center justify-between">
        <span class="text-xs font-bold text-slate-400 uppercase tracking-wider">Circuit Breaker</span>
        <button x-show="statusData?.circuit_breaker !== 'CLOSED'" @click="resetBreaker()" class="text-[10px] text-teal-600 font-bold hover:underline">Reset</button>
      </div>
      <div class="flex items-center gap-2">
        <span class="text-lg font-bold"
              :class="statusData?.circuit_breaker === 'CLOSED' ? 'text-emerald-600' : 'text-rose-600'"
              x-text="statusData?.circuit_breaker || 'CLOSED'"></span>
      </div>
      <p class="text-[11px] text-slate-500 m-0">Proteksi failover anti-timeout</p>
    </div>

    <!-- SSL & Crypto Mode -->
    <div class="bg-white rounded-2xl border border-slate-200 shadow-sm p-5 space-y-2">
      <span class="text-xs font-bold text-slate-400 uppercase tracking-wider">Kripto TLS Driver</span>
      <div class="flex items-center gap-2">
        <span class="text-lg font-bold text-slate-800">ssl: false</span>
      </div>
      <p class="text-[11px] text-emerald-600 font-medium m-0">Anti-CPU 524 Loop (Zero CPU Overhead)</p>
    </div>

    <!-- Estimasi Hemat Baris D1 -->
    <div class="bg-white rounded-2xl border border-slate-200 shadow-sm p-5 space-y-2">
      <span class="text-xs font-bold text-slate-400 uppercase tracking-wider">Hemat Baris D1 Read</span>
      <div class="flex items-center gap-2">
        <span class="text-lg font-bold text-teal-600" x-text="statusData?.metrics?.d1_rows_saved_estimate?.toLocaleString() || '0'"></span>
        <span class="text-xs text-slate-400">baris</span>
      </div>
      <p class="text-[11px] text-slate-500 m-0">B-Tree index reads terhindar</p>
    </div>
  </div>

  <!-- DETAILS & ROUTE REFERENCE -->
  <div class="grid grid-cols-1 lg:grid-cols-2 gap-6">
    <!-- Telemetri Kueri -->
    <div class="bg-white rounded-2xl border border-slate-200 shadow-sm p-6 space-y-4">
      <h3 class="text-sm font-bold text-slate-800 m-0 flex items-center gap-2">
        <i class="fas fa-chart-pie text-slate-400"></i> Metrik Eksekusi Database
      </h3>
      <div class="space-y-3">
        <div class="flex items-center justify-between text-xs py-2 border-b border-slate-100">
          <span class="text-slate-500">Origin Terakhir</span>
          <span class="font-bold uppercase px-2 py-0.5 rounded text-[10px]"
                :class="statusData?.metrics?.last_origin === 'mysql' ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-100 text-slate-700'"
                x-text="statusData?.metrics?.last_origin || 'mysql'"></span>
        </div>
        <div class="flex items-center justify-between text-xs py-2 border-b border-slate-100">
          <span class="text-slate-500">Total Kueri MySQL (Zero D1)</span>
          <span class="font-bold text-slate-800" x-text="statusData?.metrics?.total_mysql_queries || '0'"></span>
        </div>
        <div class="flex items-center justify-between text-xs py-2 border-b border-slate-100">
          <span class="text-slate-500">Total Fallback D1 (Disaster Recovery)</span>
          <span class="font-bold text-slate-800" x-text="statusData?.metrics?.total_d1_fallback_queries || '0'"></span>
        </div>
        <div class="flex items-center justify-between text-xs py-2">
          <span class="text-slate-500">Rasio Cache Isolate RAM</span>
          <span class="font-bold text-teal-600" x-text="statusData?.metrics?.ram_cache_hit_ratio || '0%'"></span>
        </div>
      </div>
    </div>

    <!-- Panduan Integrasi Rute Terpisah -->
    <div class="bg-white rounded-2xl border border-slate-200 shadow-sm p-6 space-y-4">
      <h3 class="text-sm font-bold text-slate-800 m-0 flex items-center gap-2">
        <i class="fas fa-code text-slate-400"></i> Panduan Rute Terpisah (/api/hd/*)
      </h3>
      <p class="text-xs text-slate-500 m-0">
        Gunakan rute terpisah ini pada frontend atau aplikasi klien untuk mendapatkan respons berkecepatan tinggi tanpa membebani kuota D1:
      </p>
      <div class="space-y-2 text-xs font-mono">
        <div class="p-2.5 bg-slate-50 rounded-xl border border-slate-200/60 text-slate-700">
          <span class="text-teal-600 font-bold">GET</span> /api/hd/posts?limit=10&cursor=100
        </div>
        <div class="p-2.5 bg-slate-50 rounded-xl border border-slate-200/60 text-slate-700">
          <span class="text-teal-600 font-bold">GET</span> /api/hd/posts/:slug
        </div>
        <div class="p-2.5 bg-slate-50 rounded-xl border border-slate-200/60 text-slate-700">
          <span class="text-indigo-600 font-bold">POST</span> /api/hd/posts/:id/view
        </div>
      </div>
      <p class="text-[11px] text-slate-400 m-0">
        * Seluruh endpoint publik otomatis dilindungi header <code>x-db-origin</code>, <code>x-cache</code>, dan Lookahead Pagination <code>LIMIT N+1</code>.
      </p>
    </div>
  </div>

</div>
`;

export const analyticsDashboardView = `
<div x-data="analyticsHybridApp()" x-init="init()" class="space-y-6">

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

  <!-- TOP HEADER & CONTROLS -->
  <div class="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 bg-white dark:bg-slate-900 p-6 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-xs transition-colors">
    <div>
      <div class="flex items-center gap-2 mb-1">
        <span class="inline-flex items-center justify-center w-7 h-7 rounded-lg bg-teal-50 dark:bg-teal-950/60 text-teal-600 dark:text-teal-400 text-xs">
          <i class="fas fa-chart-line"></i>
        </span>
        <h2 class="text-xl font-black text-slate-800 dark:text-slate-100 tracking-tight">Traffic Analytics</h2>
      </div>
      <p class="text-xs text-slate-500 dark:text-slate-400">Pantauan performa jaringan Cloudflare Edge & audiens web.</p>
    </div>

    <!-- CONTROLS: DUAL-PILL ENGINE SWITCHER, REALTIME BADGE & SETUP BUTTON -->
    <div class="flex items-center gap-2.5 flex-wrap sm:flex-nowrap">
      <!-- Segmented Control Dual-Pill Switcher -->
      <div class="inline-flex items-center p-1 bg-slate-100 dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700/80 shrink-0">
        <button 
          @click="switchEngine('cloudflare')" 
          :class="activeEngine === 'cloudflare' ? 'bg-white dark:bg-slate-700 text-teal-600 dark:text-teal-400 shadow-xs font-bold' : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 font-medium'"
          class="flex items-center gap-2 px-3 py-1.5 text-xs rounded-lg transition-all duration-200 cursor-pointer">
          <i class="fas fa-network-wired text-xs"></i>
          <span>Cloudflare Edge</span>
        </button>
        
        <button 
          @click="switchEngine('ga4')" 
          :class="activeEngine === 'ga4' ? 'bg-white dark:bg-slate-700 text-amber-600 dark:text-amber-400 shadow-xs font-bold' : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 font-medium'"
          class="flex items-center gap-2 px-3 py-1.5 text-xs rounded-lg transition-all duration-200 cursor-pointer">
          <i class="fab fa-google text-xs"></i>
          <span>Google Analytics</span>
        </button>
      </div>

      <!-- Realtime Activity / Request Badge -->
      <div class="inline-flex items-center gap-2.5 bg-slate-50 dark:bg-slate-800/80 border border-slate-200/80 dark:border-slate-700/80 px-3 py-1.5 rounded-xl shrink-0"
           :title="activeEngine === 'ga4' ? 'Pengguna Aktif 30 Menit Terakhir (GA4 Realtime)' : 'Permintaan Jaringan 15 Menit Terakhir (Cloudflare Edge)'">
        <span class="relative flex h-2.5 w-2.5">
          <span class="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
          <span class="relative inline-flex rounded-full h-2.5 w-2.5 bg-emerald-500"></span>
        </span>
        <div class="flex items-baseline gap-1 text-xs">
          <span class="font-black text-slate-800 dark:text-slate-100" x-text="Number(getRealtimeCount()).toLocaleString('id-ID')">0</span>
          <span class="text-[11px] font-medium text-slate-400" x-text="activeEngine === 'ga4' ? 'online (30m)' : 'req (15m)'"></span>
        </div>
      </div>

      <!-- IN-SYSTEM SETUP MODAL TRIGGER BUTTON -->
      <button 
        type="button"
        @click="openSettings(activeEngine === 'ga4' ? 'ga4' : 'cloudflare')"
        class="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-bold rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700/80 transition-all cursor-pointer shadow-xs shrink-0"
        title="Pengaturan Kredensial API">
        <i class="fas fa-sliders-h text-teal-600 dark:text-teal-400"></i>
        <span>Pengaturan API</span>
      </button>
    </div>
  </div>

  <!-- LOADING SKELETON STATE -->
  <template x-if="loading">
    <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 animate-pulse">
      <div class="bg-slate-100 dark:bg-slate-800/60 h-28 rounded-xl border border-slate-200 dark:border-slate-700"></div>
      <div class="bg-slate-100 dark:bg-slate-800/60 h-28 rounded-xl border border-slate-200 dark:border-slate-700"></div>
      <div class="bg-slate-100 dark:bg-slate-800/60 h-28 rounded-xl border border-slate-200 dark:border-slate-700"></div>
      <div class="bg-slate-100 dark:bg-slate-800/60 h-28 rounded-xl border border-slate-200 dark:border-slate-700"></div>
    </div>
  </template>

  <!-- ========================================================================= -->
  <!-- ENGINE A: CLOUDFLARE EDGE VIEW                                            -->
  <!-- ========================================================================= -->
  <template x-if="!loading && activeEngine === 'cloudflare'">
    <div class="space-y-6">
      <!-- Error Alert Banner if Cloudflare API returned non-200 -->
      <template x-if="cfError">
        <div class="p-4 rounded-2xl border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div class="flex items-start gap-3">
            <i class="fas fa-exclamation-triangle text-rose-600 dark:text-rose-400 mt-0.5"></i>
            <div>
              <h4 class="text-xs font-bold text-rose-900 dark:text-rose-200">Gagal Memuat Data Cloudflare Edge</h4>
              <p class="text-xs text-rose-700 dark:text-rose-300 mt-0.5" x-text="cfError"></p>
            </div>
          </div>
          <button type="button" @click="openSettings('cloudflare')" class="px-3 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold shrink-0 cursor-pointer">
            Periksa Kredensial
          </button>
        </div>
      </template>

      <!-- Unconfigured Banner if Cloudflare Missing -->
      <template x-if="cfStats.configured === false">
        <div class="p-5 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/80 rounded-2xl flex items-start justify-between gap-4">
          <div class="flex items-start gap-4">
            <div class="w-10 h-10 rounded-xl bg-amber-100 dark:bg-amber-900/60 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
              <i class="fas fa-network-wired text-lg"></i>
            </div>
            <div>
              <h4 class="text-sm font-bold text-amber-900 dark:text-amber-200">Cloudflare GraphQL API Belum Dikonfigurasi</h4>
              <p class="text-xs text-amber-700 dark:text-amber-300/80 mt-1">
                Tampilkan trafik edge real-time dengan memasukkan <code class="bg-amber-100 dark:bg-amber-900/80 px-1.5 py-0.5 rounded text-amber-800 dark:text-amber-200">CLOUDFLARE_API_TOKEN</code> dan <code class="bg-amber-100 dark:bg-amber-900/80 px-1.5 py-0.5 rounded text-amber-800 dark:text-amber-200">CLOUDFLARE_ZONE_ID</code>.
              </p>
            </div>
          </div>
          <button 
            type="button"
            @click="openSettings('cloudflare')"
            class="px-3.5 py-2 bg-amber-600 hover:bg-amber-700 text-white rounded-xl text-xs font-bold transition-all shrink-0 flex items-center gap-1.5 shadow-xs cursor-pointer">
            <i class="fas fa-key"></i> Setup Cloudflare
          </button>
        </div>
      </template>

      <!-- STATS CARDS: CLOUDFLARE EDGE METRICS -->
      <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div class="bg-white dark:bg-slate-900 p-5 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-xs">
          <div class="text-[11px] font-bold text-slate-400 uppercase tracking-wider mb-1">Permintaan Jaringan (24 Jam)</div>
          <div class="text-2xl font-black text-slate-800 dark:text-slate-100" x-text="(cfStats.data?.totalRequests24h || cfStats.data?.requests24h || 0).toLocaleString('id-ID')">-</div>
          <div class="text-[11px] text-teal-600 dark:text-teal-400 font-semibold mt-1 flex items-center gap-1">
            <i class="fas fa-server"></i> Cloudflare Edge Requests
          </div>
        </div>

        <div class="bg-white dark:bg-slate-900 p-5 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-xs">
          <div class="text-[11px] font-bold text-slate-400 uppercase tracking-wider mb-1">Tayangan Halaman (24 Jam)</div>
          <div class="text-2xl font-black text-slate-800 dark:text-slate-100" x-text="(cfStats.data?.totalPageViews24h || cfStats.data?.pageViews24h || 0).toLocaleString('id-ID')">-</div>
          <div class="text-[11px] text-indigo-600 dark:text-indigo-400 font-semibold mt-1 flex items-center gap-1">
            <i class="fas fa-layer-group"></i> Edge Page Views
          </div>
        </div>

        <div class="bg-white dark:bg-slate-900 p-5 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-xs">
          <div class="text-[11px] font-bold text-slate-400 uppercase tracking-wider mb-1">Pengunjung Unik (24 Jam)</div>
          <div class="text-2xl font-black text-slate-800 dark:text-slate-100" x-text="(cfStats.data?.uniqueVisitors24h || 0).toLocaleString('id-ID')">-</div>
          <div class="text-[11px] text-emerald-600 dark:text-emerald-400 font-semibold mt-1 flex items-center gap-1">
            <i class="fas fa-users"></i> Unique IP Addresses
          </div>
        </div>

        <div class="bg-white dark:bg-slate-900 p-5 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-xs">
          <div class="text-[11px] font-bold text-slate-400 uppercase tracking-wider mb-1">Volume Transfer Data (24 Jam)</div>
          <div class="text-2xl font-black text-slate-800 dark:text-slate-100" x-text="cfStats.data?.history30d && cfStats.data.history30d.length > 0 ? (cfStats.data.history30d[cfStats.data.history30d.length - 1].bytes / (1024 * 1024)).toFixed(1) + ' MB' : '0 MB'">-</div>
          <div class="text-[11px] text-amber-600 dark:text-amber-400 font-semibold mt-1 flex items-center gap-1">
            <i class="fas fa-cloud-download-alt"></i> Anycast Edge Traffic
          </div>
        </div>
      </div>

      <!-- SECONDARY PANELS: TOP COUNTRIES & EDGE INTEGRITY -->
      <div class="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <!-- Top Countries Breakdown (2 columns) -->
        <div class="lg:col-span-2 bg-white dark:bg-slate-900 p-5 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-xs">
          <div class="flex items-center justify-between mb-4">
            <div>
              <h4 class="text-xs font-bold text-slate-800 dark:text-slate-200 uppercase tracking-wider">Asal Negara Pengunjung Terbanyak</h4>
              <p class="text-[11px] text-slate-400 mt-0.5">Sebaran geografis permintaan jaringan global 24 jam terakhir.</p>
            </div>
            <span class="text-[10px] font-bold px-2 py-0.5 rounded-full bg-teal-50 dark:bg-teal-950/60 text-teal-600 dark:text-teal-400 border border-teal-200 dark:border-teal-800">
              Cloudflare Anycast
            </span>
          </div>

          <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <template x-for="(item, idx) in (cfStats.data?.topCountries || []).slice(0, 10)" :key="item.country">
              <div class="flex items-center justify-between p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-100 dark:border-slate-800 text-xs">
                <div class="flex items-center gap-2 truncate">
                  <span class="w-5 h-5 rounded-full bg-slate-200 dark:bg-slate-700 flex items-center justify-center text-[10px] font-bold text-slate-600 dark:text-slate-300" x-text="idx + 1"></span>
                  <span class="font-semibold text-slate-800 dark:text-slate-200 truncate" x-text="item.country"></span>
                </div>
                <span class="font-bold text-teal-600 dark:text-teal-400 shrink-0" x-text="(item.count || 0).toLocaleString('id-ID') + ' req'"></span>
              </div>
            </template>
            <template x-if="!cfStats.data?.topCountries || cfStats.data.topCountries.length === 0">
              <div class="col-span-2 text-xs text-slate-400 py-6 text-center">
                Belum ada data negara untuk 24 jam terakhir.
              </div>
            </template>
          </div>
        </div>

        <!-- Edge Zero-D1 Offload Status (1 column) -->
        <div class="bg-white dark:bg-slate-900 p-5 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-xs flex flex-col justify-between">
          <div>
            <div class="w-10 h-10 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 flex items-center justify-center mb-3">
              <i class="fas fa-shield-alt text-lg"></i>
            </div>
            <h4 class="text-sm font-bold text-slate-800 dark:text-slate-200">Arsitektur Zero D1 Read</h4>
            <p class="text-xs text-slate-500 dark:text-slate-400 mt-2 leading-relaxed">
              Seluruh statistik jaringan diambil langsung melalui Cloudflare GraphQL API & multi-tier RAM/KV cache. Database D1 terlindungi sepenuhnya dari pembebanan kuota baca/tulis saat memantau analitik.
            </p>
          </div>

          <div class="pt-4 border-t border-slate-100 dark:border-slate-800 mt-4 flex items-center justify-between text-xs">
            <span class="text-slate-400">Database Load:</span>
            <span class="font-bold text-emerald-600 dark:text-emerald-400 flex items-center gap-1">
              <i class="fas fa-check-circle"></i> 0 Rows Read
            </span>
          </div>
        </div>
      </div>
    </div>
  </template>

  <!-- ========================================================================= -->
  <!-- ENGINE B: GOOGLE ANALYTICS 4 (GA4) VIEW                                   -->
  <!-- ========================================================================= -->
  <template x-if="!loading && activeEngine === 'ga4'">
    <div class="space-y-6">
      <!-- Error Alert Banner if GA4 API returned non-200 -->
      <template x-if="ga4Error">
        <div class="p-4 rounded-2xl border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div class="flex items-start gap-3">
            <i class="fas fa-exclamation-triangle text-rose-600 dark:text-rose-400 mt-0.5"></i>
            <div>
              <h4 class="text-xs font-bold text-rose-900 dark:text-rose-200">Gagal Memuat Data Google Analytics 4</h4>
              <p class="text-xs text-rose-700 dark:text-rose-300 mt-0.5" x-text="ga4Error"></p>
            </div>
          </div>
          <button type="button" @click="openSettings('ga4')" class="px-3 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold shrink-0 cursor-pointer">
            Periksa Kredensial GA4
          </button>
        </div>
      </template>

      <!-- Unconfigured Banner if Service Account Missing -->
      <template x-if="ga4Stats.configured === false">
        <div class="p-5 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/80 rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div class="flex items-start gap-4">
            <div class="w-10 h-10 rounded-xl bg-amber-100 dark:bg-amber-900/60 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
              <i class="fab fa-google text-lg"></i>
            </div>
            <div>
              <h4 class="text-sm font-bold text-amber-900 dark:text-amber-200">Google Analytics 4 Belum Dikonfigurasi</h4>
              <p class="text-xs text-amber-700 dark:text-amber-300/80 mt-1">
                Hubungkan akun GA4 Anda dengan memasukkan <code class="bg-amber-100 dark:bg-amber-900/80 px-1.5 py-0.5 rounded text-amber-800 dark:text-amber-200">GA4_PROPERTY_ID</code>, <code class="bg-amber-100 dark:bg-amber-900/80 px-1.5 py-0.5 rounded text-amber-800 dark:text-amber-200">GA_CLIENT_EMAIL</code>, dan <code class="bg-amber-100 dark:bg-amber-900/80 px-1.5 py-0.5 rounded text-amber-800 dark:text-amber-200">GA_PRIVATE_KEY</code>.
              </p>
            </div>
          </div>
          <button 
            type="button"
            @click="openSettings('ga4')" 
            class="px-3.5 py-2 bg-amber-600 hover:bg-amber-700 text-white rounded-xl text-xs font-bold transition-all shrink-0 flex items-center gap-1.5 shadow-xs cursor-pointer">
            <i class="fas fa-plug"></i> Hubungkan GA4 Sekarang
          </button>
        </div>
      </template>

      <!-- STATS CARDS: GA4 AUDIENCE METRICS -->
      <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div class="bg-white dark:bg-slate-900 p-5 rounded-xl border border-slate-200 dark:border-slate-800 shadow-xs">
          <div class="text-xs font-bold text-slate-400 uppercase tracking-wider mb-1">Pengguna Realtime (30m)</div>
          <div class="text-2xl font-black text-slate-800 dark:text-slate-100" x-text="ga4Stats.realtimeActiveUsers !== undefined ? ga4Stats.realtimeActiveUsers : '-'">-</div>
          <div class="text-[11px] text-amber-600 dark:text-amber-400 font-semibold mt-1 flex items-center gap-1">
            <i class="fas fa-user-clock"></i> GA4 Active Users
          </div>
        </div>

        <div class="bg-white dark:bg-slate-900 p-5 rounded-xl border border-slate-200 dark:border-slate-800 shadow-xs">
          <div class="text-xs font-bold text-slate-400 uppercase tracking-wider mb-1">Total Sesi Audiens (30 Hari)</div>
          <div class="text-2xl font-black text-slate-800 dark:text-slate-100" x-text="ga4Stats.totalSessions30d ? ga4Stats.totalSessions30d.toLocaleString('id-ID') : '-'">-</div>
          <div class="text-[11px] text-teal-600 dark:text-teal-400 font-semibold mt-1 flex items-center gap-1">
            <i class="fas fa-layer-group"></i> Total Sessions
          </div>
        </div>

        <div class="bg-white dark:bg-slate-900 p-5 rounded-xl border border-slate-200 dark:border-slate-800 shadow-xs">
          <div class="text-xs font-bold text-slate-400 uppercase tracking-wider mb-1">Rata-rata Durasi Baca</div>
          <div class="text-2xl font-black text-slate-800 dark:text-slate-100" x-text="ga4Stats.avgEngagementTime || '-'">-</div>
          <div class="text-[11px] text-indigo-600 dark:text-indigo-400 font-semibold mt-1 flex items-center gap-1">
            <i class="fas fa-clock"></i> Avg Engagement Time
          </div>
        </div>

        <div class="bg-white dark:bg-slate-900 p-5 rounded-xl border border-slate-200 dark:border-slate-800 shadow-xs">
          <div class="text-xs font-bold text-slate-400 uppercase tracking-wider mb-1">Rasio Pentalan (Bounce Rate)</div>
          <div class="text-2xl font-black text-slate-800 dark:text-slate-100" x-text="ga4Stats.bounceRate || '-'">-</div>
          <div class="text-[11px] text-rose-600 dark:text-rose-400 font-semibold mt-1 flex items-center gap-1">
            <i class="fas fa-chart-pie"></i> Engagement Quality
          </div>
        </div>
      </div>

      <!-- AUDIENCE BEHAVIOR BREAKDOWN (GA4 EXCLUSIVE) -->
      <div class="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <!-- 1. Rasio Pengunjung Baru vs Lama -->
        <div class="bg-white dark:bg-slate-900 p-5 rounded-xl border border-slate-200 dark:border-slate-800 shadow-xs">
          <h4 class="text-xs font-bold text-slate-800 dark:text-slate-200 uppercase tracking-wider mb-3">Tipe Pengunjung</h4>
          <div class="space-y-3">
            <div>
              <div class="flex justify-between text-xs font-semibold mb-1">
                <span class="text-slate-600 dark:text-slate-400">Pengunjung Baru (New)</span>
                <span class="text-teal-600 dark:text-teal-400" x-text="(ga4Stats.userTypeRatio?.newUsers || 0) + '%'">-</span>
              </div>
              <div class="w-full bg-slate-100 dark:bg-slate-800 h-2 rounded-full overflow-hidden">
                <div class="bg-teal-500 h-full rounded-full transition-all duration-500" :style="'width: ' + (ga4Stats.userTypeRatio?.newUsers || 0) + '%'"></div>
              </div>
            </div>
            <div>
              <div class="flex justify-between text-xs font-semibold mb-1">
                <span class="text-slate-600 dark:text-slate-400">Pengunjung Setia (Returning)</span>
                <span class="text-indigo-600 dark:text-indigo-400" x-text="(ga4Stats.userTypeRatio?.returningUsers || 0) + '%'">-</span>
              </div>
              <div class="w-full bg-slate-100 dark:bg-slate-800 h-2 rounded-full overflow-hidden">
                <div class="bg-indigo-500 h-full rounded-full transition-all duration-500" :style="'width: ' + (ga4Stats.userTypeRatio?.returningUsers || 0) + '%'"></div>
              </div>
            </div>
          </div>
        </div>

        <!-- 2. Sumber Rujukan Trafik (Top Sources) -->
        <div class="bg-white dark:bg-slate-900 p-5 rounded-xl border border-slate-200 dark:border-slate-800 shadow-xs">
          <h4 class="text-xs font-bold text-slate-800 dark:text-slate-200 uppercase tracking-wider mb-3">Sumber Rujukan Terbanyak</h4>
          <div class="space-y-2">
            <template x-for="src in ga4Stats.topSources || []" :key="src.source">
              <div class="flex items-center justify-between text-xs py-1 border-b border-slate-100 dark:border-slate-800/80 last:border-0">
                <span class="font-medium text-slate-700 dark:text-slate-300 truncate" x-text="src.source"></span>
                <span class="font-bold text-amber-600 dark:text-amber-400" x-text="src.sessions.toLocaleString('id-ID') + ' sesi'"></span>
              </div>
            </template>
            <template x-if="!ga4Stats.topSources || ga4Stats.topSources.length === 0">
              <div class="text-xs text-slate-400 py-3 text-center">Belum ada data sumber rujukan.</div>
            </template>
          </div>
        </div>

        <!-- 3. Komposisi Perangkat (Device Breakdown) -->
        <div class="bg-white dark:bg-slate-900 p-5 rounded-xl border border-slate-200 dark:border-slate-800 shadow-xs">
          <h4 class="text-xs font-bold text-slate-800 dark:text-slate-200 uppercase tracking-wider mb-3">Perangkat Pengguna</h4>
          <div class="grid grid-cols-3 gap-2 text-center pt-2">
            <div class="p-2.5 bg-slate-50 dark:bg-slate-800/60 rounded-xl">
              <i class="fas fa-mobile-alt text-teal-600 text-sm mb-1"></i>
              <div class="text-[10px] text-slate-400 uppercase font-bold">Mobile</div>
              <div class="text-sm font-black text-slate-800 dark:text-slate-100 mt-0.5" x-text="(ga4Stats.deviceBreakdown?.mobile || 0) + '%'">-</div>
            </div>
            <div class="p-2.5 bg-slate-50 dark:bg-slate-800/60 rounded-xl">
              <i class="fas fa-desktop text-indigo-600 text-sm mb-1"></i>
              <div class="text-[10px] text-slate-400 uppercase font-bold">Desktop</div>
              <div class="text-sm font-black text-slate-800 dark:text-slate-100 mt-0.5" x-text="(ga4Stats.deviceBreakdown?.desktop || 0) + '%'">-</div>
            </div>
            <div class="p-2.5 bg-slate-50 dark:bg-slate-800/60 rounded-xl">
              <i class="fas fa-tablet-alt text-amber-600 text-sm mb-1"></i>
              <div class="text-[10px] text-slate-400 uppercase font-bold">Tablet</div>
              <div class="text-sm font-black text-slate-800 dark:text-slate-100 mt-0.5" x-text="(ga4Stats.deviceBreakdown?.tablet || 0) + '%'">-</div>
            </div>
          </div>
        </div>
      </div>
    </div>
  </template>

  <!-- ========================================================================= -->
  <!-- 30-DAY HISTORY DATA TABLE (ADAPTIVE TO ENGINE)                            -->
  <!-- ========================================================================= -->
  <div class="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-xs overflow-hidden transition-colors">
    <div class="p-5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
      <div>
        <h3 class="text-sm font-black text-slate-800 dark:text-slate-100 tracking-tight">Histori Kunjungan Harian (30 Hari Terakhir)</h3>
        <p class="text-[11px] text-slate-400 mt-0.5" x-text="activeEngine === 'ga4' ? 'Data bersumber dari Google Analytics 4 Reporting API' : 'Data bersumber dari agregasi histori statistik server'"></p>
      </div>
      <button 
        @click="loadData(true)" 
        :disabled="loading" 
        class="text-xs font-bold text-teal-600 dark:text-teal-400 hover:text-teal-700 flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50">
        <i class="fas fa-sync-alt" :class="loading ? 'fa-spin' : ''"></i>
        <span>Segarkan Data</span>
      </button>
    </div>

    <div class="overflow-x-auto">
      <table class="w-full text-left border-collapse">
        <thead>
          <tr class="bg-slate-50 dark:bg-slate-800/50 text-[10px] font-black uppercase tracking-wider text-slate-400 border-b border-slate-200 dark:border-slate-800">
            <th class="py-3 px-5">Tanggal</th>
            <th class="py-3 px-5" x-text="activeEngine === 'ga4' ? 'Pengguna Aktif (Users)' : 'Pengunjung Unik'"></th>
            <th class="py-3 px-5" x-text="activeEngine === 'ga4' ? 'Total Sesi (Sessions)' : 'Total Permintaan'"></th>
            <th class="py-3 px-5" x-text="activeEngine === 'ga4' ? 'Tayangan Layar / Halaman (Views)' : 'Tayangan Halaman'"></th>
          </tr>
        </thead>
        <tbody class="divide-y divide-slate-100 dark:divide-slate-800 text-xs text-slate-600 dark:text-slate-300">
          <template x-for="row in dailyStats" :key="row.date">
            <tr class="hover:bg-slate-50/50 dark:hover:bg-slate-800/30 transition-colors">
              <td class="py-3 px-5 font-semibold text-slate-800 dark:text-slate-200" x-text="row.date"></td>
              <td class="py-3 px-5" x-text="(row.visitors || row.activeUsers || 0).toLocaleString('id-ID')"></td>
              <td class="py-3 px-5" x-text="(row.views || row.sessions || 0).toLocaleString('id-ID')"></td>
              <td class="py-3 px-5 font-bold text-teal-600 dark:text-teal-400" x-text="(row.screenPageViews || row.views || 0).toLocaleString('id-ID')"></td>
            </tr>
          </template>
          <template x-if="dailyStats.length === 0">
            <tr>
              <td colspan="4" class="text-center py-8 text-slate-400 text-xs">
                Belum ada data rekaman histori kunjungan untuk mesin ini.
              </td>
            </tr>
          </template>
        </tbody>
      </table>
    </div>
  </div>

  <!-- ========================================================================= -->
  <!-- IN-SYSTEM MODAL: SETUP API KEYS (POP-UP SYSTEM - GUARDRAIL 16)           -->
  <!-- ========================================================================= -->
  <div x-show="showSettingsModal" x-cloak
       class="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs"
       x-transition:enter="transition ease-out duration-200"
       x-transition:enter-start="opacity-0"
       x-transition:enter-end="opacity-100"
       x-transition:leave="transition ease-in duration-150"
       x-transition:leave-start="opacity-100"
       x-transition:leave-end="opacity-0">

    <div class="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-2xl max-w-xl w-full max-h-[90vh] flex flex-col overflow-hidden"
         @click.away="showSettingsModal = false">
      
      <!-- Modal Header -->
      <div class="p-5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
        <div class="flex items-center gap-2">
          <div class="w-8 h-8 rounded-lg bg-teal-50 dark:bg-teal-950/60 text-teal-600 dark:text-teal-400 flex items-center justify-center">
            <i class="fas fa-sliders-h text-sm"></i>
          </div>
          <div>
            <h3 class="text-sm font-bold text-slate-800 dark:text-slate-100 m-0">Konfigurasi API Analitik</h3>
            <p class="text-[11px] text-slate-400 m-0">Kredensial disimpan langsung ke database tabel options.</p>
          </div>
        </div>
        <button type="button" @click="showSettingsModal = false" class="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 p-1">
          <i class="fas fa-times text-sm"></i>
        </button>
      </div>

      <!-- Tab Switcher -->
      <div class="flex border-b border-slate-200 dark:border-slate-800 px-5 pt-3 gap-2 bg-slate-50/50 dark:bg-slate-900/50">
        <button 
          type="button"
          @click="settingsTab = 'ga4'"
          :class="settingsTab === 'ga4' ? 'border-b-2 border-amber-500 text-amber-600 dark:text-amber-400 font-bold' : 'text-slate-500 hover:text-slate-700 dark:text-slate-400'"
          class="pb-2.5 px-3 text-xs flex items-center gap-1.5 transition-all cursor-pointer">
          <i class="fab fa-google"></i> Google Analytics 4
        </button>
        <button 
          type="button"
          @click="settingsTab = 'cloudflare'"
          :class="settingsTab === 'cloudflare' ? 'border-b-2 border-teal-500 text-teal-600 dark:text-teal-400 font-bold' : 'text-slate-500 hover:text-slate-700 dark:text-slate-400'"
          class="pb-2.5 px-3 text-xs flex items-center gap-1.5 transition-all cursor-pointer">
          <i class="fas fa-network-wired"></i> Cloudflare Statistics
        </button>
      </div>

      <!-- Modal Body (Form Inputs) -->
      <div class="p-6 overflow-y-auto space-y-4 flex-1">
        <template x-if="isLoadingSettings">
          <div class="py-12 text-center text-slate-400 text-xs">
            <i class="fas fa-circle-notch fa-spin text-lg mb-2"></i>
            <div>Memuat konfigurasi...</div>
          </div>
        </template>

        <template x-if="!isLoadingSettings && settingsTab === 'ga4'">
          <div class="space-y-4">
            <div>
              <label class="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">GA4 Property ID</label>
              <input type="text" x-model="settingsForm.ga4_property_id" placeholder="Contoh: 418293012"
                     class="w-full px-3.5 py-2 text-xs border border-slate-200 dark:border-slate-700 rounded-xl bg-slate-50 dark:bg-slate-800 text-slate-800 dark:text-slate-100 outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500">
              <p class="text-[10px] text-slate-400 mt-1">Nomor 9–10 digit dari GA4 Admin > Property Details.</p>
            </div>

            <div>
              <label class="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">GA Client Email (Service Account)</label>
              <input type="email" x-model="settingsForm.ga_client_email" placeholder="Contoh: cmsmu-bot@project.iam.gserviceaccount.com"
                     class="w-full px-3.5 py-2 text-xs border border-slate-200 dark:border-slate-700 rounded-xl bg-slate-50 dark:bg-slate-800 text-slate-800 dark:text-slate-100 outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500">
              <p class="text-[10px] text-slate-400 mt-1">Email bot Google Cloud yang telah diberi izin Viewer di GA4.</p>
            </div>

            <div>
              <label class="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">GA Private Key (RSA Private Key)</label>
              <textarea x-model="settingsForm.ga_private_key" rows="4" placeholder="-----BEGIN PRIVATE KEY-----\nMIIEvgIBADANBgkqhkiG9w0BAQEFAASCBKgwggSkAgEAAoIBAQC...\n-----END PRIVATE KEY-----"
                        class="w-full px-3.5 py-2 text-xs font-mono border border-slate-200 dark:border-slate-700 rounded-xl bg-slate-50 dark:bg-slate-800 text-slate-800 dark:text-slate-100 outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500"></textarea>
              <p class="text-[10px] text-slate-400 mt-1">Salin dari baris <code>"private_key"</code> di file JSON Service Account Google Cloud.</p>
            </div>
          </div>
        </template>

        <template x-if="!isLoadingSettings && settingsTab === 'cloudflare'">
          <div class="space-y-4">
            <div>
              <label class="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">Cloudflare API Token</label>
              <input type="password" x-model="settingsForm.cf_api_token" placeholder="Cloudflare API Token (Permission: Zone Analytics Read)"
                     class="w-full px-3.5 py-2 text-xs border border-slate-200 dark:border-slate-700 rounded-xl bg-slate-50 dark:bg-slate-800 text-slate-800 dark:text-slate-100 outline-none focus:ring-2 focus:ring-teal-500/20 focus:border-teal-500">
              <p class="text-[10px] text-slate-400 mt-1">Token dengan izin <code>Analytics:Read</code> dari Cloudflare Dashboard > My Profile > API Tokens.</p>
            </div>

            <div>
              <label class="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">Cloudflare Zone ID</label>
              <input type="text" x-model="settingsForm.cf_zone_id" placeholder="Contoh: 888371371c0c41c88d3d474fed476f70"
                     class="w-full px-3.5 py-2 text-xs font-mono border border-slate-200 dark:border-slate-700 rounded-xl bg-slate-50 dark:bg-slate-800 text-slate-800 dark:text-slate-100 outline-none focus:ring-2 focus:ring-teal-500/20 focus:border-teal-500">
              <p class="text-[10px] text-slate-400 mt-1">Dapat dilihat di halaman Overview domain pada Cloudflare Dashboard.</p>
            </div>

            <div>
              <label class="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">Cloudflare Account ID (Opsional)</label>
              <input type="text" x-model="settingsForm.cf_account_id" placeholder="Opsional"
                     class="w-full px-3.5 py-2 text-xs font-mono border border-slate-200 dark:border-slate-700 rounded-xl bg-slate-50 dark:bg-slate-800 text-slate-800 dark:text-slate-100 outline-none focus:ring-2 focus:ring-teal-500/20 focus:border-teal-500">
            </div>
          </div>
        </template>
      </div>

      <!-- Modal Footer -->
      <div class="p-4 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 flex items-center justify-end gap-2">
        <button type="button" @click="showSettingsModal = false" class="px-4 py-2 text-xs font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-800 rounded-xl transition-all cursor-pointer">
          Batal
        </button>
        <button type="button" @click="saveSettings()" :disabled="isSavingSettings" class="px-4 py-2 text-xs font-bold bg-teal-600 hover:bg-teal-700 text-white rounded-xl transition-all flex items-center gap-1.5 shadow-sm cursor-pointer disabled:opacity-50">
          <i class="fas fa-save" :class="isSavingSettings ? 'fa-spin' : ''"></i>
          <span x-text="isSavingSettings ? 'Menyimpan...' : 'Simpan Pengaturan'"></span>
        </button>
      </div>

    </div>
  </div>

</div>

<script>
function analyticsHybridApp() {
  return {
    activeEngine: 'cloudflare',
    realtimeCount: 0,
    loading: false,
    cfStats: {},
    ga4Stats: {},
    cfError: '',
    ga4Error: '',
    dailyStats: [],
    timer: null,

    // In-System Setup Modal State
    showSettingsModal: false,
    settingsTab: 'ga4',
    isLoadingSettings: false,
    isSavingSettings: false,
    settingsForm: {
      ga4_property_id: '',
      ga_client_email: '',
      ga_private_key: '',
      cf_api_token: '',
      cf_zone_id: '',
      cf_account_id: ''
    },
    toastMsg: '',
    toastType: 'success',

    showToast(msg, type = 'success') {
      this.toastMsg = msg;
      this.toastType = type;
      setTimeout(() => { this.toastMsg = ''; }, 3500);
    },

    async openSettings(tab = 'ga4') {
      this.settingsTab = tab;
      this.showSettingsModal = true;
      await this.loadSettings();
    },

    async loadSettings() {
      this.isLoadingSettings = true;
      try {
        const res = await window.cmsApi.get('/api/plugins/analytics/settings');
        if (res.ok) {
          const json = await res.json();
          if (json.success && json.data) {
            this.settingsForm.ga4_property_id = json.data.ga4_property_id || '';
            this.settingsForm.ga_client_email = json.data.ga_client_email || '';
            this.settingsForm.ga_private_key = json.data.ga_private_key_masked || '';
            this.settingsForm.cf_api_token = json.data.cf_api_token_masked || '';
            this.settingsForm.cf_zone_id = json.data.cf_zone_id || '';
            this.settingsForm.cf_account_id = json.data.cf_account_id || '';
          }
        } else {
          const errJson = await res.json().catch(() => ({}));
          this.showToast(errJson.error || ('Gagal memuat pengaturan (HTTP ' + res.status + ')'), 'error');
        }
      } catch (err) {
        this.showToast('Gagal memuat pengaturan: ' + err.message, 'error');
      } finally {
        this.isLoadingSettings = false;
      }
    },

    async saveSettings() {
      this.isSavingSettings = true;
      try {
        const res = await window.cmsApi.post('/api/plugins/analytics/settings', this.settingsForm);

        const json = await res.json().catch(() => ({}));
        if (res.ok && json.success) {
          this.showToast('Pengaturan analitik berhasil disimpan!', 'success');
          this.showSettingsModal = false;
          await this.loadData(true);
        } else {
          this.showToast(json.error || ('Gagal menyimpan pengaturan (HTTP ' + res.status + ').'), 'error');
        }
      } catch (err) {
        this.showToast('Gagal menyimpan: ' + err.message, 'error');
      } finally {
        this.isSavingSettings = false;
      }
    },

    async init() {
      await this.loadData();
      this.timer = setInterval(() => this.refreshRealtime(), 15000);
    },

    getRealtimeCount() {
      if (this.activeEngine === 'ga4') {
        return this.ga4Stats.realtimeActiveUsers !== undefined ? this.ga4Stats.realtimeActiveUsers : 0;
      }
      return this.realtimeCount || 0;
    },

    async switchEngine(engine) {
      if (this.activeEngine === engine) return;
      this.activeEngine = engine;
      localStorage.setItem('cmsmu_analytics_engine', engine);
      await this.loadData();
    },

    async refreshRealtime() {
      try {
        const res = await window.cmsApi.get('/api/stats/realtime');
        if (res.ok) {
          const data = await res.json();
          this.realtimeCount = data.count || 0;
        }
      } catch (e) {}
    },

    async loadData(force = false) {
      this.loading = true;
      this.cfError = '';
      this.ga4Error = '';
      try {
        await this.refreshRealtime();

        if (this.activeEngine === 'cloudflare') {
          const [resHist, resCf] = await Promise.all([
            window.cmsApi.get('/api/stats/history?source=cloudflare'),
            window.cmsApi.get('/api/stats/cloudflare')
          ]);

          if (resHist.ok) {
            const dHist = await resHist.json();
            this.dailyStats = dHist.dailyStats || [];
          }
          if (resCf.ok) {
            const cfData = await resCf.json();
            this.cfStats = cfData;
            if (cfData && cfData.error) {
              this.cfError = String(cfData.error);
            }
          } else {
            const errCf = await resCf.json().catch(() => ({}));
            this.cfError = errCf.error || ('Cloudflare Analytics API mengembalikan HTTP ' + resCf.status + '.');
          }
        } else if (this.activeEngine === 'ga4') {
          const [resHist, resGa4] = await Promise.all([
            window.cmsApi.get('/api/stats/history?source=ga4'),
            window.cmsApi.get('/api/stats/ga4')
          ]);

          if (resHist.ok) {
            const dHist = await resHist.json();
            this.dailyStats = dHist.dailyStats || [];
          }
          if (resGa4.ok) {
            const gaData = await resGa4.json();
            this.ga4Stats = gaData;
            if (gaData && gaData.error) {
              this.ga4Error = String(gaData.error);
            }
          } else {
            const errGa = await resGa4.json().catch(() => ({}));
            this.ga4Error = errGa.error || ('GA4 Analytics API mengembalikan HTTP ' + resGa4.status + '.');
          }
        }
      } catch (e) {
        console.error('Analytics load error:', e);
        if (this.activeEngine === 'cloudflare') {
          this.cfError = 'Gagal terhubung ke server analitik: ' + e.message;
        } else {
          this.ga4Error = 'Gagal terhubung ke server GA4: ' + e.message;
        }
      } finally {
        this.loading = false;
      }
    }
  };
}
</script>
`;
export default analyticsDashboardView;

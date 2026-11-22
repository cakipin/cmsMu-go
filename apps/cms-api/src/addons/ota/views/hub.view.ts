export const otaHubView = `
    <template x-if="isHub">
        <div class="space-y-6">
            <!-- Navigation Tabs Bar -->
            <div class="flex items-center gap-2 border-b border-slate-200 pb-3">
                <button type="button" @click="activeHubTab = 'releases'"
                        :class="activeHubTab === 'releases' ? 'bg-teal-50 text-teal-700 border-teal-300 font-bold shadow-xs' : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'"
                        class="px-4 py-2.5 rounded-xl text-xs font-semibold border transition-all flex items-center gap-2 cursor-pointer">
                    <i class="fas fa-history" :class="activeHubTab === 'releases' ? 'text-teal-600' : 'text-slate-400'"></i>
                    <span>Riwayat Rilis OTA Pusat</span>
                    <span class="px-2 py-0.5 rounded-full text-[10px] font-mono" :class="activeHubTab === 'releases' ? 'bg-teal-100 text-teal-800 font-bold' : 'bg-slate-100 text-slate-600'" x-text="releases.length"></span>
                </button>
                <button type="button" @click="activeHubTab = 'clients'"
                        :class="activeHubTab === 'clients' ? 'bg-teal-50 text-teal-700 border-teal-300 font-bold shadow-xs' : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'"
                        class="px-4 py-2.5 rounded-xl text-xs font-semibold border transition-all flex items-center gap-2 cursor-pointer">
                    <i class="fas fa-network-wired" :class="activeHubTab === 'clients' ? 'text-teal-600' : 'text-slate-400'"></i>
                    <span>Distribusi Pengguna (Client Rollout)</span>
                    <span class="px-2 py-0.5 rounded-full text-[10px] font-mono" :class="activeHubTab === 'clients' ? 'bg-teal-100 text-teal-800 font-bold' : 'bg-slate-100 text-slate-600'" x-text="clients.length + ' Instansi'"></span>
                </button>
                <button type="button" @click="activeHubTab = 'git'"
                        :class="activeHubTab === 'git' ? 'bg-teal-50 text-teal-700 border-teal-300 font-bold shadow-xs' : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'"
                        class="px-4 py-2.5 rounded-xl text-xs font-semibold border transition-all flex items-center gap-2 cursor-pointer">
                    <i class="fab fa-github" :class="activeHubTab === 'git' ? 'text-teal-600' : 'text-slate-400'"></i>
                    <span>Git Upstream (cmsMu-go)</span>
                    <span class="px-2 py-0.5 rounded-full text-[10px] font-mono font-bold"
                          :class="gitStatus?.isSynced ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'"
                          x-text="gitStatus?.isSynced ? 'Tersinkron' : 'Perlu Push'"></span>
                </button>
            </div>

            <!-- TAB 1: RIWAYAT RILIS OTA PUSAT -->
            <div x-show="activeHubTab === 'releases'" class="space-y-4">
                <div class="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
                    <div class="p-4 sm:px-6 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div>
                            <h3 class="text-sm font-bold text-slate-800 m-0">Riwayat Rilis OTA Pusat</h3>
                            <p class="text-xs text-slate-500 m-0 mt-0.5">Daftar pembaruan yang telah disiarkan ke seluruh instance CMSMu</p>
                        </div>
                        <div class="flex flex-wrap items-center gap-2">
                            <!-- Search Changelog / Version -->
                            <div class="relative">
                                <input type="text" x-model="releaseSearch" @input="releasePage = 1" placeholder="Cari rilis atau changelog..."
                                       class="pl-8 pr-7 py-1.5 rounded-lg border border-slate-200 text-xs focus:outline-teal-500 w-44 sm:w-52 bg-slate-50/50">
                                <i class="fas fa-search absolute left-2.5 top-2.5 text-slate-400 text-[11px]"></i>
                                <button type="button" x-show="releaseSearch" @click="releaseSearch = ''; releasePage = 1" class="absolute right-2 top-2 text-slate-400 hover:text-slate-600 border-0 bg-transparent cursor-pointer text-[10px]">
                                    <i class="fas fa-times"></i>
                                </button>
                            </div>
                            <button type="button" @click="openClearReleasesModal()" class="px-3 py-1.5 rounded-lg border border-rose-200 text-rose-600 hover:bg-rose-50 text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-all shadow-xs" title="Bersihkan riwayat rilis arsip lama">
                                <i class="fas fa-trash-alt"></i>
                                <span>Clear Log Rilis</span>
                            </button>
                            <span class="text-xs font-mono text-slate-400 bg-slate-50 px-2.5 py-1 rounded-lg border border-slate-100" x-text="releases.length + ' rilis tercatat'"></span>
                        </div>
                    </div>

            <div class="overflow-x-auto">
                <table class="w-full text-left border-collapse text-xs">
                    <thead>
                        <tr class="bg-slate-50 text-slate-600 border-b border-slate-100">
                            <th class="py-3 px-4 sm:px-6 font-semibold">Versi Rilis</th>
                            <th class="py-3 px-4 font-semibold">Saluran</th>
                            <th class="py-3 px-4 font-semibold">Catatan Rilis (Changelog)</th>
                            <th class="py-3 px-4 font-semibold">Tanggal Rilis</th>
                            <th class="py-3 px-4 font-semibold text-center">Status</th>
                        </tr>
                    </thead>
                    <tbody class="divide-y divide-slate-100">
                        <template x-if="isLoading">
                            <tr>
                                <td colspan="5" class="py-8 text-center text-slate-400">
                                    <i class="fas fa-spinner fa-spin text-teal-600 text-lg mb-2"></i>
                                    <p class="m-0 text-xs">Memuat data rilis...</p>
                                </td>
                            </tr>
                        </template>
                        <template x-if="!isLoading && filteredReleases().length === 0">
                            <tr>
                                <td colspan="5" class="py-8 text-center text-slate-400">
                                    <i class="fas fa-inbox text-2xl text-slate-300 mb-2"></i>
                                    <p class="m-0 text-xs font-medium text-slate-500">Tidak ada riwayat rilis yang cocok</p>
                                    <p class="m-0 text-[11px] text-slate-400 mt-1">Coba sesuaikan kata kunci pencarian Anda.</p>
                                </td>
                            </tr>
                        </template>
                        <template x-for="rel in paginatedReleases()" :key="rel.id || rel.version + (rel.created_at || '')">
                            <tr class="hover:bg-slate-50 transition-colors">
                                <td class="py-3.5 px-4 sm:px-6 font-bold text-slate-800 whitespace-nowrap">
                                    <div class="flex items-center gap-1.5">
                                        <span class="px-2 py-1 rounded-md bg-slate-100 text-slate-800 font-mono text-xs font-bold" x-text="'v' + rel.version"></span>
                                        <span class="px-1.5 py-0.5 rounded text-[10px] font-bold border" :class="getReleaseTypeBadge(rel.version)" x-text="getReleaseType(rel.version)"></span>
                                    </div>
                                </td>
                                <td class="py-3.5 px-4 whitespace-nowrap">
                                    <span class="px-2 py-0.5 rounded-full text-[10px] font-semibold"
                                          :class="rel.channel === 'stable' ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' : 'bg-amber-50 text-amber-700 border border-amber-200'"
                                          x-text="rel.channel"></span>
                                </td>
                                <td class="py-3.5 px-4 max-w-md text-slate-600" x-text="rel.changelog || '-'"></td>
                                <td class="py-3.5 px-4 text-slate-500 whitespace-nowrap" x-text="rel.build_date || rel.created_at?.split(' ')[0]"></td>
                                <td class="py-3.5 px-4 text-center whitespace-nowrap">
                                    <span class="px-2 py-0.5 rounded-full text-[10px] font-bold"
                                          :class="rel.is_active ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-100 text-slate-500'"
                                          x-text="rel.is_active ? 'Aktif' : 'Arsip'"></span>
                                </td>
                            </tr>
                        </template>
                    </tbody>
                </table>
            </div>

            <!-- Pagination Navigation Bar -->
            <template x-if="releases.length > 0">
                <div class="p-3.5 sm:px-6 border-t border-slate-100 bg-slate-50/70 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs">
                    <div class="flex items-center gap-2 text-slate-500">
                        <span class="text-xs">Baris:</span>
                        <select x-model.number="releasePerPage" @change="releasePage = 1" class="px-2 py-1 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-700 focus:outline-teal-500 cursor-pointer shadow-2xs">
                            <option :value="5">5 per hal</option>
                            <option :value="10">10 per hal</option>
                            <option :value="25">25 per hal</option>
                            <option :value="50">50 per hal</option>
                        </select>
                        <span class="hidden sm:inline text-slate-300">|</span>
                        <span>
                            Hal <b class="text-slate-800" x-text="releasePage"></b> dari <b class="text-slate-800" x-text="totalReleasePages"></b> (<span x-text="filteredReleases().length"></span> rilis)
                        </span>
                    </div>
                    <div class="flex items-center gap-1.5">
                        <button type="button" @click="releasePage > 1 && releasePage--" :disabled="releasePage === 1"
                                class="px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer font-semibold shadow-xs flex items-center gap-1 transition-all">
                            <i class="fas fa-chevron-left text-[10px]"></i>
                            <span>Sebelumnya</span>
                        </button>
                        <span class="px-2.5 py-1 font-mono text-xs font-bold text-slate-700 bg-white border border-slate-200 rounded-md" x-text="releasePage + ' / ' + totalReleasePages"></span>
                        <button type="button" @click="releasePage < totalReleasePages && releasePage++" :disabled="releasePage >= totalReleasePages"
                                class="px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer font-semibold shadow-xs flex items-center gap-1 transition-all">
                            <span>Selanjutnya</span>
                            <i class="fas fa-chevron-right text-[10px]"></i>
                        </button>
                    </div>
                </div>
            </template>
        </div>
    </div> <!-- Close Tab 1 -->

    <!-- TAB 2: PEMANTAUAN DISTRIBUSI PENGGUNA (CLIENT ROLLOUT STATUS) -->
    <div x-show="activeHubTab === 'clients'" class="space-y-6">
        <!-- CLIENT ROLLOUT MONITOR (Hub Mode) -->
        <div class="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
            <div class="p-4 sm:px-6 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                    <div class="flex items-center gap-2">
                        <h3 class="text-sm font-bold text-slate-800 m-0">Pemantauan Distribusi Pembaruan Pengguna (Client Rollout Status)</h3>
                        <span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-teal-50 text-teal-700 border border-teal-200" x-text="clients.length + ' Instansi'"></span>
                    </div>
                    <p class="text-xs text-slate-500 m-0 mt-0.5">Pantau status penerimaan sinyal, keberhasilan update, atau kendala galat pada instansi pengguna CMSMu</p>
                </div>
                <div class="flex items-center gap-2">
                    <!-- Status Filter Tabs -->
                    <div class="flex p-0.5 bg-slate-100 rounded-lg text-[11px] font-medium text-slate-600">
                        <button type="button" @click="clientFilter = 'all'" :class="clientFilter === 'all' ? 'bg-white shadow-xs font-bold text-slate-800' : 'text-slate-500 hover:text-slate-800'" class="px-2.5 py-1 rounded-md border-0 cursor-pointer transition-all">Semua</button>
                        <button type="button" @click="clientFilter = 'updated'" :class="clientFilter === 'updated' ? 'bg-white shadow-xs font-bold text-emerald-700' : 'text-slate-500 hover:text-slate-800'" class="px-2.5 py-1 rounded-md border-0 cursor-pointer transition-all">Sudah Update</button>
                        <button type="button" @click="clientFilter = 'received'" :class="clientFilter === 'received' ? 'bg-white shadow-xs font-bold text-amber-700' : 'text-slate-500 hover:text-slate-800'" class="px-2.5 py-1 rounded-md border-0 cursor-pointer transition-all">Menunggu</button>
                        <button type="button" @click="clientFilter = 'failed'" :class="clientFilter === 'failed' ? 'bg-white shadow-xs font-bold text-rose-700' : 'text-slate-500 hover:text-slate-800'" class="px-2.5 py-1 rounded-md border-0 cursor-pointer transition-all">Gagal</button>
                    </div>
                    <button type="button" @click="openClearClientsModal()" class="px-3 py-1.5 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 hover:text-rose-600 text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-all shadow-xs" title="Kosongkan data instansi klien">
                        <i class="fas fa-eraser"></i>
                        <span>Reset Klien</span>
                    </button>
                    <button type="button" @click="loadClients(true)" :disabled="isLoadingClients" class="p-1.5 rounded-lg border border-slate-200 text-slate-500 hover:bg-slate-50 cursor-pointer shadow-xs" title="Segarkan Data Klien">
                        <i class="fas" :class="isLoadingClients ? 'fa-spinner fa-spin text-teal-600' : 'fa-sync-alt'"></i>
                    </button>
                </div>
            </div>

            <!-- Metric Summary Mini Cards -->
            <div class="grid grid-cols-2 sm:grid-cols-4 gap-3 p-4 sm:px-6 bg-slate-50/50 border-b border-slate-100">
                <div class="p-3 bg-white rounded-lg border border-slate-200 shadow-xs flex items-center justify-between">
                    <div>
                        <span class="text-[10px] font-semibold text-slate-400 uppercase tracking-wider block">Total Terdaftar</span>
                        <span class="text-lg font-bold text-slate-800" x-text="clientSummary.total || clients.length">0</span>
                    </div>
                    <i class="fas fa-network-wired text-slate-300 text-lg"></i>
                </div>
                <div class="p-3 bg-white rounded-lg border border-emerald-200/80 shadow-xs flex items-center justify-between">
                    <div>
                        <span class="text-[10px] font-semibold text-emerald-600 uppercase tracking-wider block">Sudah Update</span>
                        <span class="text-lg font-bold text-emerald-700" x-text="clientSummary.updated || 0">0</span>
                    </div>
                    <i class="fas fa-check-circle text-emerald-400 text-lg"></i>
                </div>
                <div class="p-3 bg-white rounded-lg border border-amber-200/80 shadow-xs flex items-center justify-between">
                    <div>
                        <span class="text-[10px] font-semibold text-amber-600 uppercase tracking-wider block">Menunggu Update</span>
                        <span class="text-lg font-bold text-amber-700" x-text="clientSummary.received || 0">0</span>
                    </div>
                    <i class="fas fa-clock text-amber-400 text-lg"></i>
                </div>
                <div class="p-3 bg-white rounded-lg border border-rose-200/80 shadow-xs flex items-center justify-between">
                    <div>
                        <span class="text-[10px] font-semibold text-rose-600 uppercase tracking-wider block">Gagal Update</span>
                        <span class="text-lg font-bold text-rose-700" x-text="clientSummary.failed || 0">0</span>
                    </div>
                    <i class="fas fa-exclamation-triangle text-rose-400 text-lg"></i>
                </div>
            </div>

            <div class="overflow-x-auto">
                <table class="w-full text-left border-collapse text-xs">
                    <thead>
                        <tr class="bg-slate-50 text-slate-600 border-b border-slate-100">
                            <th class="py-3 px-4 sm:px-6 font-semibold">Nama / Domain Instansi Pengguna</th>
                            <th class="py-3 px-4 font-semibold text-center">Versi Terpasang</th>
                            <th class="py-3 px-4 font-semibold text-center">Target Versi</th>
                            <th class="py-3 px-4 font-semibold text-center">Status Pembaruan</th>
                            <th class="py-3 px-4 font-semibold">Keterangan / Kendala Galat</th>
                            <th class="py-3 px-4 font-semibold text-right sm:pr-6">Terakhir Dilaporkan</th>
                        </tr>
                    </thead>
                    <tbody class="divide-y divide-slate-100">
                        <template x-if="isLoadingClients">
                            <tr>
                                <td colspan="6" class="py-8 text-center text-slate-400">
                                    <i class="fas fa-spinner fa-spin text-teal-600 text-lg mb-2"></i>
                                    <p class="m-0 text-xs">Memuat data pemantauan pengguna...</p>
                                </td>
                            </tr>
                        </template>
                        <template x-if="!isLoadingClients && filteredClients().length === 0">
                            <tr>
                                <td colspan="6" class="py-8 text-center text-slate-400">
                                    <i class="fas fa-users-slash text-2xl text-slate-300 mb-2"></i>
                                    <p class="m-0 text-xs font-medium text-slate-500">Tidak ada data pengguna dalam filter ini</p>
                                    <p class="m-0 text-[11px] text-slate-400 mt-1">Belum ada klien yang melapor status pembaruan ke Hub.</p>
                                </td>
                            </tr>
                        </template>
                        <template x-for="c in filteredClients()" :key="c.id || c.client_url">
                            <tr class="hover:bg-slate-50 transition-colors">
                                <td class="py-3 px-4 sm:px-6">
                                    <div class="font-bold text-slate-800" x-text="c.site_name || c.client_url"></div>
                                    <div class="text-[11px] font-mono text-slate-400 truncate max-w-xs" x-text="c.client_url"></div>
                                </td>
                                <td class="py-3 px-4 text-center">
                                    <span class="px-2 py-0.5 rounded-md font-mono text-xs font-bold"
                                          :class="c.installed_version === (statusData.activeManifestVersion || '0.1.2') ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-100 text-slate-700'"
                                          x-text="'v' + (c.installed_version || '0.1.1')">v0.1.1</span>
                                </td>
                                <td class="py-3 px-4 text-center">
                                    <span class="px-2 py-0.5 rounded-md bg-teal-50 text-teal-700 border border-teal-200 font-mono text-xs font-bold"
                                          x-text="'v' + (c.target_version || statusData.activeManifestVersion || '0.1.2')">v0.1.2</span>
                                </td>
                                <td class="py-3 px-4 text-center">
                                    <template x-if="c.rollout_status === 'updated'">
                                        <span class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-200">
                                            <i class="fas fa-check-circle"></i>
                                            <span>Sudah Update (Sukses)</span>
                                        </span>
                                    </template>
                                    <template x-if="c.rollout_status === 'received'">
                                        <span class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800 border border-amber-200">
                                            <i class="fas fa-clock"></i>
                                            <span>Sudah Menerima (Menunggu)</span>
                                        </span>
                                    </template>
                                    <template x-if="c.rollout_status === 'failed'">
                                        <span class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] font-bold bg-rose-100 text-rose-800 border border-rose-200">
                                            <i class="fas fa-times-circle"></i>
                                            <span>Gagal Update</span>
                                        </span>
                                    </template>
                                    <template x-if="!c.rollout_status || c.rollout_status === 'pending'">
                                        <span class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] font-bold bg-slate-100 text-slate-600">
                                            <i class="fas fa-hourglass-start"></i>
                                            <span>Terdaftar</span>
                                        </span>
                                    </template>
                                </td>
                                <td class="py-3 px-4 max-w-sm">
                                    <template x-if="c.rollout_status === 'failed' && c.error_reason">
                                        <div class="p-2 rounded-lg bg-rose-50 border border-rose-200/80 text-rose-700 text-[11px] leading-relaxed">
                                            <span class="font-bold flex items-center gap-1 mb-0.5"><i class="fas fa-exclamation-circle text-rose-500"></i> Galat:</span>
                                            <span x-text="c.error_reason"></span>
                                        </div>
                                    </template>
                                    <template x-if="c.rollout_status === 'updated'">
                                        <span class="text-emerald-700 text-[11px] flex items-center gap-1">
                                            <i class="fas fa-check-double text-emerald-500"></i> Berhasil diperbarui ke versi target
                                        </span>
                                    </template>
                                    <template x-if="c.rollout_status === 'received'">
                                        <span class="text-amber-700 text-[11px] flex items-center gap-1">
                                            <i class="fas fa-bell text-amber-500"></i> Notifikasi diterima oleh klien, menunggu aksi update
                                        </span>
                                    </template>
                                    <template x-if="!c.rollout_status || c.rollout_status === 'pending'">
                                        <span class="text-slate-400 text-[11px]">-</span>
                                    </template>
                                </td>
                                <td class="py-3 px-4 text-right sm:pr-6 text-slate-500 text-[11px] font-mono" x-text="c.last_reported_at || c.last_synced_at || c.created_at || '-'"></td>
                            </tr>
                        </template>
                    </tbody>
                </table>
            </div>
        </div>
    </div> <!-- Close Tab 2: activeHubTab === 'clients' -->

    <!-- TAB 3: GIT UPSTREAM SYNC (CMSMU-GO) -->
    <div x-show="activeHubTab === 'git'" class="space-y-4">
            <!-- Status & Action Card -->
            <div class="bg-white rounded-xl border border-slate-200 shadow-xs p-5 sm:p-6">
                <div class="flex flex-col lg:flex-row lg:items-center justify-between gap-5">
                    <div class="flex items-start gap-4">
                        <div class="w-12 h-12 rounded-2xl bg-slate-900 text-white flex items-center justify-center shrink-0 shadow-sm text-xl">
                            <i class="fab fa-github"></i>
                        </div>
                        <div>
                            <div class="flex items-center gap-2.5">
                                <h3 class="text-base font-bold text-slate-900 m-0">Repositori Git Upstream (cmsMu-go)</h3>
                                <span class="px-2.5 py-0.5 rounded-full text-[10px] font-bold border"
                                      :class="gitStatus?.isSynced ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-amber-50 text-amber-700 border-amber-200'"
                                      x-text="gitStatus?.isSynced ? 'Tersinkronkan' : 'Perlu Push Rilis'"></span>
                            </div>
                            <p class="text-xs text-slate-500 m-0 mt-1">
                                Pusat rilis source code publik untuk seluruh downstream CMSMu yang menggunakan integrasi Git atau GitHub Actions.
                            </p>
                            <div class="flex flex-wrap items-center gap-3 mt-3 text-xs text-slate-600">
                                <span class="flex items-center gap-1.5"><i class="fas fa-link text-slate-400"></i> <a href="https://github.com/cakipin/cmsMu-go" target="_blank" class="text-teal-600 hover:underline font-mono text-[11px]">cakipin/cmsMu-go</a></span>
                                <span class="text-slate-300">•</span>
                                <span class="flex items-center gap-1.5"><i class="fas fa-code-branch text-slate-400"></i> Remote: <code class="px-1.5 py-0.5 bg-slate-100 rounded text-slate-700 font-mono text-[11px]">public-release (main)</code></span>
                            </div>
                        </div>
                    </div>

                    <!-- Action Buttons -->
                    <div class="flex flex-wrap items-center gap-2.5 shrink-0">
                        <button type="button" @click="loadGitStatus(true)" :disabled="isLoadingGit"
                                class="px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold cursor-pointer transition-all flex items-center gap-2 shadow-2xs">
                            <i class="fas fa-sync-alt text-slate-400" :class="{'fa-spin': isLoadingGit}"></i>
                            <span>Cek Git</span>
                        </button>
                        <button type="button" @click="openGitPushModal()"
                                class="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer transition-all flex items-center gap-2 shadow-xs active:scale-95">
                            <i class="fab fa-github"></i>
                            <span>Push ke cmsMu-go</span>
                        </button>
                    </div>
                </div>

                <!-- Comparison Banner -->
                <div class="grid grid-cols-1 sm:grid-cols-3 gap-4 mt-6 pt-5 border-t border-slate-100">
                    <div class="bg-slate-50 p-3.5 rounded-xl border border-slate-100">
                        <span class="text-[11px] font-semibold text-slate-400 uppercase tracking-wider block">Versi Rilis Hub Terkini</span>
                        <div class="flex items-baseline gap-2 mt-1">
                            <span class="text-xl font-black text-slate-800" x-text="'v' + (gitStatus?.hubVersion || statusData.activeManifestVersion || '0.1.3')"></span>
                            <span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-teal-100 text-teal-700">Hub Aktif</span>
                        </div>
                    </div>
                    <div class="bg-slate-50 p-3.5 rounded-xl border border-slate-100">
                        <span class="text-[11px] font-semibold text-slate-400 uppercase tracking-wider block">Versi Tag Git Terakhir</span>
                        <div class="flex items-baseline gap-2 mt-1">
                            <span class="text-xl font-black text-slate-800" x-text="gitStatus?.latestGitTag?.startsWith('v') ? gitStatus?.latestGitTag : 'v' + (gitStatus?.latestGitTag || '0.1.2')"></span>
                            <span class="px-2 py-0.5 rounded-full text-[10px] font-bold"
                                  :class="gitStatus?.isSynced ? 'bg-emerald-100 text-emerald-700' : 'bg-amber-100 text-amber-800'"
                                  x-text="gitStatus?.isSynced ? 'Up to date' : 'Tertinggal'"></span>
                        </div>
                    </div>
                    <div class="bg-slate-50 p-3.5 rounded-xl border border-slate-100">
                        <span class="text-[11px] font-semibold text-slate-400 uppercase tracking-wider block">Perintah Cepat CLI</span>
                        <div class="flex items-center justify-between gap-2 mt-1">
                            <code class="text-xs font-mono text-slate-800 truncate" x-text="gitStatus?.quickCommand || 'npm run release:git'">npm run release:git</code>
                            <button type="button" @click="copyGitCliCommand()" class="text-teal-600 hover:text-teal-700 text-xs font-bold cursor-pointer border-0 bg-transparent flex items-center gap-1 shrink-0">
                                <i class="fas fa-copy"></i>
                                <span x-text="isGitCopied ? 'Tersalin!' : 'Salin'">Salin</span>
                            </button>
                        </div>
                    </div>
                </div>
            </div>

            <!-- Git Update Log Table -->
            <div class="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
                <div class="p-4 sm:px-6 border-b border-slate-100 flex items-center justify-between">
                    <div>
                        <h3 class="text-sm font-bold text-slate-800 m-0">Log Riwayat Pembaruan & Tag Git Upstream</h3>
                        <p class="text-xs text-slate-500 m-0 mt-0.5">Daftar rilis dan catatan commit yang disinkronkan ke repositori publik cakipin/cmsMu-go</p>
                    </div>
                    <span class="px-2.5 py-1 text-xs font-mono text-slate-600 bg-slate-100 rounded-lg" x-text="(gitStatus?.logs?.length || 0) + ' Log Rilis'"></span>
                </div>

                <div class="overflow-x-auto">
                    <table class="w-full text-left text-xs text-slate-600">
                        <thead class="bg-slate-50/70 border-b border-slate-100 text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                            <tr>
                                <th class="py-3 px-4 sm:px-6">Tag / Versi</th>
                                <th class="py-3 px-4">Catatan Perubahan (Changelog)</th>
                                <th class="py-3 px-4">Tanggal Rilis</th>
                                <th class="py-3 px-4 text-center">Status Git</th>
                            </tr>
                        </thead>
                        <tbody class="divide-y divide-slate-100">
                            <template x-if="!gitStatus?.logs || gitStatus.logs.length === 0">
                                <tr>
                                    <td colspan="4" class="py-8 text-center text-slate-400">
                                        <i class="fab fa-github text-3xl mb-2 text-slate-300 block"></i>
                                        <p class="m-0 text-xs font-medium text-slate-500">Belum ada riwayat rilis git tercatat</p>
                                    </td>
                                </tr>
                            </template>
                            <template x-for="(log, idx) in (gitStatus?.logs || [])" :key="(log.id || log.version) + '-' + (log.date || '') + '-' + idx">
                                <tr class="hover:bg-slate-50 transition-colors">
                                    <td class="py-3.5 px-4 sm:px-6 font-bold text-slate-800 whitespace-nowrap">
                                        <div class="flex items-center gap-1.5">
                                            <span class="px-2 py-1 rounded-md bg-slate-900 text-white font-mono text-xs font-bold" x-text="log.tag"></span>
                                            <span class="px-1.5 py-0.5 rounded text-[10px] font-bold border" :class="getReleaseTypeBadge(log.version)" x-text="getReleaseType(log.version)"></span>
                                        </div>
                                    </td>
                                    <td class="py-3.5 px-4 max-w-md text-slate-600" x-text="log.changelog || '-'"></td>
                                    <td class="py-3.5 px-4 text-slate-500 whitespace-nowrap" x-text="log.date || '-'"></td>
                                    <td class="py-3.5 px-4 text-center whitespace-nowrap">
                                        <span class="px-2.5 py-1 rounded-full text-[10px] font-bold flex items-center justify-center gap-1 w-fit mx-auto"
                                              :class="log.status === 'pushed' ? 'bg-emerald-100 text-emerald-700' : 'bg-amber-100 text-amber-700'">
                                            <i :class="log.status === 'pushed' ? 'fas fa-check-circle' : 'fas fa-clock'"></i>
                                            <span x-text="log.status === 'pushed' ? 'Tersinkron' : 'Pending Push'"></span>
                                        </span>
                                    </td>
                                </tr>
                            </template>
                        </tbody>
                    </table>
                </div>
            </div>
        </div>
`;

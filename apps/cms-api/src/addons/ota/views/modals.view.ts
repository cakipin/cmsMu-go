export const otaModalsView = `
    <!-- IN-SYSTEM MODAL: MANUAL UPDATE CONFIRMATION (SOP 16) -->
    <div x-show="showManualModal" style="display:none;" 
         class="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs transition-opacity"
         @keydown.escape.window="showManualModal = false">
        <div class="bg-white rounded-2xl max-w-md w-full shadow-2xl border border-slate-200 overflow-hidden transform transition-all"
             @click.outside="showManualModal = false">
            <div class="px-6 py-4 border-b border-slate-100 flex items-center justify-between bg-teal-50/50">
                <div class="flex items-center gap-2">
                    <div class="w-8 h-8 rounded-lg bg-teal-100 text-teal-700 flex items-center justify-center text-sm">
                        <i class="fas fa-bolt"></i>
                    </div>
                    <h3 class="text-sm font-bold text-slate-800 m-0">Jalankan Pembaruan Manual</h3>
                </div>
                <button @click="showManualModal = false" class="text-slate-400 hover:text-slate-600 border-0 bg-transparent cursor-pointer">
                    <i class="fas fa-times"></i>
                </button>
            </div>
            <div class="p-6 text-xs text-slate-600 leading-relaxed">
                <p class="m-0 mb-3">Sistem akan menyelaraskan integritas skema database D1 dan memvalidasi status sistem secara langsung dengan Core CMSMu terkini.</p>
                <div class="p-3 bg-slate-50 rounded-xl border border-slate-200 mb-3">
                    <span class="font-semibold text-slate-700 block mb-1">Tindakan Sistem:</span>
                    <p class="m-0 text-[11px] text-slate-600">Eksekusi migrasi skema D1 (auto-migration), verifikasi manifest, dan penyegaran cache lokal.</p>
                </div>
                <p class="m-0 text-[11px] text-slate-500">Proses ini aman, tanpa downtime, dan tidak akan merusak data artikel maupun tema kustom Anda.</p>
            </div>
            <div class="px-6 py-4 border-t border-slate-100 bg-slate-50/50 flex justify-end gap-2.5">
                <button @click="showManualModal = false" class="px-4 py-2 rounded-xl text-xs font-semibold bg-white border border-slate-200 text-slate-600 hover:bg-slate-100 cursor-pointer">
                    Batal
                </button>
                <button @click="executeManualUpdate()" :disabled="isApplying"
                        class="px-5 py-2 rounded-xl text-xs font-semibold bg-teal-600 hover:bg-teal-700 text-white shadow-sm flex items-center gap-2 cursor-pointer border-0">
                    <i class="fas" :class="isApplying ? 'fa-spinner fa-spin' : 'fa-bolt'"></i>
                    <span x-text="isApplying ? 'Menerapkan...' : 'Mulai Pembaruan'">Mulai Pembaruan</span>
                </button>
            </div>
        </div>
    </div>

    <!-- IN-SYSTEM MODAL: PUSH UPDATE (SOP 16 - Zero Native Browser Alert) -->
    <div x-show="showPushModal" style="display:none;" 
         class="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs transition-opacity"
         @keydown.escape.window="showPushModal = false">
        <div class="bg-white rounded-2xl max-w-lg w-full shadow-2xl border border-slate-200 overflow-hidden transform transition-all"
             @click.outside="showPushModal = false">
            <div class="px-6 py-4 border-b border-slate-100 flex items-center justify-between bg-slate-50/50">
                <div class="flex items-center gap-2">
                    <div class="w-8 h-8 rounded-lg bg-teal-50 text-teal-600 flex items-center justify-center text-sm">
                        <i class="fas fa-paper-plane"></i>
                    </div>
                    <h3 class="text-sm font-bold text-slate-800 m-0">Push Pembaruan Baru ke Pengguna</h3>
                </div>
                <button @click="showPushModal = false" class="text-slate-400 hover:text-slate-600 border-0 bg-transparent cursor-pointer">
                    <i class="fas fa-times"></i>
                </button>
            </div>
            <div class="p-6 space-y-4 text-xs">
                <div>
                    <div class="flex items-center justify-between mb-1.5">
                        <label class="font-semibold text-slate-700">Nomor Versi Rilis</label>
                        <span class="text-[11px] text-slate-400">Versi Terkini: <strong class="text-teal-600 font-mono font-bold" x-text="'v' + activeVersion"></strong></span>
                    </div>
                    <!-- SemVer Helper Shortcuts -->
                    <div class="flex flex-wrap items-center gap-1.5 mb-2">
                        <span class="text-[10px] text-slate-400 font-medium">Bantu SemVer:</span>
                        <button type="button" @click="suggestVersion('patch')" class="px-2 py-0.5 rounded-md text-[10px] font-bold bg-blue-50 text-blue-700 border border-blue-200 hover:bg-blue-100 cursor-pointer transition-all">
                            + Patch (Bugfix)
                        </button>
                        <button type="button" @click="suggestVersion('minor')" class="px-2 py-0.5 rounded-md text-[10px] font-bold bg-purple-50 text-purple-700 border border-purple-200 hover:bg-purple-100 cursor-pointer transition-all">
                            + Minor (Fitur)
                        </button>
                        <button type="button" @click="suggestVersion('major')" class="px-2 py-0.5 rounded-md text-[10px] font-bold bg-amber-50 text-amber-700 border border-amber-200 hover:bg-amber-100 cursor-pointer transition-all">
                            + Major (Break)
                        </button>
                    </div>
                    <input type="text" x-model="pushForm.version" placeholder="contoh: 0.1.3"
                           class="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-xs focus:outline-teal-500 bg-slate-50/30 font-mono">
                    
                    <!-- Version Conflict Warning -->
                    <template x-if="isVersionConflict()">
                        <div class="mt-2 p-2.5 rounded-xl bg-amber-50 border border-amber-200 flex items-start gap-2 text-amber-800 text-[11px] leading-relaxed">
                            <i class="fas fa-exclamation-triangle mt-0.5 text-amber-500 shrink-0"></i>
                            <div>
                                <strong class="font-bold">Perhatian:</strong> Versi <span class="font-mono font-bold" x-text="pushForm.version"></span> sama atau lebih rendah dari versi aktif (<span class="font-mono font-bold" x-text="activeVersion"></span>). Instansi pengguna (downstream) <strong>tidak akan mendeteksi notifikasi pembaruan</strong> kecuali nomor patch dinaikkan (klik tombol <em>+ Patch</em> di atas).
                            </div>
                        </div>
                    </template>
                </div>
                <div>
                    <label class="font-semibold text-slate-700 block mb-1.5">Saluran Distribusi</label>
                    <select x-model="pushForm.channel" class="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-xs focus:outline-teal-500 bg-white">
                        <option value="stable">Stable (Publik & Rekomendasi)</option>
                        <option value="beta">Beta (Pengujian Internal)</option>
                    </select>
                </div>
                <div>
                    <label class="font-semibold text-slate-700 block mb-1.5">Catatan Rilis (Changelog)</label>
                    <textarea x-model="pushForm.changelog" rows="3" placeholder="Rangkuman perbaikan atau fitur baru pada rilis ini..."
                              class="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-xs focus:outline-teal-500 bg-slate-50/30"></textarea>
                </div>
            </div>
            <div class="px-6 py-4 border-t border-slate-100 bg-slate-50/50 flex justify-end gap-2.5">
                <button @click="showPushModal = false" class="px-4 py-2 rounded-xl text-xs font-semibold bg-white border border-slate-200 text-slate-600 hover:bg-slate-100 cursor-pointer">
                    Batal
                </button>
                <button @click="submitPush()" :disabled="isPushing"
                        class="px-5 py-2 rounded-xl text-xs font-semibold bg-teal-600 hover:bg-teal-700 text-white shadow-sm flex items-center gap-2 cursor-pointer border-0">
                    <i class="fas" :class="isPushing ? 'fa-spinner fa-spin' : 'fa-check'"></i>
                    <span x-text="isPushing ? 'Menyiarkan Rilis...' : 'Publikasikan Sekarang'">Publikasikan Sekarang</span>
                </button>
            </div>
        </div>
    </div>

    <!-- IN-SYSTEM MODAL: APPLY UPDATE CONFIRMATION (SOP 16) -->
    <div x-show="showApplyModal" style="display:none;" 
         class="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs transition-opacity"
         @keydown.escape.window="showApplyModal = false">
        <div class="bg-white rounded-2xl max-w-lg w-full shadow-2xl border border-slate-200 overflow-hidden transform transition-all"
             @click.outside="showApplyModal = false">
            <div class="px-6 py-4 border-b border-slate-100 flex items-center justify-between bg-teal-50/50">
                <div class="flex items-center gap-2">
                    <div class="w-8 h-8 rounded-lg bg-teal-100 text-teal-700 flex items-center justify-center text-sm">
                        <i class="fas fa-bolt"></i>
                    </div>
                    <div>
                        <h3 class="text-sm font-bold text-slate-800 m-0">Terapkan Pembaruan CMSMu</h3>
                        <span class="text-[11px] text-teal-700 font-mono" x-text="'Target Versi: v' + (updateInfo?.latestVersion || '0.1.2')"></span>
                    </div>
                </div>
                <button @click="showApplyModal = false" class="text-slate-400 hover:text-slate-600 border-0 bg-transparent cursor-pointer">
                    <i class="fas fa-times"></i>
                </button>
            </div>
            <div class="p-6 text-xs text-slate-600 leading-relaxed space-y-3.5">
                <p class="m-0">Anda akan menerapkan pembaruan sistem ke versi <strong class="text-slate-900 font-bold" x-text="'v' + (updateInfo?.latestVersion || '0.1.2')">v0.1.2</strong>.</p>
                <div class="p-3 bg-amber-50/70 rounded-xl border border-amber-200/70 text-amber-900">
                    <span class="font-bold block mb-1">Catatan Pembaruan (Changelog):</span>
                    <p class="m-0 text-[11px] leading-relaxed italic" x-text="updateInfo?.changelog || '-'"></p>
                </div>

                <!-- Arsitektur Pembaruan Hybrid (2 Bagian) -->
                <div class="space-y-2">
                    <span class="font-bold text-slate-800 block text-xs">Arsitektur Pembaruan Hybrid (2 Bagian):</span>
                    
                    <!-- Bagian 1: Database Schema (D1) -->
                    <div class="p-3 rounded-xl border border-emerald-200/80 bg-emerald-50/50 flex items-start gap-3">
                        <div class="w-7 h-7 rounded-lg bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0 mt-0.5">
                            <i class="fas fa-database text-xs"></i>
                        </div>
                        <div class="flex-1 min-w-0">
                            <div class="flex items-center justify-between gap-2">
                                <span class="font-bold text-emerald-950 text-xs">1. Skema Database (Cloudflare D1)</span>
                                <span class="px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-100 text-emerald-800">Otomatis 100%</span>
                            </div>
                            <p class="text-[11px] text-emerald-800 m-0 mt-0.5">
                                Eksekusi auto-migration D1 seketika tanpa downtime untuk menyelaraskan tabel &amp; kolom terbaru.
                            </p>
                        </div>
                    </div>

                    <!-- Bagian 2: Serverless Worker Code (Cloudflare Pages) -->
                    <template x-if="hasDeployHook">
                        <div class="p-3 rounded-xl border border-teal-200/80 bg-teal-50/50 flex items-start gap-3">
                            <div class="w-7 h-7 rounded-lg bg-teal-100 text-teal-700 flex items-center justify-center shrink-0 mt-0.5">
                                <i class="fas fa-cloud-upload-alt text-xs"></i>
                            </div>
                            <div class="flex-1 min-w-0">
                                <div class="flex items-center justify-between gap-2">
                                    <span class="font-bold text-teal-950 text-xs">2. Kode Serverless (Cloudflare Pages)</span>
                                    <span class="px-2 py-0.5 rounded text-[10px] font-bold bg-teal-100 text-teal-800">Deploy Hook Aktif</span>
                                </div>
                                <p class="text-[11px] text-teal-800 m-0 mt-0.5">
                                    Webhook Deploy Hook akan dipicu otomatis setelah migrasi database selesai untuk mengompilasi ulang bundle Worker.
                                </p>
                            </div>
                        </div>
                    </template>

                    <template x-if="!hasDeployHook">
                        <div class="p-3 rounded-xl border border-amber-300 bg-amber-50/80 flex items-start gap-3">
                            <div class="w-7 h-7 rounded-lg bg-amber-100 text-amber-800 flex items-center justify-center shrink-0 mt-0.5">
                                <i class="fas fa-exclamation-triangle text-xs"></i>
                            </div>
                            <div class="flex-1 min-w-0">
                                <div class="flex items-center justify-between gap-2">
                                    <span class="font-bold text-amber-950 text-xs">2. Kode Serverless (Cloudflare Pages)</span>
                                    <span class="px-2 py-0.5 rounded text-[10px] font-bold bg-amber-200 text-amber-900">Perlu Setup Hook</span>
                                </div>
                                <p class="text-[11px] text-amber-800 m-0 mt-0.5 leading-relaxed">
                                    <strong>Deploy Hook belum terpasang.</strong> Migrasi database D1 akan diterapkan, namun kode serverless Worker memerlukan rebuild / deploy ulang manual di Cloudflare Pages agar update aktif 100%.
                                </p>
                                <div class="mt-1.5">
                                    <span class="text-[10px] text-amber-900 font-medium">💡 Tip: Pasang Deploy Hook di menu pengaturan agar pembaruan kode berjalan otomatis.</span>
                                </div>
                            </div>
                        </div>
                    </template>
                </div>

                <p class="m-0 text-[11px] text-slate-400">Proses pembaruan skema database berjalan aman tanpa downtime.</p>
            </div>
            <div class="px-6 py-4 border-t border-slate-100 bg-slate-50/50 flex justify-end gap-2.5">
                <button @click="showApplyModal = false" class="px-4 py-2 rounded-xl text-xs font-semibold bg-white border border-slate-200 text-slate-600 hover:bg-slate-100 cursor-pointer">
                    Batal
                </button>
                <button @click="executeApplyUpdate()" :disabled="isApplying"
                        class="px-5 py-2 rounded-xl text-xs font-bold bg-teal-600 hover:bg-teal-700 text-white shadow-xs flex items-center gap-2 cursor-pointer border-0">
                    <i class="fas" :class="isApplying ? 'fa-spinner fa-spin' : 'fa-check'"></i>
                    <span x-text="isApplying ? 'Menerapkan...' : 'Ya, Perbarui Sekarang'">Ya, Perbarui Sekarang</span>
                </button>
            </div>
        </div>
    </div>

    <!-- MODAL CLEAR RELEASES (In-System Confirmation) -->
    <div x-show="showClearReleasesModal" class="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs" x-cloak>
        <div class="bg-white rounded-2xl max-w-md w-full shadow-2xl border border-slate-100 overflow-hidden transform transition-all">
            <div class="p-6 border-b border-slate-100">
                <div class="w-12 h-12 rounded-2xl bg-rose-50 text-rose-600 flex items-center justify-center mb-4">
                    <i class="fas fa-trash-alt text-xl"></i>
                </div>
                <h3 class="text-base font-bold text-slate-800 m-0">Bersihkan Log Riwayat Rilis?</h3>
                <p class="text-xs text-slate-500 m-0 mt-1.5 leading-relaxed">
                    Tindakan ini akan menghapus log riwayat rilis arsip lama dari database Cloudflare D1. Rilis aktif terkini tetap dipertahankan.
                </p>
            </div>
            <div class="px-6 py-4 border-t border-slate-100 bg-slate-50/50 flex justify-end gap-2.5">
                <button type="button" @click="showClearReleasesModal = false" class="px-4 py-2 rounded-xl text-xs font-semibold bg-white border border-slate-200 text-slate-600 hover:bg-slate-100 cursor-pointer">
                    Batal
                </button>
                <button type="button" @click="executeClearReleases()" :disabled="isClearingReleases"
                        class="px-5 py-2 rounded-xl text-xs font-bold bg-rose-600 hover:bg-rose-700 text-white shadow-xs flex items-center gap-2 cursor-pointer border-0">
                    <i class="fas" :class="isClearingReleases ? 'fa-spinner fa-spin' : 'fa-check'"></i>
                    <span x-text="isClearingReleases ? 'Membersihkan...' : 'Ya, Bersihkan Log'">Ya, Bersihkan Log</span>
                </button>
            </div>
        </div>
    </div>

    <!-- MODAL CLEAR CLIENTS (In-System Confirmation) -->
    <div x-show="showClearClientsModal" class="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs" x-cloak>
        <div class="bg-white rounded-2xl max-w-md w-full shadow-2xl border border-slate-100 overflow-hidden transform transition-all">
            <div class="p-6 border-b border-slate-100">
                <div class="w-12 h-12 rounded-2xl bg-amber-50 text-amber-600 flex items-center justify-center mb-4">
                    <i class="fas fa-eraser text-xl"></i>
                </div>
                <h3 class="text-base font-bold text-slate-800 m-0">Kosongkan Data Pemantauan Klien?</h3>
                <p class="text-xs text-slate-500 m-0 mt-1.5 leading-relaxed">
                    Apakah Anda yakin ingin mengosongkan seluruh data instansi klien di Hub? Tabel akan kembali menjadi 0 Instansi dan hanya akan terisi secara dinamis saat klien downstream menghubungi Hub.
                </p>
            </div>
            <div class="px-6 py-4 border-t border-slate-100 bg-slate-50/50 flex justify-end gap-2.5">
                <button type="button" @click="showClearClientsModal = false" class="px-4 py-2 rounded-xl text-xs font-semibold bg-white border border-slate-200 text-slate-600 hover:bg-slate-100 cursor-pointer">
                    Batal
                </button>
                <button type="button" @click="executeClearClients()" :disabled="isClearingClients"
                        class="px-5 py-2 rounded-xl text-xs font-bold bg-rose-600 hover:bg-rose-700 text-white shadow-xs flex items-center gap-2 cursor-pointer border-0">
                    <i class="fas" :class="isClearingClients ? 'fa-spinner fa-spin' : 'fa-check'"></i>
                    <span x-text="isClearingClients ? 'Mengosongkan...' : 'Ya, Kosongkan Data'">Ya, Kosongkan Data</span>
                </button>
            </div>
        </div>
    </div>

    <!-- MODAL GIT PUSH SYNC (In-System Modal) -->
    <div x-show="showGitPushModal" class="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs" x-cloak>
        <div class="bg-white rounded-2xl max-w-lg w-full shadow-2xl border border-slate-100 overflow-hidden transform transition-all">
            <div class="p-6 border-b border-slate-100">
                <div class="flex items-center gap-3 mb-3">
                    <div class="w-10 h-10 rounded-xl bg-slate-900 text-white flex items-center justify-center shrink-0">
                        <i class="fab fa-github text-lg"></i>
                    </div>
                    <div>
                        <h3 class="text-base font-bold text-slate-900 m-0">Sinkronisasi Rilis ke Git Upstream</h3>
                        <p class="text-xs text-slate-500 m-0">Push update source code dan git tag ke cakipin/cmsMu-go</p>
                    </div>
                </div>

                <div class="space-y-3 mt-4 text-xs text-slate-600">
                    <div class="p-3.5 bg-slate-50 rounded-xl border border-slate-200/80 space-y-2">
                        <div class="flex items-center justify-between">
                            <span class="text-slate-500">Versi Target:</span>
                            <span class="font-mono font-bold text-slate-800 bg-white px-2 py-0.5 rounded border border-slate-200" x-text="'v' + activeVersion"></span>
                        </div>
                        <div class="flex items-center justify-between">
                            <span class="text-slate-500">Remote Upstream:</span>
                            <span class="font-mono text-slate-700 font-semibold">public-release (main)</span>
                        </div>
                        <div class="flex items-center justify-between">
                            <span class="text-slate-500">Repository GitHub:</span>
                            <span class="font-mono text-teal-600 font-semibold">cakipin/cmsMu-go</span>
                        </div>
                    </div>

                    <div class="p-3 bg-amber-50 border border-amber-200 rounded-xl text-amber-800 text-[11px] leading-relaxed">
                        <p class="m-0 font-bold flex items-center gap-1.5"><i class="fas fa-info-circle"></i> Otomatisasi Git Push:</p>
                        <p class="m-0 mt-1">Anda dapat menjalankan perintah otomatis di terminal CLI atau menandai rilis ini sebagai sudah disinkronkan.</p>
                        <div class="mt-2.5 p-2 bg-slate-900 rounded-lg flex items-center justify-between gap-2 text-white font-mono text-[11px]">
                            <code class="text-emerald-400 truncate">npm run release:git</code>
                            <button type="button" @click="copyGitCliCommand()" class="text-xs text-slate-300 hover:text-white font-sans font-bold cursor-pointer border-0 bg-transparent flex items-center gap-1 shrink-0">
                                <i class="fas fa-copy"></i>
                                <span x-text="isGitCopied ? 'Tersalin!' : 'Salin'">Salin</span>
                            </button>
                        </div>
                    </div>
                </div>
            </div>

            <div class="px-6 py-4 border-t border-slate-100 bg-slate-50/50 flex justify-end gap-2.5">
                <button type="button" @click="showGitPushModal = false" class="px-4 py-2 rounded-xl text-xs font-semibold bg-white border border-slate-200 text-slate-600 hover:bg-slate-100 cursor-pointer">
                    Tutup
                </button>
                <button type="button" @click="executeConfirmGitPush()" :disabled="isPushingGit"
                        class="px-5 py-2 rounded-xl text-xs font-bold bg-slate-900 hover:bg-slate-800 text-white shadow-xs flex items-center gap-2 cursor-pointer border-0">
                    <i class="fas" :class="isPushingGit ? 'fa-spinner fa-spin' : 'fa-check-double'"></i>
                    <span x-text="isPushingGit ? 'Menyinkronkan...' : 'Konfirmasi Tersinkronkan'">Konfirmasi Tersinkronkan</span>
                </button>
            </div>
        </div>
    </div>
`;

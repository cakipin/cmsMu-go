export const otaClientView = `
    </template>

    <!-- Client System Status (Client Mode) -->
    <template x-if="!isHub">
        <div class="space-y-6">
            <!-- AUTO-UPDATE TOGGLE & MANUAL ACTION CARD -->
            <div class="bg-white rounded-xl border border-slate-200 shadow-xs p-5 sm:p-6">
                <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div class="flex items-start gap-3.5">
                        <div class="w-10 h-10 rounded-xl bg-teal-50 text-teal-600 flex items-center justify-center shrink-0 shadow-xs">
                            <i class="fas fa-magic text-base"></i>
                        </div>
                        <div>
                            <div class="flex items-center gap-2">
                                <h3 class="text-sm font-bold text-slate-800 m-0">Pembaruan Otomatis (Auto-Update)</h3>
                                <span class="px-2 py-0.5 rounded-full text-[10px] font-bold" 
                                      :class="autoUpdateEnabled ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' : 'bg-slate-100 text-slate-600 border border-slate-200'"
                                      x-text="autoUpdateEnabled ? 'Aktif (Otomatis)' : 'Manual (Dinonaktifkan)'">Aktif</span>
                            </div>
                            <p class="text-xs text-slate-500 m-0 mt-1 max-w-xl leading-relaxed">
                                Saat diaktifkan, sistem akan otomatis menerapkan migrasi skema database D1 di latar belakang setiap kali server rilis resmi <span class="font-mono">cms.labmu.dev</span> menyiarkan pembaruan baru.
                            </p>
                        </div>
                    </div>
                    
                    <!-- TOGGLE SWITCH -->
                    <div class="flex items-center gap-3 shrink-0 self-end sm:self-center">
                        <span class="text-xs font-medium text-slate-500" x-text="autoUpdateEnabled ? 'Otomatis' : 'Manual'"></span>
                        <button type="button" @click="toggleAutoUpdate()" :disabled="isTogglingAutoUpdate"
                                class="relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none"
                                :class="autoUpdateEnabled ? 'bg-teal-600' : 'bg-slate-200'">
                            <span class="pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow-sm ring-0 transition duration-200 ease-in-out"
                                  :class="autoUpdateEnabled ? 'translate-x-5' : 'translate-x-0'"></span>
                        </button>
                    </div>
                </div>
            </div>

            <!-- CLOUDFLARE PAGES DEPLOY HOOK AUTOMATION CARD -->
            <div class="bg-white rounded-xl border border-slate-200 shadow-xs p-5 sm:p-6">
                <div class="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
                    <div class="flex items-start gap-3.5">
                        <div class="w-10 h-10 rounded-xl bg-orange-50 text-orange-600 flex items-center justify-center shrink-0 shadow-xs text-lg">
                            <i class="fas fa-cloud-upload-alt"></i>
                        </div>
                        <div>
                            <div class="flex items-center gap-2">
                                <h3 class="text-sm font-bold text-slate-800 m-0">Otomasi Pembaruan Serverless (Cloudflare Pages Deploy Hook)</h3>
                                <span class="px-2 py-0.5 rounded-full text-[10px] font-bold border" 
                                      :class="hasDeployHook ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-amber-50 text-amber-700 border-amber-200'"
                                      x-text="hasDeployHook ? 'Terhubung (Otomatis 100%)' : 'Belum Dikonfigurasi'">Belum Dikonfigurasi</span>
                            </div>
                            <p class="text-xs text-slate-500 m-0 mt-1 max-w-xl leading-relaxed">
                                Kode backend serverless Cloudflare Pages bersifat <em>immutable bundle</em>. Agar pembaruan core backend, API router, dan tema langsung aktif saat memperbarui, pasang URL Deploy Hook Cloudflare Pages di bawah ini.
                            </p>
                        </div>
                    </div>

                    <button type="button" @click="showDeployHookGuide = !showDeployHookGuide"
                            class="px-3 py-1.5 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-all shrink-0 self-start shadow-2xs">
                        <i class="fas fa-book text-slate-400"></i>
                        <span x-text="showDeployHookGuide ? 'Tutup Panduan' : 'Panduan Setup'">Panduan Setup</span>
                    </button>
                </div>

                <!-- Input & Action Section -->
                <div class="mt-5 pt-4 border-t border-slate-100">
                    <template x-if="hasDeployHook && !showDeployHookInput">
                        <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3.5 bg-slate-50 rounded-xl border border-slate-200">
                            <div class="flex items-center gap-2.5 overflow-hidden">
                                <span class="w-2 h-2 rounded-full bg-emerald-500 shrink-0"></span>
                                <span class="text-xs text-slate-500 shrink-0">URL Hook Aktif:</span>
                                <code class="text-xs font-mono font-bold text-slate-800 truncate" x-text="deployHookMasked">https://api.cloudflare.com/...</code>
                            </div>
                            <div class="flex items-center gap-2 shrink-0">
                                <button type="button" @click="triggerDeployTest()" :disabled="isTriggeringDeploy"
                                        class="px-3 py-1.5 rounded-lg text-xs font-semibold bg-white border border-slate-200 hover:bg-slate-100 text-slate-700 flex items-center gap-1.5 cursor-pointer shadow-2xs transition-all">
                                    <i class="fas" :class="isTriggeringDeploy ? 'fa-spinner fa-spin text-teal-600' : 'fa-play text-emerald-600'"></i>
                                    <span>Uji Trigger Build</span>
                                </button>
                                <button type="button" @click="showDeployHookInput = true"
                                        class="px-3 py-1.5 rounded-lg text-xs font-semibold bg-white border border-slate-200 hover:bg-slate-100 text-slate-700 cursor-pointer shadow-2xs transition-all">
                                    Ganti URL
                                </button>
                                <button type="button" @click="removeDeployHook()" :disabled="isSavingDeployHook"
                                        class="px-3 py-1.5 rounded-lg text-xs font-semibold border border-rose-200 text-rose-600 hover:bg-rose-50 cursor-pointer transition-all">
                                    Hapus
                                </button>
                            </div>
                        </div>
                    </template>

                    <template x-if="!hasDeployHook || showDeployHookInput">
                        <div class="space-y-3">
                            <label class="block text-xs font-semibold text-slate-700">
                                Cloudflare Pages Deploy Hook URL
                            </label>
                            <div class="flex flex-col sm:flex-row gap-2">
                                <input type="url" x-model="deployHookInput" placeholder="https://api.cloudflare.com/client/v4/pages/projects/<project>/deploy_hooks/<id>"
                                       class="flex-1 px-3.5 py-2.5 rounded-xl border border-slate-200 text-xs font-mono focus:outline-teal-500 bg-slate-50/50">
                                <div class="flex items-center gap-2 shrink-0">
                                    <button type="button" @click="saveDeployHook()" :disabled="isSavingDeployHook"
                                            class="px-4 py-2.5 rounded-xl text-xs font-semibold bg-teal-600 hover:bg-teal-700 text-white shadow-xs transition-all flex items-center gap-2 cursor-pointer border-0">
                                        <i class="fas" :class="isSavingDeployHook ? 'fa-spinner fa-spin' : 'fa-save'"></i>
                                        <span>Simpan Hook</span>
                                    </button>
                                    <template x-if="hasDeployHook && showDeployHookInput">
                                        <button type="button" @click="showDeployHookInput = false"
                                                class="px-3 py-2.5 rounded-xl text-xs font-semibold bg-white border border-slate-200 text-slate-600 hover:bg-slate-50 cursor-pointer">
                                            Batal
                                        </button>
                                    </template>
                                </div>
                            </div>
                            <p class="m-0 text-[11px] text-slate-400">
                                Dapatkan URL Deploy Hook dari menu <em>Settings &gt; Builds &amp; deployments &gt; Deploy hooks</em> di proyek Cloudflare Pages Anda.
                            </p>
                        </div>
                    </template>
                </div>

                <!-- Step-by-Step Guidance Box -->
                <div x-show="showDeployHookGuide" class="mt-4 p-4 rounded-xl bg-slate-50 border border-slate-200/80 text-xs text-slate-600 space-y-3">
                    <div class="flex items-center justify-between">
                        <h4 class="text-xs font-bold text-slate-800 m-0 flex items-center gap-1.5">
                            <i class="fas fa-info-circle text-teal-600"></i>
                            <span>Langkah Mudah Membuat Deploy Hook di Cloudflare Pages</span>
                        </h4>
                        <a href="/docs/OTA_CLOUDFLARE_DEPLOY_HOOK_GUIDE.md" target="_blank" class="text-[11px] font-semibold text-teal-600 hover:underline flex items-center gap-1">
                            <span>Baca Dokumen Lengkap</span>
                            <i class="fas fa-external-link-alt text-[9px]"></i>
                        </a>
                    </div>
                    <ol class="m-0 pl-4 list-decimal space-y-1.5 text-[11px] text-slate-600 leading-relaxed">
                        <li>Buka <a href="https://dash.cloudflare.com" target="_blank" class="text-teal-600 font-semibold hover:underline">Cloudflare Dashboard</a> dan masuk ke menu <strong>Workers &amp; Pages</strong>.</li>
                        <li>Pilih proyek Cloudflare Pages situs CMSMu Anda.</li>
                        <li>Klik tab <strong>Settings</strong> &gt; pilih sub-menu <strong>Builds &amp; deployments</strong> &gt; gulir ke bawah ke bagian <strong>Deploy hooks</strong>.</li>
                        <li>Klik <strong>Add deploy hook</strong>, beri nama (misal: <code class="px-1 py-0.5 bg-white rounded border border-slate-200 font-mono">cmsmu-ota</code>), dan pilih branch <code class="px-1 py-0.5 bg-white rounded border border-slate-200 font-mono">main</code>.</li>
                        <li>Salin URL webhook yang dihasilkan, tempelkan ke kolom input di atas, dan klik <strong>Simpan Hook</strong>.</li>
                    </ol>
                </div>
            </div>
        </div>
    </template>`;

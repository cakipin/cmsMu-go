/**
 * 📦 OTA Manager Addon View
 * Antarmuka panel admin untuk mengelola distribusi Over-The-Air Update CMSMu (Dual-Role: Hub & Client).
 * Dipisahkan sesuai SOP Rule 20 (Clean Architecture & Batas < 1000 Baris)
 */

import { otaManagerScript } from "./view.client";
import { otaReportModal } from "./report.modal";
import { CORE_VERSION } from "./services/ota.service";
import { otaHubView } from "./views/hub.view";
import { otaClientView } from "./views/client.view";
import { otaModalsView } from "./views/modals.view";

const enhancedOtaReportModal = otaReportModal
  .replace(
    `<span>Kode & DB Sinkron</span>`,
    `<span x-text="updateReport?.deployTriggered ? 'Worker Rebuild Berjalan' : (updateReport?.hasDeployHook ? 'Kode & DB Sinkron' : 'Menunggu Rebuild Worker')">Kode & DB Sinkron</span>`
  )
  .replace(
    `<!-- Petunjuk Pasca Pembaruan -->`,
    `<!-- Status Rebuild Cloudflare Pages -->
            <template x-if="updateReport?.deployTriggered">
                <div class="p-3.5 bg-teal-50 border border-teal-200 rounded-xl text-teal-900 text-[11px] leading-relaxed flex items-start gap-2.5">
                    <i class="fas fa-rocket text-teal-600 mt-0.5 text-sm"></i>
                    <div>
                        <strong class="font-bold block mb-0.5">Cloudflare Pages Rebuild Terpicu Otomatis 🚀</strong>
                        <span>Sinyal Deploy Hook berhasil dikirim. Cloudflare Pages sedang mengompilasi ulang bundle Worker di latar belakang. Fitur baru serverless akan aktif dalam 1-2 menit.</span>
                    </div>
                </div>
            </template>
            <template x-if="!updateReport?.deployTriggered">
                <div class="p-3.5 bg-amber-50 border border-amber-200 rounded-xl text-amber-900 text-[11px] leading-relaxed flex items-start gap-2.5">
                    <i class="fas fa-exclamation-triangle text-amber-600 mt-0.5 text-sm"></i>
                    <div>
                        <strong class="font-bold block mb-0.5">Deploy Hook Belum Dipasang ⚠️</strong>
                        <span>Migrasi skema database D1 telah diterapkan dengan sukses. Namun kode serverless Worker belum diperbarui secara otomatis. Silakan pasang Deploy Hook di menu pengaturan atau lakukan redeploy manual di Cloudflare Pages.</span>
                    </div>
                </div>
            </template>
            <!-- Petunjuk Pasca Pembaruan -->`
  );

export const otaView = `
<div class="animate-fade" style="padding-bottom:60px;" x-data="otaManagerData()">
    <!-- Header Section -->
    <div class="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 mb-6">
        <div>
            <div class="flex items-center gap-2.5">
                <div class="w-10 h-10 rounded-xl bg-teal-50 text-teal-600 flex items-center justify-center text-lg shadow-xs">
                    <i class="fas" :class="isHub ? 'fa-cloud-upload-alt' : 'fa-cloud-download-alt'"></i>
                </div>
                <div>
                    <h2 class="text-xl font-bold text-slate-800 m-0" x-text="isHub ? 'OTA Manager (Pusat Distribusi)' : 'OTA Updater (Pembaruan Sistem)'">OTA Manager</h2>
                    <p class="text-xs text-slate-500 m-0 mt-0.5" x-text="isHub ? 'Pusat Distribusi Pembaruan Over-The-Air & Rilis Core CMSMu' : 'Pusat Pembaruan Otomatis & Sinkronisasi Skema CMSMu dari Server Pusat'">Pusat Distribusi Pembaruan Over-The-Air & Auto-Migration CMSMu</p>
                </div>
            </div>
        </div>
        <div class="flex items-center gap-2.5">
            <button @click="checkUpdates(true)" :disabled="isLoading" 
                    class="px-3.5 py-2 rounded-xl text-xs font-semibold bg-white border border-slate-200 text-slate-700 hover:bg-slate-50 transition-all flex items-center gap-2 cursor-pointer shadow-xs">
                <i class="fas" :class="isLoading ? 'fa-spinner fa-spin text-teal-600' : 'fa-sync-alt'"></i>
                <span>Periksa Pembaruan</span>
            </button>
            <template x-if="!isHub">
                <button @click="openManualUpdateModal()" :disabled="isApplying" 
                        class="px-3.5 py-2 rounded-xl text-xs font-semibold bg-teal-600 hover:bg-teal-700 text-white shadow-xs transition-all flex items-center gap-2 cursor-pointer border-0">
                    <i class="fas" :class="isApplying ? 'fa-spinner fa-spin' : 'fa-bolt'"></i>
                    <span>Perbarui Manual</span>
                </button>
            </template>
            <template x-if="isHub">
                <button @click="openPushModal()" 
                        class="px-4 py-2 rounded-xl text-xs font-semibold bg-teal-600 hover:bg-teal-700 text-white shadow-sm transition-all flex items-center gap-2 cursor-pointer border-0">
                    <i class="fas fa-paper-plane"></i>
                    <span>Push Update ke Pengguna</span>
                </button>
            </template>
        </div>
    </div>

    <!-- CLIENT MODE BANNER: UPDATE AVAILABLE -->
    <template x-if="!isHub && hasUpdate">
        <div class="p-5 rounded-2xl bg-gradient-to-r from-amber-50 to-orange-50 border border-amber-200/80 shadow-xs mb-6">
            <div class="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
                <div class="flex items-start gap-3.5">
                    <div class="w-10 h-10 rounded-xl bg-amber-500 text-white flex items-center justify-center shrink-0 shadow-xs">
                        <i class="fas fa-rocket text-lg"></i>
                    </div>
                    <div>
                        <div class="flex items-center gap-2">
                            <h3 class="text-base font-bold text-amber-950 m-0">Pembaruan Core CMSMu Tersedia!</h3>
                            <span class="px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-amber-200 text-amber-900 uppercase" x-text="'v' + (updateInfo?.latestVersion || '0.1.2')">v0.1.2</span>
                        </div>
                        <p class="text-xs text-amber-800 m-0 mt-1 max-w-xl leading-relaxed" x-text="updateInfo?.changelog || 'Pembaruan core engine dan peningkatan stabilitas CMSMu.'"></p>
                        <p class="text-[11px] text-amber-700/80 m-0 mt-1">
                            Versi terpasang saat ini: <strong x-text="'v' + (statusData.currentCoreVersion || '0.1.1')">v0.1.1</strong> • 
                            Pusat rilis: <span class="font-mono font-semibold" x-text="updateInfo?.source === 'github' ? 'GitHub (cakipin/cmsMu-go)' : 'Hub (cms.labmu.dev)'">GitHub (cakipin/cmsMu-go)</span>
                        </p>
                    </div>
                </div>
                <div class="flex items-center gap-2 shrink-0">
                    <button @click="openApplyModal()" :disabled="isApplying"
                            class="px-5 py-2.5 rounded-xl text-xs font-bold bg-teal-600 hover:bg-teal-700 text-white shadow-xs transition-all flex items-center gap-2 cursor-pointer border-0">
                        <i class="fas" :class="isApplying ? 'fa-spinner fa-spin' : 'fa-bolt'"></i>
                        <span x-text="isApplying ? 'Memproses Pembaruan...' : 'Perbarui Sekarang'">Perbarui Sekarang</span>
                    </button>
                </div>
            </div>
        </div>
    </template>

    <!-- CLIENT MODE BANNER: UP TO DATE -->
    <template x-if="!isHub && !hasUpdate && !isLoading">
        <div class="p-4 rounded-2xl bg-emerald-50/70 border border-emerald-200/70 shadow-xs mb-6 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div class="flex items-center gap-3">
                <div class="w-8 h-8 rounded-lg bg-emerald-500 text-white flex items-center justify-center shrink-0">
                    <i class="fas fa-check"></i>
                </div>
                <div>
                    <h4 class="text-xs font-bold text-emerald-950 m-0">Sistem CMSMu Anda Sudah Dalam Versi Terkini</h4>
                    <p class="text-[11px] text-emerald-700 m-0 mt-0.5">Versi terpasang: <strong x-text="'v' + (statusData.currentCoreVersion || '${CORE_VERSION}')">v${CORE_VERSION}</strong> • Terhubung ke server rilis resmi <span class="font-mono">cms.labmu.dev</span></p>
                </div>
            </div>
            <div class="flex items-center gap-2">
                <button type="button" @click="openReportModal()" class="px-3 py-1.5 rounded-xl text-xs font-semibold bg-white border border-emerald-300 text-emerald-800 hover:bg-emerald-100/50 shadow-xs flex items-center gap-1.5 cursor-pointer">
                    <i class="fas fa-clipboard-list text-emerald-600"></i>
                    <span>Lihat Laporan Pembaruan</span>
                </button>
                <span class="px-2.5 py-1 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800">Tersinkron</span>
            </div>
        </div>
    </template>

    <!-- Status Metric Cards (3 Kolom Simetris) -->
    <div class="grid grid-cols-1 md:grid-cols-3 gap-4 mb-6">
        <div class="bg-white p-4 rounded-xl border border-slate-200 shadow-xs">
            <span class="text-[11px] font-semibold text-slate-400 uppercase tracking-wider block">Versi Core Framework</span>
            <div class="flex items-baseline gap-2 mt-1.5">
                <span class="text-2xl font-black text-slate-800" x-text="'v' + (statusData.currentCoreVersion || '${CORE_VERSION}')">v${CORE_VERSION}</span>
                <span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-700">Aktif</span>
            </div>
        </div>

        <div class="bg-white p-4 rounded-xl border border-slate-200 shadow-xs">
            <span class="text-[11px] font-semibold text-slate-400 uppercase tracking-wider block" x-text="isHub ? 'Versi Manifest Publik' : 'Versi Server Pusat'">Versi Manifest Publik</span>
            <div class="flex items-baseline gap-2 mt-1.5">
                <span class="text-2xl font-black text-teal-600" x-text="'v' + (isHub ? statusData.activeManifestVersion : (updateInfo?.latestVersion || statusData.currentCoreVersion || '${CORE_VERSION}'))">v${CORE_VERSION}</span>
                <span class="px-2 py-0.5 rounded-full text-[10px] font-bold" :class="isHub ? 'bg-teal-50 text-teal-700' : (hasUpdate ? 'bg-amber-100 text-amber-800' : 'bg-emerald-100 text-emerald-700')" x-text="isHub ? 'Online' : (hasUpdate ? 'Pembaruan Siap' : 'Mutakhir')">Online</span>
            </div>
        </div>

        <div class="bg-white p-4 rounded-xl border border-slate-200 shadow-xs">
            <span class="text-[11px] font-semibold text-slate-400 uppercase tracking-wider block">Integritas Database D1</span>
            <div class="flex items-baseline gap-2 mt-1.5">
                <span class="text-lg font-bold text-slate-800" x-text="statusData.databaseIntegrity?.status === 'synced' ? 'Tersinkron' : 'Perlu Migrasi'">Tersinkron</span>
                <span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-700" x-text="statusData.databaseIntegrity?.appliedMigrations + '/' + statusData.databaseIntegrity?.totalMigrations">3/3</span>
            </div>
        </div>
    </div>

    <!-- Hub Mode Sections (Releases, Clients, Git) -->
    ${otaHubView}

    <!-- Client System Status (Client Mode) -->
    ${otaClientView}

    <!-- In-System Modals (Manual, Push, Git, Deploy Hook Guide) -->
    ${otaModalsView}

    <!-- MODAL LAPORAN PEMBARUAN SISTEM (AUDIT REPORT) -->
    ${enhancedOtaReportModal}

    <!-- SCRIPT CLIENT ALPINE LOGIC (SELF-CONTAINED) -->
    <script>
    ${otaManagerScript}
    </script>
</div>
`;

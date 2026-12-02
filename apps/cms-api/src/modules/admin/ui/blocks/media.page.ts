export const mediaPage = `
<div x-show="view === 'media'" class="animate-fade" 
     style="min-height: calc(100vh - 80px); display: flex; flex-direction: column; background: #fff; border: 1px solid #e2e8f0; border-radius: 12px; overflow: hidden; box-shadow: 0 1px 3px rgba(0,0,0,0.02);"
     x-init="loadMedia()">
    
    <!-- TOP TOOLBAR -->
    <div class="p-3.5 sm:px-5 sm:py-3.5 border-b border-slate-100 bg-white flex flex-col sm:flex-row sm:justify-between sm:items-center gap-3 shrink-0">
        <div class="flex items-center justify-between sm:justify-start gap-3 w-full sm:w-auto">
            <h2 class="text-sm font-bold text-slate-800 m-0 flex items-center gap-1.5">
                Media Library <span x-show="mediaList.length" x-text="'(' + mediaList.length + ')'" class="text-xs font-normal text-slate-400"></span>
            </h2>
            
            <div x-show="selectedItems.length > 0" class="flex items-center gap-2 animate-fade">
                <button @click="deleteSelected()" :disabled="isDeleting" class="bg-red-50 hover:bg-red-100 text-red-600 border border-red-200 min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors flex items-center gap-1.5 active:scale-95">
                    <i class="fas fa-trash text-xs"></i> Hapus (<span x-text="selectedItems.length"></span>)
                </button>
                <button @click="selectedItems = []; activeMediaItem = null;" class="bg-slate-100 hover:bg-slate-200 text-slate-700 min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer transition-colors border-0 active:scale-95">
                    Batal
                </button>
            </div>
        </div>

        <div class="flex items-center gap-2 sm:gap-3 w-full sm:w-auto justify-between sm:justify-end">
            <button @click="toggleSelectAll()" class="text-xs text-teal-600 hover:text-teal-700 font-semibold hover:underline cursor-pointer bg-transparent border-0 py-1.5 whitespace-nowrap">
                <span x-text="selectedItems.length === filteredMedia.length && filteredMedia.length > 0 ? 'Batal Semua' : 'Pilih Semua'"></span>
            </button>

            <!-- Search Input -->
            <div class="relative flex-1 sm:flex-initial">
                <i class="fas fa-search absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 text-xs pointer-events-none"></i>
                <input type="text" x-model="mediaSearchQuery" aria-label="Cari berkas media" placeholder="Cari berkas..." 
                       class="pl-7 pr-6 py-2 text-xs rounded-lg border border-slate-200 focus:outline-none focus:ring-2 focus:ring-teal-500/20 focus:border-teal-500 w-full sm:w-48 md:w-56 transition-all text-slate-700">
                <button type="button" x-show="mediaSearchQuery" @click="mediaSearchQuery=''" aria-label="Bersihkan pencarian media" class="absolute right-2 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-700 text-xs border-0 bg-transparent cursor-pointer">&times;</button>
            </div>
            
            <!-- Upload Button Standar cmsMu -->
            <label class="bg-teal-600 hover:bg-teal-700 active:scale-[0.98] text-white px-3.5 py-2 min-h-[38px] rounded-lg text-xs font-semibold cursor-pointer shadow-xs transition-all flex items-center justify-center gap-1.5 whitespace-nowrap">
                <input type="file" multiple @change="uploadMedia($event)" class="hidden">
                <i class="fas" :class="isUploading ? 'fa-spinner fa-spin' : 'fa-cloud-upload-alt'"></i>
                <span x-text="isUploading ? '...' : 'Upload'"></span>
            </label>
        </div>
    </div>

    <!-- MAIN BODY -->
    <div class="flex flex-1 overflow-hidden h-full relative">
        
        <!-- GALLERY GRID -->
        <div class="flex-1 overflow-y-auto p-3 sm:p-5 bg-slate-50/70 relative">
            
            <!-- Grid Thumbnails Bebas Bug :style -->
            <div class="grid grid-cols-3 xs:grid-cols-4 sm:grid-cols-5 md:grid-cols-6 lg:grid-cols-7 xl:grid-cols-8 gap-2 sm:gap-2.5 pb-16">
                <template x-for="m in filteredMedia" :key="m.id || m.key">
                    <div @click="toggleSelection(m)" 
                         class="group relative aspect-square bg-white rounded-lg overflow-hidden border cursor-pointer transition-all duration-150 shadow-xs"
                         :class="isSelected(m) ? 'border-teal-500 ring-2 ring-teal-500/30 shadow-md scale-95' : 'border-slate-200 hover:border-teal-400 hover:shadow-xs'">
                        
                        <div class="w-full h-full flex items-center justify-center bg-slate-100">
                            <img :src="m.url" :alt="m.alt || m.title || (m.key ? m.key.split('/').pop() : 'Media')" loading="lazy" class="w-full h-full object-cover group-hover:scale-105 transition-transform duration-200"
                                 onerror="this.onerror=null;this.src='data:image/svg+xml;charset=UTF-8,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 width=%22100%22 height=%22100%22 viewBox=%220 0 100 100%22%3E%3Crect width=%22100%22 height=%22100%22 fill=%22%23f1f5f9%22/%3E%3Ctext x=%2250%22 y=%2254%22 text-anchor=%22middle%22 fill=%22%2394a3b8%22 font-family=%22sans-serif%22 font-size=%2211%22%3EGambar%3C/text%3E%3C/svg%3E'">
                        </div>

                        <!-- Checkmark Indicator -->
                        <div x-show="isSelected(m)" 
                             class="absolute top-1.5 right-1.5 w-5 h-5 rounded-full bg-teal-600 text-white flex items-center justify-center text-[10px] shadow-sm ring-1 ring-white">
                            <i class="fas fa-check"></i>
                        </div>
                        
                        <!-- Safe Filename Overlay (No Screen Overflow) -->
                        <div class="absolute inset-x-0 bottom-0 bg-gradient-to-t from-slate-900/80 via-slate-900/40 to-transparent text-white text-[9px] px-1.5 py-1 truncate pointer-events-none" 
                             x-text="m.key ? m.key.split('/').pop() : (m.title || '')"></div>
                    </div>
                </template>
            </div>

            <!-- Empty State -->
            <div x-show="filteredMedia.length === 0" class="flex flex-col items-center justify-center py-20 text-slate-400">
                <div class="w-12 h-12 rounded-full bg-slate-100 flex items-center justify-center text-slate-300 text-lg mb-2">
                    <i class="fas fa-images"></i>
                </div>
                <p class="text-xs font-medium text-slate-500 m-0">Tidak ada media ditemukan</p>
            </div>
        </div>

        <!-- DETAIL PANEL (DESKTOP SIDEBAR / MOBILE DRAWER OVERLAY) -->
        <!-- Backdrop Mobile -->
        <div x-show="activeMediaItem" @click="activeMediaItem = null" class="fixed inset-0 bg-slate-900/40 backdrop-blur-xs z-40 lg:hidden" x-transition.opacity></div>

        <div x-show="activeMediaItem" 
             class="fixed inset-y-0 right-0 z-50 w-full sm:w-80 lg:static lg:z-auto lg:w-72 bg-white border-l border-slate-100 flex flex-col shrink-0 h-full shadow-xl lg:shadow-xs"
             x-transition:enter="transition ease-out duration-200"
             x-transition:enter-start="translate-x-full"
             x-transition:enter-end="translate-x-0"
             x-transition:leave="transition ease-in duration-150"
             x-transition:leave-start="translate-x-0"
             x-transition:leave-end="translate-x-full">
            
            <div class="px-4 py-3.5 border-b border-slate-100 flex justify-between items-center bg-slate-50/70">
                <span class="text-xs font-bold text-slate-700 uppercase tracking-wider">Detail Media</span>
                <button @click="activeMediaItem=null" aria-label="Tutup panel detail media" class="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-500 hover:text-slate-700 flex items-center justify-center border-0 cursor-pointer transition-colors text-sm">
                    <i class="fas fa-times"></i>
                </button>
            </div>

            <div class="flex-1 overflow-y-auto p-4">
                <template x-if="activeMediaItem">
                    <div class="flex flex-col gap-3">
                        <div class="w-full aspect-video rounded-lg overflow-hidden bg-slate-50 border border-slate-100 p-2 flex items-center justify-center">
                            <img :src="activeMediaItem.url" :alt="activeMediaItem.alt || activeMediaItem.title || 'Pratinjau Media'" class="max-w-full max-h-full object-contain">
                        </div>
                        
                        <div class="text-xs text-slate-600 bg-slate-50 p-2.5 rounded-lg border border-slate-100">
                            <div class="font-bold text-slate-800 break-all mb-1 text-[11px]" x-text="activeMediaItem.key ? activeMediaItem.key.split('/').pop() : ''"></div>
                            <div class="text-[10px] text-slate-400" x-text="activeMediaItem.size ? Math.round(activeMediaItem.size/1024) + ' KB' : ''"></div>
                        </div>

                        <div class="space-y-2.5 mt-1">
                            <div>
                                <label class="text-[10px] font-bold text-slate-500 uppercase tracking-wider block mb-1">Nama File</label>
                                <input type="text" x-model="activeMediaMeta.filename" class="w-full px-2.5 py-2 border border-slate-200 rounded-lg text-xs focus:ring-2 focus:ring-teal-500/20 focus:border-teal-500 outline-none text-slate-700">
                            </div>

                            <div>
                                <label class="text-[10px] font-bold text-slate-500 uppercase tracking-wider block mb-1">Alt Text</label>
                                <input type="text" x-model="activeMediaMeta.alt" class="w-full px-2.5 py-2 border border-slate-200 rounded-lg text-xs focus:ring-2 focus:ring-teal-500/20 focus:border-teal-500 outline-none text-slate-700">
                            </div>
                            
                            <div>
                                <label class="text-[10px] font-bold text-slate-500 uppercase tracking-wider block mb-1">Judul</label>
                                <input type="text" x-model="activeMediaMeta.title" class="w-full px-2.5 py-2 border border-slate-200 rounded-lg text-xs focus:ring-2 focus:ring-teal-500/20 focus:border-teal-500 outline-none text-slate-700">
                            </div>

                            <div>
                                <label class="text-[10px] font-bold text-slate-500 uppercase tracking-wider block mb-1">Deskripsi</label>
                                <textarea x-model="activeMediaMeta.description" rows="2" class="w-full px-2.5 py-2 border border-slate-200 rounded-lg text-xs focus:ring-2 focus:ring-teal-500/20 focus:border-teal-500 outline-none text-slate-700 resize-none"></textarea>
                            </div>
                        </div>

                        <button @click="saveMediaMeta()" class="bg-teal-600 hover:bg-teal-700 active:scale-[0.98] text-white w-full py-2.5 px-4 min-h-[42px] rounded-lg text-xs font-semibold shadow-sm transition-all flex items-center justify-center gap-1.5 border-0 cursor-pointer mt-2" :disabled="isSavingMeta">
                            <i class="fas" :class="isSavingMeta ? 'fa-spinner fa-spin' : 'fa-save'"></i> 
                            <span x-text="isSavingMeta ? 'Menyimpan...' : 'Simpan Perubahan'"></span>
                        </button>
                    </div>
                </template>
            </div>
        </div>

    </div>
</div>
`;
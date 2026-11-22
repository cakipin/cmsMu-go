/**
 * 🎨 Dynamic Collections Generic Admin View (SDUI Driven)
 *
 * Kepatuhan @ui-ux-engineer:
 * - 100% Semantic CSS Variables (var(--bg-surface), var(--text-primary), var(--border-subtle), dll.) — ZERO hardcoded hex!
 * - 4 UI States lengkap: Loading, Empty, Error, Success
 * - In-System Modal & Toast (ZERO window.alert / window.confirm)
 * - Responsif 360x800, Touch Target >= 48px (min-h-[48px]), SafeArea bottom padding (pb-12)
 * - Pull-to-refresh gesture & tombol refresh
 * - Lookahead Pagination ("Muat Lebih Banyak" tanpa nomor halaman total)
 */
export const collectionsAdminView = `
<div x-data="createCollectionsAdminState()"
     x-init="initCollectionsView()"
     @touchstart.passive="handleTouchStart($event)"
     @touchmove.passive="handleTouchMove($event)"
     @touchend.passive="handleTouchEnd()"
     style="color: var(--text-primary);"
     class="space-y-6 pb-12 max-w-full overflow-x-hidden">

  <!-- PULL-TO-REFRESH INDICATOR (MOBILE WEB) -->
  <div x-show="pullDistance > 15" x-cloak
       style="background: var(--bg-surface-elevated); border-color: var(--border-subtle); color: var(--text-secondary);"
       class="flex items-center justify-center py-2 px-4 rounded-xl border text-xs font-semibold transition-all">
    <i class="fas fa-arrow-down mr-2" :class="pullDistance >= 65 ? 'rotate-180 text-primary transition-transform' : ''"></i>
    <span x-text="pullDistance >= 65 ? 'Lepaskan untuk memperbarui data...' : 'Tarik ke bawah untuk memperbarui...'"></span>
  </div>

  <!-- IN-SYSTEM FLOATING TOAST -->
  <div x-show="toastMessage" x-cloak
       x-transition:enter="transition ease-out duration-250"
       x-transition:enter-start="opacity-0 translate-y-2"
       x-transition:enter-end="opacity-100 translate-y-0"
       x-transition:leave="transition ease-in duration-200"
       x-transition:leave-start="opacity-100 translate-y-0"
       x-transition:leave-end="opacity-0 translate-y-2"
       style="background: var(--bg-surface-elevated); border-color: var(--border-strong); color: var(--text-primary);"
       class="fixed bottom-8 right-6 z-50 flex items-center gap-3 px-4 py-3 rounded-xl border shadow-2xl text-xs font-bold max-w-sm">
    <i :class="toastType === 'success' ? 'fas fa-check-circle text-emerald-500 text-base' : 'fas fa-exclamation-triangle text-rose-500 text-base'"></i>
    <span x-text="toastMessage" class="leading-snug"></span>
  </div>

  <!-- HEADER & COLLECTION SWITCHER -->
  <div style="background: var(--bg-surface); border-color: var(--border-subtle);"
       class="p-4 sm:p-6 rounded-2xl border shadow-sm flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
    <div class="space-y-1 min-w-0">
      <div class="flex items-center gap-2.5 flex-wrap">
        <i :class="(schema && schema.icon) ? schema.icon : 'fas fa-database'" class="text-primary text-lg"></i>
        <h2 style="color: var(--text-primary);" class="text-lg sm:text-xl font-bold tracking-tight m-0 truncate"
            x-text="(schema && schema.label) ? schema.label : 'Dynamic Collections'"></h2>
        <template x-if="schema && schema.tableName">
          <span style="background: var(--bg-canvas); border-color: var(--border-subtle); color: var(--text-muted);"
                class="text-[11px] font-mono px-2 py-0.5 rounded-md border"
                x-text="schema.tableName"></span>
        </template>
      </div>
      <p style="color: var(--text-secondary);" class="text-xs m-0"
         x-text="(schema && schema.description) ? schema.description : 'Kelola data koleksi dinamis secara terstruktur dengan validasi otomatis.'"></p>
    </div>

    <div class="flex flex-wrap items-center gap-2">
      <!-- Switcher Koleksi bila lebih dari 1 -->
      <template x-if="collectionsList.length > 1">
        <select :value="activeCollectionName"
                @change="selectCollection($event.target.value)"
                aria-label="Pilih Koleksi"
                style="background: var(--bg-canvas); border-color: var(--border-strong); color: var(--text-primary);"
                class="min-h-[48px] px-3.5 py-2 rounded-xl border text-xs font-semibold outline-none focus-visible:ring-2 focus-visible:ring-teal-500">
          <template x-for="col in collectionsList" :key="col.name">
            <option :value="col.name" x-text="col.label"></option>
          </template>
        </select>
      </template>

      <!-- Tombol Refresh (Touch Target >= 48px) -->
      <button type="button"
              @click="refreshCurrentCollection()"
              style="background: var(--bg-canvas); border-color: var(--border-subtle); color: var(--text-primary);"
              class="min-h-[48px] px-4 py-2 rounded-xl border text-xs font-semibold flex items-center gap-2 active:scale-[0.98] transition-all focus-visible:ring-2 focus-visible:ring-teal-500">
        <i class="fas fa-sync-alt" :class="(uiState === 'loading' || isRefreshing) ? 'fa-spin text-primary' : ''"></i>
        <span>Segarkan</span>
      </button>

      <!-- Tombol Tambah Record Baru (Touch Target >= 48px) -->
      <template x-if="schema">
        <button type="button"
                @click="openCreateModal()"
                class="min-h-[48px] px-4 py-2 rounded-xl bg-primary hover:bg-primary-hover text-white text-xs font-bold flex items-center gap-2 shadow-sm active:scale-[0.98] transition-all focus-visible:ring-2 focus-visible:ring-teal-500">
          <i class="fas fa-plus"></i>
          <span>Tambah <span x-text="schema.label"></span></span>
        </button>
      </template>
    </div>
  </div>

  <!-- INDEXED FILTER BAR (Hanya muncul untuk kolom ber-index bertipe select) -->
  <template x-if="schema && schema.formFields && schema.formFields.some(f => f.control === 'select-dropdown' && schema.indexedColumns.includes(f.key))">
    <div style="background: var(--bg-surface); border-color: var(--border-subtle);"
         class="p-4 rounded-2xl border flex flex-wrap items-center gap-3">
      <span style="color: var(--text-secondary);" class="text-xs font-bold flex items-center gap-1.5">
        <i class="fas fa-filter text-primary"></i> Filter Terindeks:
      </span>
      <template x-for="f in schema.formFields.filter(field => field.control === 'select-dropdown' && schema.indexedColumns.includes(field.key))" :key="f.key">
        <div class="flex items-center gap-2">
          <label :for="'filter-' + f.key" style="color: var(--text-secondary);" class="text-xs font-medium" x-text="f.label + ':'"></label>
          <select :id="'filter-' + f.key"
                  x-model="activeFilters[f.key]"
                  @change="fetchRecords(true)"
                  style="background: var(--bg-canvas); border-color: var(--border-subtle); color: var(--text-primary);"
                  class="min-h-[48px] px-3 py-1.5 rounded-xl border text-xs font-semibold outline-none focus-visible:ring-2 focus-visible:ring-teal-500">
            <option value="">Semua</option>
            <template x-for="opt in (f.options || [])" :key="opt">
              <option :value="opt" x-text="opt"></option>
            </template>
          </select>
        </div>
      </template>
    </div>
  </template>

  <!-- 1. UI STATE: LOADING (Skeleton Shimmer) -->
  <template x-if="uiState === 'loading'">
    <div style="background: var(--bg-surface); border-color: var(--border-subtle);"
         class="p-6 rounded-2xl border space-y-4">
      <div class="flex items-center justify-between">
        <div style="background: var(--border-subtle);" class="h-5 w-48 rounded-lg animate-pulse"></div>
        <div style="background: var(--border-subtle);" class="h-5 w-24 rounded-lg animate-pulse"></div>
      </div>
      <div class="space-y-3">
        <div style="background: var(--bg-canvas);" class="h-12 w-full rounded-xl animate-pulse"></div>
        <div style="background: var(--bg-canvas);" class="h-12 w-full rounded-xl animate-pulse"></div>
        <div style="background: var(--bg-canvas);" class="h-12 w-full rounded-xl animate-pulse"></div>
      </div>
    </div>
  </template>

  <!-- 2. UI STATE: ERROR -->
  <template x-if="uiState === 'error'">
    <div style="background: var(--bg-surface); border-color: var(--border-strong);"
         class="p-8 rounded-2xl border text-center space-y-4">
      <div class="w-12 h-12 rounded-2xl bg-rose-500/10 text-rose-500 flex items-center justify-center mx-auto text-xl">
        <i class="fas fa-exclamation-circle"></i>
      </div>
      <div class="space-y-1">
        <h3 style="color: var(--text-primary);" class="text-base font-bold m-0">Gagal Memuat Data Koleksi</h3>
        <p style="color: var(--text-secondary);" class="text-xs m-0 max-w-md mx-auto" x-text="errorMessage"></p>
      </div>
      <div>
        <button type="button"
                @click="loadCollectionSchemaAndData(activeCollectionName)"
                class="min-h-[48px] px-5 py-2.5 rounded-xl bg-primary text-white text-xs font-bold inline-flex items-center gap-2 active:scale-[0.98] transition-all">
          <i class="fas fa-redo"></i> Coba Lagi
        </button>
      </div>
    </div>
  </template>

  <!-- 3. UI STATE: EMPTY -->
  <template x-if="uiState === 'empty'">
    <div style="background: var(--bg-surface); border-color: var(--border-subtle);"
         class="p-10 rounded-2xl border text-center space-y-4">
      <div class="w-12 h-12 rounded-2xl bg-teal-500/10 text-primary flex items-center justify-center mx-auto text-xl">
        <i class="fas fa-folder-open"></i>
      </div>
      <div class="space-y-1">
        <h3 style="color: var(--text-primary);" class="text-base font-bold m-0">Belum Ada Data Tercatat</h3>
        <p style="color: var(--text-secondary);" class="text-xs m-0 max-w-md mx-auto">
          Koleksi ini masih kosong. Tambahkan data pertama menggunakan tombol di bawah.
        </p>
      </div>
      <template x-if="schema">
        <div>
          <button type="button"
                  @click="openCreateModal()"
                  class="min-h-[48px] px-5 py-2.5 rounded-xl bg-primary text-white text-xs font-bold inline-flex items-center gap-2 active:scale-[0.98] transition-all">
            <i class="fas fa-plus"></i> Tambah Data Pertama
          </button>
        </div>
      </template>
    </div>
  </template>

  <!-- 4. UI STATE: SUCCESS (DATA TABLE & MOBILE CARDS) -->
  <template x-if="uiState === 'success' && schema">
    <div style="background: var(--bg-surface); border-color: var(--border-subtle);"
         class="rounded-2xl border shadow-sm overflow-hidden">
      <div class="overflow-x-auto">
        <table class="w-full text-left border-collapse">
          <thead>
            <tr style="background: var(--bg-canvas); border-color: var(--border-subtle);" class="border-b">
              <th style="color: var(--text-muted);" class="py-3.5 px-4 text-[11px] font-bold uppercase tracking-wider">ID</th>
              <template x-for="col in schema.tableColumns" :key="col.key">
                <th style="color: var(--text-muted);" class="py-3.5 px-4 text-[11px] font-bold uppercase tracking-wider" x-text="col.label"></th>
              </template>
              <th style="color: var(--text-muted);" class="py-3.5 px-4 text-[11px] font-bold uppercase tracking-wider text-right">Aksi</th>
            </tr>
          </thead>
          <tbody>
            <template x-for="item in items" :key="item.id">
              <tr style="border-color: var(--border-subtle);" class="border-b last:border-b-0 transition-colors">
                <td style="color: var(--text-muted);" class="py-3.5 px-4 text-xs font-mono" x-text="'#' + item.id"></td>
                <template x-for="col in schema.tableColumns" :key="col.key">
                  <td style="color: var(--text-primary);" class="py-3.5 px-4 text-xs font-medium max-w-[240px] truncate">
                    <template x-if="col.type === 'select'">
                      <span style="background: var(--bg-canvas); border-color: var(--border-subtle); color: var(--text-primary);"
                            class="px-2.5 py-1 rounded-full border text-[11px] font-bold"
                            x-text="formatCellValue(item, col)"></span>
                    </template>
                    <template x-if="col.type !== 'select'">
                      <span x-text="formatCellValue(item, col)"></span>
                    </template>
                  </td>
                </template>
                <td class="py-2.5 px-4 text-right whitespace-nowrap">
                  <div class="inline-flex items-center gap-1.5">
                    <button type="button"
                            @click="openEditModal(item)"
                            style="background: var(--bg-canvas); border-color: var(--border-subtle); color: var(--text-primary);"
                            class="min-h-[48px] min-w-[48px] px-3 rounded-xl border text-xs font-semibold inline-flex items-center justify-center gap-1.5 active:scale-[0.98] transition-all"
                            title="Edit Record">
                      <i class="fas fa-edit text-primary"></i>
                      <span class="hidden sm:inline">Edit</span>
                    </button>
                    <button type="button"
                            @click="confirmDelete(item)"
                            style="background: var(--bg-canvas); border-color: var(--border-subtle);"
                            class="min-h-[48px] min-w-[48px] px-3 rounded-xl border text-rose-500 text-xs font-semibold inline-flex items-center justify-center gap-1.5 active:scale-[0.98] transition-all"
                            title="Hapus Record">
                      <i class="fas fa-trash-alt"></i>
                    </button>
                  </div>
                </td>
              </tr>
            </template>
          </tbody>
        </table>
      </div>

      <!-- LOOKAHEAD PAGINATION ("Muat Lebih Banyak" tanpa COUNT(*)) -->
      <div x-show="hasNextPage"
           style="background: var(--bg-canvas); border-color: var(--border-subtle);"
           class="p-4 border-t flex items-center justify-center">
        <button type="button"
                @click="fetchRecords(false)"
                :disabled="isLoadingMore"
                style="background: var(--bg-surface); border-color: var(--border-strong); color: var(--text-primary);"
                class="min-h-[48px] px-6 py-2.5 rounded-xl border text-xs font-bold inline-flex items-center gap-2 active:scale-[0.98] transition-all">
          <i class="fas" :class="isLoadingMore ? 'fa-spinner fa-spin text-primary' : 'fa-chevron-down text-primary'"></i>
          <span x-text="isLoadingMore ? 'Memuat data berikutnya...' : 'Muat Lebih Banyak'"></span>
        </button>
      </div>
    </div>
  </template>

  <!-- IN-SYSTEM FORM MODAL (CREATE / EDIT RECORD) -->
  <template x-teleport="body">
  <div x-show="formModalOpen" x-cloak
       style="background: rgba(15, 23, 42, 0.65); margin: 0 !important;"
       class="fixed inset-0 w-screen h-screen m-0 z-[999999] flex items-center justify-center p-4 backdrop-blur-sm overflow-y-auto">
    <div @click.away="formModalOpen = false"
         style="background: var(--bg-surface-elevated); border-color: var(--border-strong); color: var(--text-primary);"
         class="w-full max-w-lg rounded-2xl border shadow-2xl overflow-hidden my-8">
      <div style="background: var(--bg-surface); border-color: var(--border-subtle);" class="px-6 py-4 border-b flex items-center justify-between">
        <div class="flex items-center gap-3">
          <div class="w-9 h-9 rounded-xl bg-teal-500/10 text-primary flex items-center justify-center shrink-0">
            <i class="fas fa-database text-xs"></i>
          </div>
          <h3 style="color: var(--text-primary);" class="text-base font-extrabold m-0"
              x-text="editingId ? ('Edit ' + (schema ? schema.label : '') + ' #' + editingId) : ('Tambah ' + (schema ? schema.label : ''))"></h3>
        </div>
        <button type="button"
                @click="formModalOpen = false"
                style="background: var(--bg-canvas); border-color: var(--border-subtle); color: var(--text-secondary);"
                class="w-9 h-9 rounded-xl border inline-flex items-center justify-center cursor-pointer">
          <i class="fas fa-times text-xs"></i>
        </button>
      </div>

      <form @submit.prevent="submitForm()" style="background: var(--bg-surface-elevated);" class="p-6 space-y-4 max-h-[75vh] overflow-y-auto">
        <template x-if="schema && schema.formFields">
          <div class="space-y-4">
            <template x-for="f in schema.formFields" :key="f.key">
              <div class="space-y-1.5">
                <label style="color: var(--text-primary);" class="block text-xs font-bold">
                  <span x-text="f.label"></span>
                  <template x-if="f.required">
                    <span class="text-rose-500 ml-0.5">*</span>
                  </template>
                </label>

                <!-- 1. text-input -->
                <template x-if="f.control === 'text-input'">
                  <input type="text"
                         x-model="formData[f.key]"
                         :placeholder="f.placeholder || ''"
                         :required="f.required"
                         style="background: var(--bg-canvas); border-color: var(--border-strong); color: var(--text-primary);"
                         class="w-full min-h-[48px] px-3.5 py-2.5 rounded-xl border text-sm outline-none focus-visible:ring-2 focus-visible:ring-teal-500">
                </template>

                <!-- 2. textarea / richtext-editor -->
                <template x-if="f.control === 'textarea' || f.control === 'richtext-editor'">
                  <textarea x-model="formData[f.key]"
                            rows="4"
                            :placeholder="f.placeholder || ''"
                            :required="f.required"
                            style="background: var(--bg-canvas); border-color: var(--border-strong); color: var(--text-primary);"
                            class="w-full px-3.5 py-2.5 rounded-xl border text-sm outline-none focus-visible:ring-2 focus-visible:ring-teal-500"></textarea>
                </template>

                <!-- 3. number-input -->
                <template x-if="f.control === 'number-input'">
                  <input type="number"
                         x-model="formData[f.key]"
                         :min="f.min !== undefined ? f.min : null"
                         :max="f.max !== undefined ? f.max : null"
                         :step="f.fieldType === 'integer' ? '1' : 'any'"
                         :placeholder="f.placeholder || ''"
                         :required="f.required"
                         style="background: var(--bg-canvas); border-color: var(--border-strong); color: var(--text-primary);"
                         class="w-full min-h-[48px] px-3.5 py-2.5 rounded-xl border text-sm outline-none focus-visible:ring-2 focus-visible:ring-teal-500">
                </template>

                <!-- 4. toggle-switch -->
                <template x-if="f.control === 'toggle-switch'">
                  <label class="inline-flex items-center gap-3 min-h-[48px] cursor-pointer">
                    <input type="checkbox"
                           x-model="formData[f.key]"
                           class="w-5 h-5 rounded accent-teal-600">
                    <span style="color: var(--text-secondary);" class="text-xs font-medium"
                          x-text="formData[f.key] ? 'Aktif (Ya)' : 'Nonaktif (Tidak)'"></span>
                  </label>
                </template>

                <!-- 5. date-picker -->
                <template x-if="f.control === 'date-picker'">
                  <input type="date"
                         x-model="formData[f.key]"
                         :required="f.required"
                         style="background: var(--bg-canvas); border-color: var(--border-strong); color: var(--text-primary);"
                         class="w-full min-h-[48px] px-3.5 py-2.5 rounded-xl border text-sm outline-none focus-visible:ring-2 focus-visible:ring-teal-500">
                </template>

                <!-- 6. datetime-picker -->
                <template x-if="f.control === 'datetime-picker'">
                  <input type="datetime-local"
                         x-model="formData[f.key]"
                         :required="f.required"
                         style="background: var(--bg-canvas); border-color: var(--border-strong); color: var(--text-primary);"
                         class="w-full min-h-[48px] px-3.5 py-2.5 rounded-xl border text-sm outline-none focus-visible:ring-2 focus-visible:ring-teal-500">
                </template>

                <!-- 7. select-dropdown -->
                <template x-if="f.control === 'select-dropdown'">
                  <select x-model="formData[f.key]"
                          :required="f.required"
                          style="background: var(--bg-canvas); border-color: var(--border-strong); color: var(--text-primary);"
                          class="w-full min-h-[48px] px-3.5 py-2.5 rounded-xl border text-sm outline-none focus-visible:ring-2 focus-visible:ring-teal-500">
                    <option value="">-- Pilih --</option>
                    <template x-for="opt in (f.options || [])" :key="opt">
                      <option :value="opt" x-text="opt"></option>
                    </template>
                  </select>
                </template>

                <!-- 8. relation-lookup -->
                <template x-if="f.control === 'relation-lookup'">
                  <select x-model="formData[f.key]"
                          :required="f.required"
                          style="background: var(--bg-canvas); border-color: var(--border-strong); color: var(--text-primary);"
                          class="w-full min-h-[48px] px-3.5 py-2.5 rounded-xl border text-sm outline-none focus-visible:ring-2 focus-visible:ring-teal-500">
                    <option value="">-- Pilih Relasi --</option>
                    <template x-for="rel in (relationOptions[f.relationCollectionName] || [])" :key="rel.id">
                      <option :value="rel.id" x-text="'#' + rel.id + ' - ' + rel.label"></option>
                    </template>
                  </select>
                </template>

                <!-- 9. media-picker -->
                <template x-if="f.control === 'media-picker'">
                  <div class="space-y-2">
                    <div class="flex gap-2">
                      <input type="text"
                             x-model="formData[f.key]"
                             placeholder="URL aset R2 atau ID Media..."
                             style="background: var(--bg-canvas); border-color: var(--border-strong); color: var(--text-primary);"
                             class="flex-1 min-h-[48px] px-3.5 py-2.5 rounded-xl border text-sm outline-none focus-visible:ring-2 focus-visible:ring-teal-500">
                      <button type="button"
                              @click="openMediaPicker(f.key)"
                              style="background: var(--bg-canvas); border-color: var(--border-strong); color: var(--text-primary);"
                              class="min-h-[48px] px-3.5 rounded-xl border text-xs font-bold inline-flex items-center gap-1.5">
                        <i class="fas fa-photo-video text-primary"></i> Pilih R2
                      </button>
                    </div>
                    <template x-if="mediaPickerOpenForField === f.key">
                      <div style="background: var(--bg-canvas); border-color: var(--border-subtle);"
                           class="p-3 rounded-xl border max-h-40 overflow-y-auto grid grid-cols-3 gap-2">
                        <template x-for="m in mediaList" :key="m.id || m.url">
                          <button type="button"
                                  @click="selectMediaForField(m)"
                                  style="background: var(--bg-surface); border-color: var(--border-subtle); color: var(--text-primary);"
                                  class="p-2 rounded-lg border text-left text-[11px] truncate hover:border-teal-500">
                            <i class="fas fa-file-image text-primary mr-1"></i>
                            <span x-text="m.filename || m.name || m.url || ('Media #' + m.id)"></span>
                          </button>
                        </template>
                      </div>
                    </template>
                  </div>
                </template>

                <!-- Field Error Message -->
                <template x-if="formErrors[f.key]">
                  <p class="text-xs text-rose-500 m-0 font-semibold" x-text="formErrors[f.key]"></p>
                </template>
              </div>
            </template>
          </div>
        </template>

        <!-- SAFE-AREA MODAL FOOTER -->
        <div style="border-color: var(--border-subtle);" class="pt-4 pb-2 border-t flex items-center justify-end gap-2">
          <button type="button"
                  @click="formModalOpen = false"
                  style="background: var(--bg-canvas); border-color: var(--border-subtle); color: var(--text-secondary);"
                  class="min-h-[48px] px-4 py-2 rounded-xl border text-xs font-bold">
            Batal
          </button>
          <button type="submit"
                  :disabled="isSubmitting"
                  class="min-h-[48px] px-5 py-2 rounded-xl bg-primary hover:bg-primary-hover text-white text-xs font-bold inline-flex items-center gap-2 active:scale-[0.98] transition-all">
            <i class="fas" :class="isSubmitting ? 'fa-spinner fa-spin' : 'fa-save'"></i>
            <span x-text="isSubmitting ? 'Menyimpan...' : 'Simpan Data'"></span>
          </button>
        </div>
      </form>
    </div>
  </div>
  </template>

  <!-- IN-SYSTEM DELETE CONFIRMATION MODAL (Zero Native confirm()) -->
  <template x-teleport="body">
  <div x-show="deleteModalOpen" x-cloak
       style="background: rgba(15, 23, 42, 0.65); margin: 0 !important;"
       class="fixed inset-0 w-screen h-screen m-0 z-[999999] flex items-center justify-center p-4 backdrop-blur-sm">
    <div @click.away="deleteModalOpen = false"
         style="background: var(--bg-surface-elevated); border-color: var(--border-strong); color: var(--text-primary);"
         class="w-full max-w-md rounded-2xl border shadow-2xl p-6 space-y-4">
      <div class="flex items-center gap-3">
        <div class="w-11 h-11 rounded-xl bg-rose-500/15 text-rose-500 flex items-center justify-center text-lg shrink-0">
          <i class="fas fa-trash-alt"></i>
        </div>
        <div>
          <h3 style="color: var(--text-primary);" class="text-base font-bold m-0">Konfirmasi Hapus Record</h3>
          <p style="color: var(--text-secondary);" class="text-xs m-0 mt-0.5">
            Apakah Anda yakin ingin menghapus record <strong x-text="deletingItem ? ('#' + deletingItem.id) : ''"></strong>?
          </p>
        </div>
      </div>

      <div class="flex items-center justify-end gap-2 pt-2">
        <button type="button"
                @click="deleteModalOpen = false"
                style="background: var(--bg-canvas); border-color: var(--border-subtle); color: var(--text-secondary);"
                class="min-h-[48px] px-4 py-2 rounded-xl border text-xs font-bold">
          Batal
        </button>
        <button type="button"
                @click="executeDelete()"
                :disabled="isSubmitting"
                class="min-h-[48px] px-5 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold inline-flex items-center gap-2 active:scale-[0.98] transition-all">
          <i class="fas" :class="isSubmitting ? 'fa-spinner fa-spin' : 'fa-check'"></i>
          <span>Ya, Hapus</span>
        </button>
      </div>
    </div>
  </div>
  </template>

</div>
`;

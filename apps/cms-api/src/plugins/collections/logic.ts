/**
 * 🧠 Client-Side Alpine.js Controller untuk Dynamic Collections Admin View
 * Bebas window.alert / window.confirm (100% In-System Modal & Toast).
 */
export const collectionsAdminScript = `
window.createCollectionsAdminState = function() {
  return {
    collectionsList: [],
    activeCollectionName: window.__activeDynamicCollection || '',
    schema: null,
    items: [],
    hasNextPage: false,
    nextCursor: null,
    uiState: 'loading', // 'loading' | 'empty' | 'error' | 'success'
    errorMessage: '',
    isSubmitting: false,
    isLoadingMore: false,
    isRefreshing: false,

    // Filter state (hanya pada kolom ber-index)
    activeFilters: {},

    // Modal Form Create/Edit
    formModalOpen: false,
    editingId: null,
    formData: {},
    formErrors: {},

    // Relation lookup cache: { [collectionName]: [{ id, label }] }
    relationOptions: {},

    // Media Picker lookup cache
    mediaList: [],
    mediaPickerOpenForField: null,

    // Modal Konfirmasi Hapus (In-System, bukan window.confirm)
    deleteModalOpen: false,
    deletingItem: null,

    // In-System Toast
    toastMessage: '',
    toastType: 'success',

    // Pull-to-refresh touch tracking (Mobile Web)
    touchStartY: 0,
    pullDistance: 0,

    showToast(msg, type = 'success') {
      this.toastMessage = msg;
      this.toastType = type;
      setTimeout(() => {
        if (this.toastMessage === msg) {
          this.toastMessage = '';
        }
      }, 3500);
    },

    async initCollectionsView() {
      window.addEventListener('cmsmu:open-collection', (ev) => {
        if (ev.detail && ev.detail.name) {
          this.selectCollection(ev.detail.name);
        }
      });

      await this.loadCollectionsCatalog();
      if (!this.activeCollectionName && this.collectionsList.length > 0) {
        this.activeCollectionName = this.collectionsList[0].name;
      }
      if (this.activeCollectionName) {
        await this.loadCollectionSchemaAndData(this.activeCollectionName);
      } else {
        this.uiState = 'empty';
      }
    },

    async loadCollectionsCatalog() {
      try {
        const res = await window.cmsApi.get('/api/plugins/collections');
        const json = await res.json();
        if (json.success && Array.isArray(json.collections)) {
          this.collectionsList = json.collections;
        }
      } catch (err) {
        console.error('Failed to load collections catalog:', err);
      }
    },

    async selectCollection(name) {
      if (!name) return;
      window.__activeDynamicCollection = name;
      this.activeCollectionName = name;
      this.activeFilters = {};
      await this.loadCollectionSchemaAndData(name);
    },

    async loadCollectionSchemaAndData(name) {
      this.uiState = 'loading';
      this.errorMessage = '';
      try {
        const res = await window.cmsApi.get('/api/plugins/collections/' + encodeURIComponent(name) + '/schema');
        const json = await res.json();
        if (!res.ok || !json.success) {
          this.uiState = 'error';
          this.errorMessage = (json.error && json.error.message) || 'Gagal memuat skema collection.';
          return;
        }
        this.schema = json.schema;
        await this.preloadRelations();
        await this.fetchRecords(true);
      } catch (err) {
        this.uiState = 'error';
        this.errorMessage = err.message || 'Gangguan jaringan saat memuat skema collection.';
      }
    },

    async preloadRelations() {
      if (!this.schema || !Array.isArray(this.schema.formFields)) return;
      for (const f of this.schema.formFields) {
        if (f.control === 'relation-lookup' && f.relationCollectionName) {
          const target = f.relationCollectionName;
          if (!this.relationOptions[target]) {
            try {
              const res = await window.cmsApi.get('/api/plugins/collections/' + encodeURIComponent(target) + '?limit=50');
              const json = await res.json();
              if (json.success && Array.isArray(json.items)) {
                this.relationOptions[target] = json.items.map(item => ({
                  id: item.id,
                  label: item.title || item.name || item.donor_name || ('#' + item.id),
                }));
              }
            } catch (_) {}
          }
        }
      }
    },

    async fetchRecords(reset = true) {
      if (!this.activeCollectionName) return;
      if (reset) {
        this.uiState = 'loading';
        this.nextCursor = null;
      } else {
        this.isLoadingMore = true;
      }

      try {
        const params = new URLSearchParams();
        params.set('limit', '20');
        if (!reset && this.nextCursor) {
          params.set('cursor', String(this.nextCursor));
        }
        for (const [k, v] of Object.entries(this.activeFilters)) {
          if (v !== '' && v !== null && v !== undefined) {
            params.set(k, String(v));
          }
        }

        const res = await window.cmsApi.get(
          '/api/plugins/collections/' + encodeURIComponent(this.activeCollectionName) + '?' + params.toString()
        );
        const json = await res.json();
        if (!res.ok || !json.success) {
          this.uiState = 'error';
          this.errorMessage = (json.error && json.error.message) || 'Gagal memuat daftar data.';
          return;
        }

        const newItems = Array.isArray(json.items) ? json.items : [];
        this.items = reset ? newItems : [...this.items, ...newItems];
        this.hasNextPage = Boolean(json.hasNextPage);
        this.nextCursor = json.nextCursor || null;
        this.uiState = this.items.length === 0 ? 'empty' : 'success';
      } catch (err) {
        this.uiState = 'error';
        this.errorMessage = err.message || 'Gagal memuat daftar record.';
      } finally {
        this.isLoadingMore = false;
        this.isRefreshing = false;
      }
    },

    async refreshCurrentCollection() {
      this.isRefreshing = true;
      await this.fetchRecords(true);
      this.showToast('Data diperbarui', 'success');
    },

    handleTouchStart(e) {
      if (window.scrollY === 0 && e.touches && e.touches[0]) {
        this.touchStartY = e.touches[0].clientY;
      } else {
        this.touchStartY = 0;
      }
    },

    handleTouchMove(e) {
      if (!this.touchStartY || !e.touches || !e.touches[0]) return;
      const diff = e.touches[0].clientY - this.touchStartY;
      if (diff > 0 && window.scrollY === 0) {
        this.pullDistance = Math.min(diff, 90);
      }
    },

    async handleTouchEnd() {
      if (this.pullDistance >= 65 && !this.isRefreshing) {
        this.pullDistance = 0;
        this.touchStartY = 0;
        await this.refreshCurrentCollection();
      } else {
        this.pullDistance = 0;
        this.touchStartY = 0;
      }
    },

    openCreateModal() {
      if (!this.schema) return;
      this.editingId = null;
      this.formErrors = {};
      const defaults = {};
      for (const f of this.schema.formFields) {
        if (f.defaultValue !== undefined && f.defaultValue !== null) {
          defaults[f.key] = f.defaultValue;
        } else if (f.control === 'toggle-switch') {
          defaults[f.key] = false;
        } else {
          defaults[f.key] = '';
        }
      }
      this.formData = defaults;
      this.formModalOpen = true;
    },

    openEditModal(item) {
      if (!this.schema || !item) return;
      this.editingId = item.id;
      this.formErrors = {};
      const copy = {};
      for (const f of this.schema.formFields) {
        const val = item[f.key];
        if (f.control === 'toggle-switch') {
          copy[f.key] = val === 1 || val === true || val === '1';
        } else {
          copy[f.key] = val !== undefined && val !== null ? val : '';
        }
      }
      this.formData = copy;
      this.formModalOpen = true;
    },

    async openMediaPicker(fieldKey) {
      this.mediaPickerOpenForField = fieldKey;
      if (this.mediaList.length === 0) {
        try {
          const res = await window.cmsApi.get('/api/media?limit=24');
          if (!res.ok) {
            this.showToast('Gagal memuat galeri media (HTTP ' + res.status + ')', 'error');
            return;
          }
          const json = await res.json();
          this.mediaList = Array.isArray(json)
            ? json
            : (Array.isArray(json.data) ? json.data : (Array.isArray(json.results) ? json.results : []));
        } catch (err) {
          this.showToast('Gagal memuat galeri media', 'error');
        }
      }
    },

    selectMediaForField(mediaItem) {
      if (!this.mediaPickerOpenForField || !mediaItem) return;
      this.formData[this.mediaPickerOpenForField] = mediaItem.url || String(mediaItem.id);
      this.mediaPickerOpenForField = null;
    },

    async submitForm() {
      if (this.isSubmitting || !this.activeCollectionName) return;
      this.isSubmitting = true;
      this.formErrors = {};

      try {
        const payload = {};
        for (const f of (this.schema ? this.schema.formFields : [])) {
          const rawVal = this.formData[f.key];
          if (rawVal === '' || rawVal === undefined) {
            if (f.required) {
              payload[f.key] = rawVal;
            }
            continue;
          }
          if (f.fieldType === 'integer' || f.fieldType === 'relation' || f.fieldType === 'number') {
            payload[f.key] = Number(rawVal);
          } else if (f.fieldType === 'boolean') {
            payload[f.key] = Boolean(rawVal);
          } else {
            payload[f.key] = rawVal;
          }
        }

        const isEdit = Boolean(this.editingId);
        const url = isEdit
          ? '/api/plugins/collections/' + encodeURIComponent(this.activeCollectionName) + '/' + this.editingId
          : '/api/plugins/collections/' + encodeURIComponent(this.activeCollectionName);

        const res = isEdit
          ? await window.cmsApi.patch(url, payload)
          : await window.cmsApi.post(url, payload);
        const json = await res.json();

        if (!res.ok || !json.success) {
          const msg = (json.error && json.error.message) || 'Validasi gagal.';
          if (json.error && Array.isArray(json.error.details)) {
            for (const issue of json.error.details) {
              if (issue.path && issue.path[0]) {
                this.formErrors[issue.path[0]] = issue.message;
              }
            }
          }
          this.showToast(msg, 'error');
          return;
        }

        this.formModalOpen = false;
        this.showToast(isEdit ? 'Record berhasil diperbarui!' : 'Record baru berhasil disimpan!', 'success');
        await this.preloadRelations();
        await this.fetchRecords(true);
      } catch (err) {
        this.showToast(err.message || 'Gagal menyimpan data.', 'error');
      } finally {
        this.isSubmitting = false;
      }
    },

    confirmDelete(item) {
      this.deletingItem = item;
      this.deleteModalOpen = true;
    },

    async executeDelete() {
      if (!this.deletingItem || !this.activeCollectionName || this.isSubmitting) return;
      this.isSubmitting = true;
      try {
        const res = await window.cmsApi.delete(
          '/api/plugins/collections/' + encodeURIComponent(this.activeCollectionName) + '/' + this.deletingItem.id
        );
        const json = await res.json();
        if (!res.ok || !json.success) {
          this.showToast((json.error && json.error.message) || 'Gagal menghapus record.', 'error');
          return;
        }
        this.deleteModalOpen = false;
        this.deletingItem = null;
        this.showToast('Record berhasil dihapus (Soft Delete).', 'success');
        await this.fetchRecords(true);
      } catch (err) {
        this.showToast(err.message || 'Gagal menghapus record.', 'error');
      } finally {
        this.isSubmitting = false;
      }
    },

    formatCellValue(item, col) {
      const val = item[col.key];
      if (val === null || val === undefined || val === '') return '-';
      if (col.type === 'boolean') return val === 1 || val === true ? 'Ya' : 'Tidak';
      if (col.type === 'integer' || col.type === 'number') {
        return Number(val).toLocaleString('id-ID');
      }
      return String(val);
    }
  };
};
`;

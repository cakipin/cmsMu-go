/**
 * editor-autosave.ts
 * Dual-layer Auto Save Draft Client Script
 * 1. LocalStorage Instant Crash-Recovery (debounced 2s on typing)
 * 2. Background Server Sync (for new / draft posts)
 * 3. Manual "Simpan Draf" (Save Draft) button
 */

export const editorAutoSaveScript = `
window.__CMS_AUTOSAVE = {
    timer: null,
    serverInterval: null,

    makeSafeSlug: function(str) {
        if (!str) return '';
        return String(str)
            .toLowerCase()
            .trim()
            .replace(/['’‘]/g, '')
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/^-+|-+$/g, '');
    },

    getDraftKey: function(id) {
        return 'sa_cms_draft_' + (id || 'new');
    },

    saveLocal: function(ctx) {
        if (typeof window === 'undefined' || !window.localStorage) return false;
        if (!ctx || !ctx.form) return false;

        var title = (ctx.form.title || '').trim();
        var body = (ctx.form.body || '').trim();
        if (!title && !body) return false;

        try {
            var key = this.getDraftKey(ctx.editingId);
            var now = new Date();
            var timeStr = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

            var payload = {
                id: ctx.editingId || null,
                timestamp: now.getTime(),
                timeStr: timeStr,
                data: {
                    title: ctx.form.title || '',
                    slug: ctx.form.slug || '',
                    body: ctx.form.body || '',
                    excerpt: ctx.form.excerpt || '',
                    meta_title: ctx.form.meta_title || '',
                    meta_description: ctx.form.meta_description || '',
                    status: ctx.form.status || 'draft',
                    category: ctx.form.category || 'Berita',
                    tags: ctx.form.tags || '',
                    featured_image: ctx.form.featured_image || '',
                    featured_image_caption: ctx.form.featured_image_caption || '',
                    featured_image_alt: ctx.form.featured_image_alt || '',
                    type: ctx.form.type || 'post',
                    video_url: ctx.form.video_url || ''
                }
            };

            localStorage.setItem(key, JSON.stringify(payload));
            ctx.autoSaveStatus = 'saved';
            ctx.lastSavedTime = timeStr;
            return true;
        } catch (e) {
            console.warn('[AutoSave Local Error]', e);
            return false;
        }
    },

    checkLocal: function(ctx) {
        if (typeof window === 'undefined' || !window.localStorage) return;
        if (!ctx || !ctx.form) return;

        try {
            var key = this.getDraftKey(ctx.editingId);
            var raw = localStorage.getItem(key);
            if (!raw) {
                ctx.hasLocalDraft = false;
                return;
            }

            var draft = JSON.parse(raw);
            if (!draft || !draft.data) {
                ctx.hasLocalDraft = false;
                return;
            }

            var currentTitle = (ctx.form.title || '').trim();
            var currentBody = (ctx.form.body || '').trim();
            var draftTitle = (draft.data.title || '').trim();
            var draftBody = (draft.data.body || '').trim();

            var hasDifference = (draftTitle !== currentTitle) || (draftBody !== currentBody);
            var hasContent = Boolean(draftTitle || draftBody);

            if (hasDifference && hasContent) {
                ctx.hasLocalDraft = true;
                ctx.localDraftTime = draft.timeStr || new Date(draft.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
                ctx.localDraftData = draft.data;
            } else {
                ctx.hasLocalDraft = false;
            }
        } catch (e) {
            ctx.hasLocalDraft = false;
        }
    },

    restoreLocal: function(ctx) {
        if (!ctx || !ctx.localDraftData) return;
        var d = ctx.localDraftData;

        ctx.form.title = d.title || ctx.form.title;
        ctx.form.slug = d.slug || ctx.form.slug;
        ctx.form.body = d.body || ctx.form.body;
        ctx.form.excerpt = d.excerpt || ctx.form.excerpt;
        ctx.form.meta_title = d.meta_title || ctx.form.meta_title;
        ctx.form.meta_description = d.meta_description || ctx.form.meta_description;
        ctx.form.category = d.category || ctx.form.category;
        ctx.form.tags = d.tags || ctx.form.tags;
        ctx.form.featured_image = d.featured_image || ctx.form.featured_image;
        ctx.form.featured_image_caption = d.featured_image_caption || ctx.form.featured_image_caption;
        ctx.form.featured_image_alt = d.featured_image_alt || ctx.form.featured_image_alt;
        ctx.form.type = d.type || ctx.form.type;
        ctx.form.video_url = d.video_url || ctx.form.video_url;

        if (typeof document !== 'undefined') {
            var editorEl = document.querySelector('[x-ref="editor"]');
            if (editorEl) editorEl.innerHTML = ctx.form.body;
            var htmlEl = document.querySelector('[x-ref="htmlSource"]');
            if (htmlEl) htmlEl.value = ctx.form.body;
        }

        ctx.hasLocalDraft = false;
        ctx.autoSaveStatus = 'saved';
        ctx.lastSavedTime = ctx.localDraftTime || new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

        if (typeof window !== 'undefined' && window.showToast) {
            window.showToast('Draf lokal berhasil dipulihkan!', 'success');
        }
    },

    discardLocal: function(ctx) {
        if (typeof window === 'undefined' || !window.localStorage) return;
        var key = this.getDraftKey(ctx.editingId);
        localStorage.removeItem(key);
        ctx.hasLocalDraft = false;
        ctx.localDraftData = null;
        if (typeof window !== 'undefined' && window.showToast) {
            window.showToast('Draf lokal diabaikan.', 'info');
        }
    },

    clearLocal: function(id) {
        if (typeof window === 'undefined' || !window.localStorage) return;
        try {
            localStorage.removeItem(this.getDraftKey(id));
            if (!id) localStorage.removeItem(this.getDraftKey('new'));
        } catch (_) {}
    },

    trigger: function(ctx) {
        if (!ctx || !ctx.form) return;
        ctx.autoSaveStatus = 'unsaved';

        var self = this;
        if (this.timer) clearTimeout(this.timer);
        this.timer = setTimeout(function() {
            var saved = self.saveLocal(ctx);
            if (saved) {
                self.syncServerIfDraft(ctx);
            }
        }, 2000);
    },

    syncServerIfDraft: async function(ctx) {
        if (!ctx || !ctx.form || ctx.isSaving || ctx.isAutoSaving) return false;
        // Untuk artikel yang sudah diterbitkan (editingId ada & status bukan draft),
        // cukup backup localStorage agar tidak menurunkan status tayang publik ke draft.
        if (ctx.editingId && ctx.form.status && ctx.form.status !== 'draft') {
            ctx.autoSaveStatus = 'saved';
            return true;
        }
        var titleVal = (ctx.form.title || '').trim();
        var bodyVal = (ctx.form.body || '').replace(/<[^>]+>/g, '').trim();
        if (!titleVal && !bodyVal) return false;

        try {
            ctx.isAutoSaving = true;
            ctx.autoSaveStatus = 'saving';

            var method = ctx.editingId ? 'PUT' : 'POST';
            var url = ctx.editingId ? ('/api/posts/' + ctx.editingId) : '/api/posts';
            var slugFn = (typeof ctx.sanitizeSlug === 'function')
                ? function(s) { return ctx.sanitizeSlug(s); }
                : this.makeSafeSlug;
            var computedSlug = slugFn(ctx.form.slug || titleVal) || ('draft-' + Date.now());
            if (!ctx.form.slug) {
                ctx.form.slug = computedSlug;
            }

            var payload = {
                id: ctx.editingId || undefined,
                title: titleVal || 'Draf Tanpa Judul',
                slug: computedSlug,
                body: ctx.form.body || '',
                excerpt: ctx.form.excerpt || '',
                meta_title: ctx.form.meta_title || '',
                meta_description: ctx.form.meta_description || '',
                og_image: ctx.form.og_image || '',
                status: 'draft',
                category: ctx.form.category || 'Berita',
                tags: ctx.form.tags || '',
                featured_image: ctx.form.featured_image || '',
                featured_image_caption: ctx.form.featured_image_caption || '',
                featured_image_alt: ctx.form.featured_image_alt || '',
                is_premium: Boolean(ctx.form.is_premium),
                allow_comments: (ctx.form.allow_comments === 0 || ctx.form.allow_comments === false || ctx.form.allow_comments === '0') ? 0 : 1,
                type: ctx.form.type || 'post',
                video_url: ctx.form.video_url || ''
            };
            if (ctx.form.date) {
                var parsedDt = new Date(ctx.form.date);
                if (!isNaN(parsedDt.getTime())) {
                    payload.created_at = parsedDt.toISOString();
                }
            }

            var res = window.cmsApi
                ? await window.cmsApi.request(url, {
                    method: method,
                    body: JSON.stringify(payload)
                })
                : await fetch(url, {
                    method: method,
                    credentials: 'include',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(payload)
                });

            if (res.ok) {
                var r = await res.json().catch(function() { return {}; });
                var newId = r.id || ctx.editingId;
                if (r.slug) ctx.form.slug = r.slug;
                if (r.status) ctx.form.status = r.status;
                else if (!ctx.editingId) ctx.form.status = 'draft';

                if (newId && !ctx.editingId) {
                    ctx.editingId = newId;
                    if (typeof window !== 'undefined') {
                        window.editingId = newId;
                        if (window.history && window.history.replaceState) {
                            window.history.replaceState(null, '', '/admin/posts?editId=' + newId + '&editType=post');
                        }
                    }
                    this.clearLocal('new');
                }
                this.clearLocal(newId || ctx.editingId);
                var now = new Date();
                ctx.lastSavedTime = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
                ctx.autoSaveStatus = 'saved';
                return true;
            } else {
                var errJson = await res.json().catch(function() { return {}; });
                console.warn('[AutoSave Server Sync Rejected]', res.status, errJson.error || '');
                ctx.autoSaveStatus = 'error';
                return false;
            }
        } catch (e) {
            console.warn('[AutoSave Server Sync Error]', e);
            ctx.autoSaveStatus = 'error';
            return false;
        } finally {
            ctx.isAutoSaving = false;
        }
    },

    saveDraftManual: async function(ctx) {
        if (!ctx) return false;
        ctx.form.status = 'draft';
        if (typeof window !== 'undefined' && window.showToast) {
            window.showToast('Menyimpan draf ke server...', 'info');
        }
        var ok = await ctx.save('draft');
        if (ok !== false) {
            this.clearLocal(ctx.editingId);
            var now = new Date();
            ctx.lastSavedTime = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
            ctx.autoSaveStatus = 'saved';
            return true;
        }
        ctx.autoSaveStatus = 'error';
        return false;
    }
};
`;

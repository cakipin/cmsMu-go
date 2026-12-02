export const loginPage = `
<div style="position: fixed; inset: 0; background: linear-gradient(135deg, #090d16 0%, #0f172a 60%, #0284c7 100%); z-index: 99999; overflow-y: auto; display:flex; align-items:center; justify-content:center;"
     x-data="{
        loginForm: { username: '', password: '' }, // Gunakan nama unik agar tidak bentrok dengan state global
        showPassword: false,
        isLoading: false,
        errorMsg: '',
        hasExistingSession: false,
        siteLogo: '',
        siteTitle: 'CMSMu',
        siteDesc: 'Masuk ke Dashboard Pengelola',
        ssoActive: false,

        getSafeRedirectTarget() {
            try {
                const params = new URLSearchParams(window.location.search || '');
                const raw = String(params.get('redirect') || '').trim();
                if (raw && raw.startsWith('/') && !raw.startsWith('//') && !raw.startsWith('/\\\\') && raw.indexOf('/login') === -1) {
                    return raw;
                }
            } catch (_) {}
            return '/admin';
        },

        async initLogin() {
            try {
                const res = await window.cmsApi.get('/api/settings?t=' + Date.now(), { skipAuthRedirect: true });
                if (res.ok) {
                    const json = await res.json();
                    const config = json.data || json || {};
                    const logo = config.site_logo || config.logo;
                    if (logo && typeof logo === 'string' && logo.trim()) {
                        this.siteLogo = logo.trim();
                    }
                    const title = config.site_title || config.site_name;
                    if (title && typeof title === 'string' && title.trim()) {
                        this.siteTitle = title.trim();
                    }
                    const desc = config.site_desc || config.site_description;
                    if (desc && typeof desc === 'string' && desc.trim()) {
                        this.siteDesc = desc.trim();
                    }
                    this.ssoActive = config.sso_plugin_active === 'true' && config.sso_enabled !== 'false';
                }
            } catch (e) {
                console.warn('[Login Branding Warning]:', e);
            }
            // Cek sesi HttpOnly aktif secara non-blocking via Zero-401 session probe
            try {
                const probeRes = await window.cmsApi.get('/api/users/sso/session', { skipAuthRedirect: true });
                if (probeRes.ok) {
                    const probeData = await probeRes.json().catch(() => null);
                    if (probeData && probeData.authenticated === true) {
                        this.hasExistingSession = true;
                    }
                }
            } catch (_) {}
        },

        async resetExistingSession() {
            try {
                await window.cmsApi.post('/api/users/login/clear', {}, { skipAuthRedirect: true });
            } catch (_) {}
            try {
                await window.cmsApi.post('/api/users/logout', {}, { skipAuthRedirect: true });
            } catch (_) {}
            this.hasExistingSession = false;
        },
        
        async submitLogin() {
            if (this.isLoading) return;
            this.isLoading = true; 
            this.errorMsg = '';
            
            try {
                // 1. Fetch ke backend via Core Transport (credentials: include -> HttpOnly cookie tersimpan di browser)
                const res = await window.cmsApi.post('/api/users/login', this.loginForm, { skipAuthRedirect: true });

                const text = await res.text();
                let data;
                
                // 2. Coba parse JSON
                try {
                    data = JSON.parse(text);
                } catch (e) {
                    throw new Error('Respon server bukan JSON valid: ' + text.substring(0, 30));
                }

                // 3. Cek apakah status OK
                if (!res.ok) {
                    throw new Error(data.error || data.message || 'Gagal masuk (Status ' + res.status + ')');
                }
                
                // 4. Jika Sukses (Server telah memasang HttpOnly Cookie sesi)
                if (data.token || data.success) {
                    this.isAuthenticated = true;
                    const safeTarget = this.getSafeRedirectTarget();
                    
                    // Redirect ke target asal/dashboard untuk role staff (superadmin/admin/editor/author) atau profil publik untuk subscriber
                    setTimeout(() => {
                        const r = String(data.user?.role || '').toLowerCase();
                        if (r === 'superadmin' || r === 'admin' || r === 'editor' || r === 'author') {
                            window.location.replace(safeTarget);
                        } else {
                            window.location.replace('/@' + encodeURIComponent(data.user?.username || 'me'));
                        }
                    }, 50);
                } else {
                    throw new Error('Respon autentikasi tidak valid dari server');
                }

            } catch (e) {
                console.error('[Login Error]:', e);
                this.errorMsg = e.message; 
            } finally {
                this.isLoading = false;
            }
        },
        async loginSso() {
            if (this.isLoading) return;
            this.isLoading = true;
            this.errorMsg = '';

            try {
                // Ambil Client ID dari pengaturan sistem
                const res = await window.cmsApi.get('/api/settings?t=' + Date.now(), { skipAuthRedirect: true });
                if (!res.ok) {
                    throw new Error('Gagal memuat pengaturan SSO (Status ' + res.status + ')');
                }
                const json = await res.json();
                const config = json.data || json;

                if (config.sso_plugin_active !== 'true' || config.sso_enabled === 'false') {
                    this.errorMsg = 'SSO Muhammadiyah ID sedang dinonaktifkan oleh Administrator.';
                    this.isLoading = false;
                    return;
                }

                const clientId = config.sso_client_id ? config.sso_client_id.trim() : '';

                if (!clientId) {
                    this.errorMsg = 'SSO Muhammadiyah ID belum dikonfigurasi oleh Admin (Client ID kosong).';
                    this.isLoading = false;
                    return;
                }

                const redirectUri = \`\${window.location.origin}/admin/sso/callback\`;
                
                // Auto-Switch Endpoint Authorize berdasarkan format Client ID
                let authBase = 'https://sso.muhammadiyah.id/oauth/authorize';
                let providerHint = 'sso_pusat';

                if (clientId.startsWith('client_') || clientId.toLowerCase().includes('dias')) {
                    authBase = 'https://dias.muhammadiyah.or.id/oauth/authorize';
                    providerHint = 'diasmu';
                }

                try {
                    sessionStorage.setItem('sso_provider_hint', providerHint);
                    const safeTarget = this.getSafeRedirectTarget();
                    if (safeTarget && safeTarget !== '/admin') {
                        sessionStorage.setItem('sso_return_url', safeTarget);
                    }
                } catch(e) {}

                const authorizeUrl = \`\${authBase}?client_id=\${encodeURIComponent(clientId)}&redirect_uri=\${encodeURIComponent(redirectUri)}&response_type=code\`;
                window.location.href = authorizeUrl;
            } catch(e) {
                this.errorMsg = 'Gagal inisialisasi SSO: ' + e.message;
                this.isLoading = false;
            }
        }
     }"
     x-init="initLogin()">

    <div style="position: relative; width: 100%; max-width: 420px; background: white; padding: 36px; border-radius: 16px; box-shadow: 0 20px 40px rgba(0,0,0,0.2); border: none; margin: 20px;">
        <div style="text-align:center; margin-bottom:24px;">
             <a href="/" style="text-decoration:none; display:inline-flex; flex-direction:column; align-items:center; gap:8px;">
                 <template x-if="siteLogo">
                     <img :src="siteLogo" 
                          :alt="siteTitle" 
                          @error="siteLogo = ''"
                          style="max-height: 64px; max-width: 220px; object-fit: contain; margin-bottom: 4px;">
                 </template>
                 <template x-if="!siteLogo">
                     <h2 style="color: #0d9488; margin: 0 0 6px 0; font-size: 28px; font-weight: 900; letter-spacing: -0.03em;" x-text="siteTitle">CMSMu</h2>
                 </template>
             </a>
             <p style="color: #64748b; margin-top: 5px; font-size: 14px; font-weight: 500;" x-text="siteDesc">Masuk ke Dashboard Pengelola</p>
        </div>

        <template x-if="hasExistingSession">
            <div style="margin-bottom: 18px; padding: 10px 12px; background: #fef3c7; border: 1px solid #fde68a; border-radius: 8px; font-size: 12px; color: #92400e; display: flex; align-items: center; justify-content: space-between; gap: 8px;">
                <span><i class="fas fa-info-circle"></i> Sesi sebelumnya aktif. Masuk di bawah untuk mengganti akun.</span>
                <button type="button" @click="resetExistingSession()" style="background: #b45309; color: #fff; border: none; border-radius: 4px; padding: 3px 8px; font-size: 11px; cursor: pointer; font-weight: 600; white-space: nowrap;">Reset</button>
            </div>
        </template>
        
        <div x-show="errorMsg" 
             x-transition
             style="background:#fee2e2; color:#991b1b; padding:12px; margin-bottom:20px; border-radius:6px; font-size:13px; border:1px solid #fca5a5; word-break: break-word;" 
             x-text="errorMsg"></div>

        <form @submit.prevent="submitLogin">
            <div style="margin-bottom: 18px;">
                <label for="login-username" style="display:block; font-weight:600; margin-bottom:6px; font-size:13px; color:#334155;">Username / Email</label>
                <input id="login-username" 
                       type="text" 
                       x-model="loginForm.username" 
                       autocomplete="username"
                       style="width:100%; padding:11px 14px; border:1px solid #cbd5e1; border-radius:8px; box-sizing:border-box; font-size:14px;" 
                       required 
                       placeholder="Username, email, atau nama...">
            </div>
            <div style="margin-bottom: 25px;">
                <label for="login-password" style="display:block; font-weight:600; margin-bottom:8px; font-size:14px; color:#334155;">Password</label>
                <div style="position: relative;">
                    <input id="login-password" 
                           :type="showPassword ? 'text' : 'password'" 
                           x-model="loginForm.password" 
                           autocomplete="current-password"
                           style="width:100%; padding:12px 48px 12px 14px; border:1px solid #cbd5e1; border-radius:8px; box-sizing:border-box; font-size:15px;" 
                           required 
                           placeholder="••••••••">
                    <button type="button" 
                            @click="showPassword = !showPassword"
                            aria-label="Tampilkan atau sembunyikan password"
                            style="position: absolute; right: 4px; top: 50%; transform: translateY(-50%); background: none; border: none; color: #475569; cursor: pointer; min-width: 44px; min-height: 44px; display: flex; align-items: center; justify-content: center; font-size: 15px;"
                            :title="showPassword ? 'Sembunyikan password' : 'Lihat password'">
                        <i :class="showPassword ? 'fas fa-eye-slash' : 'fas fa-eye'" aria-hidden="true"></i>
                    </button>
                </div>
            </div>
            <button type="submit" 
                    :disabled="isLoading"
                    style="background:#0369a1;"
                    class="w-full py-3.5 px-4 rounded-xl hover:bg-sky-800 text-white font-bold transition-all shadow-md shadow-sky-600/30 disabled:opacity-60 disabled:cursor-not-allowed cursor-pointer border-0 flex items-center justify-center gap-2 text-sm">
                <i x-show="isLoading" class="fas fa-spinner fa-spin" aria-hidden="true"></i>
                <span x-text="isLoading ? 'Memproses...' : 'Masuk'"></span>
            </button>
        </form>

        <div x-show="ssoActive" style="display:none;">
            <div style="margin: 20px 0; text-align: center; position: relative;">
                <hr style="border: 0; border-top: 1px solid #e2e8f0;">
                <span style="position: absolute; top: -10px; left: 50%; transform: translateX(-50%); background: white; padding: 0 10px; color: #64748b; font-size: 13px;">atau</span>
            </div>

            <button type="button"
                    @click="loginSso()"
                    :disabled="isLoading"
                    class="w-full py-3 px-4 rounded-xl bg-slate-50 hover:bg-slate-100 text-slate-700 font-semibold border border-slate-200 transition-all cursor-pointer flex items-center justify-center gap-2.5 text-sm shadow-sm">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#0d9488" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="flex-shrink:0;">
                    <circle cx="12" cy="12" r="4"></circle>
                    <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"></path>
                </svg>
                <span>Masuk dengan Muhammadiyah ID</span>
            </button>
        </div>
    </div>
</div>
`;

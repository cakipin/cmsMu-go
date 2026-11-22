/**
 * 🌐 CORE HTTP TRANSPORT CLIENT (`window.cmsApi`)
 * Satu-satunya lapisan transport resmi untuk seluruh Panel Admin, Editor Standalone,
 * Addon, dan Plugin di CMSMu Core Framework.
 *
 * Invarian Mutlak:
 * - 100% HttpOnly Cookie Session (`credentials: "include"`)
 * - ZERO penyimpanan atau pembacaan token di browser storage maupun cookie non-HttpOnly
 * - Penanganan 401 tunggal (anti-redirect storm)
 * - Auto JSON Content-Type (kecuali `FormData`)
 */
export const coreClientScript = `
(function() {
  if (typeof window === 'undefined' || window.cmsApi) return;

  var authRedirectInFlight = false;
  var inflightGets = Object.create(null);
  var recentGetCache = Object.create(null);
  var DEDUP_CACHE_TTL_MS = 1800;

  function normalizeDedupKey(rawUrl) {
    try {
      var u = new URL(String(rawUrl), window.location.origin);
      if (u.origin !== window.location.origin) return null;
      if (u.pathname.indexOf('/api/') !== 0) return null;
      u.searchParams.delete('t');
      return u.pathname + (u.searchParams.toString() ? '?' + u.searchParams.toString() : '');
    } catch (e) {
      return null;
    }
  }

  function clearGetDedupCache() {
    recentGetCache = Object.create(null);
  }

  function cloneCachedResponse(entry) {
    try {
      return new Response(entry.body, {
        status: entry.status,
        statusText: entry.statusText,
        headers: entry.headers
      });
    } catch (e) {
      return null;
    }
  }

  function sanitizeAuthHeader(headers) {
    var out = {};
    if (headers && typeof headers === 'object') {
      var keys = Object.keys(headers);
      for (var i = 0; i < keys.length; i++) {
        var k = keys[i];
        var v = headers[k];
        if (k.toLowerCase() === 'authorization') {
          var clean = String(v || '').replace(/^Bearer(?:\\s+|$)/i, '').trim().toLowerCase();
          if (!clean || clean === 'null' || clean === 'undefined') continue;
        }
        if (v !== undefined && v !== null) {
          out[k] = v;
        }
      }
    }
    return out;
  }

  function hasHeaderIgnoreCase(headers, targetLower) {
    var keys = Object.keys(headers);
    for (var i = 0; i < keys.length; i++) {
      if (keys[i].toLowerCase() === targetLower) return true;
    }
    return false;
  }

  function buildSafeLoginRedirectUrl() {
    try {
      var target = (window.location.pathname || '/admin') + (window.location.search || '');
      if (!target || target.indexOf('/') !== 0 || target.indexOf('//') === 0) {
        target = '/admin';
      }
      if (target.indexOf('/login') !== -1) return '/admin/login';
      return '/admin/login?redirect=' + encodeURIComponent(target);
    } catch (e) {
      return '/admin/login';
    }
  }

  function handleUnauthorized(skipRedirect) {
    if (skipRedirect || authRedirectInFlight) return;
    if (typeof window === 'undefined') return;
    if (window.location.pathname && window.location.pathname.indexOf('/login') !== -1) return;
    authRedirectInFlight = true;
    var dest = buildSafeLoginRedirectUrl();
    try {
      fetch('/api/users/login/clear', { method: 'POST', credentials: 'include' })
        .catch(function() {})
        .finally(function() { window.location.replace(dest); });
    } catch (e) {
      window.location.replace(dest);
    }
  }

  function serializeBody(body) {
    if (body === undefined || body === null) return undefined;
    if (typeof FormData !== 'undefined' && body instanceof FormData) return body;
    if (typeof Blob !== 'undefined' && body instanceof Blob) return body;
    if (typeof body === 'string') return body;
    return JSON.stringify(body);
  }

  var api = {
    getBootstrap: function() {
      var b = window.__CMS_BOOTSTRAP__;
      if (b && typeof b === 'object') return b;
      return {
        authenticated: false,
        coreVersion: window.__CMS_CORE_VERSION || '',
        user: null,
        activePlugins: { 'content-plugin': true }
      };
    },

    isPluginActive: function(id) {
      if (!id) return true;
      var b = api.getBootstrap();
      var map = (b && b.activePlugins && typeof b.activePlugins === 'object') ? b.activePlugins : null;
      if (map && Object.prototype.hasOwnProperty.call(map, id)) {
        return Boolean(map[id]);
      }
      return id === 'content-plugin';
    },

    request: async function(url, options) {
      options = options || {};
      var skipAuthRedirect = Boolean(options.skipAuthRedirect);
      var isFormData = typeof FormData !== 'undefined' && options.body instanceof FormData;
      var headers = sanitizeAuthHeader(options.headers || {});

      if (!isFormData && options.body !== undefined && !hasHeaderIgnoreCase(headers, 'content-type')) {
        headers['Content-Type'] = 'application/json';
      }

      var method = String(options.method || 'GET').toUpperCase();
      var dedupKey = (method === 'GET' && !options.noDedup) ? normalizeDedupKey(url) : null;

      if (method !== 'GET' && method !== 'HEAD') {
        clearGetDedupCache();
      } else if (dedupKey) {
        var cached = recentGetCache[dedupKey];
        if (cached && (Date.now() - cached.at) < DEDUP_CACHE_TTL_MS) {
          var hitRes = cloneCachedResponse(cached);
          if (hitRes) return hitRes;
        }
        if (inflightGets[dedupKey]) {
          var sharedEntry = await inflightGets[dedupKey];
          if (sharedEntry) {
            var cloned = cloneCachedResponse(sharedEntry);
            if (cloned) return cloned;
          }
        }
      }

      var fetchOpts = {};
      var optKeys = Object.keys(options);
      for (var i = 0; i < optKeys.length; i++) {
        var key = optKeys[i];
        if (key === 'skipAuthRedirect' || key === 'headers' || key === 'noDedup') continue;
        fetchOpts[key] = options[key];
      }
      fetchOpts.credentials = options.credentials || 'include';
      fetchOpts.headers = headers;

      if (dedupKey) {
        var promise = fetch(url, fetchOpts).then(async function(r) {
          if (r.status === 401) {
            handleUnauthorized(skipAuthRedirect);
          }
          var txt = await r.text();
          var entry = {
            status: r.status,
            statusText: r.statusText,
            headers: new Headers(r.headers),
            body: txt,
            at: Date.now()
          };
          if (r.ok) {
            recentGetCache[dedupKey] = entry;
          }
          return entry;
        }).finally(function() {
          delete inflightGets[dedupKey];
        });
        inflightGets[dedupKey] = promise;
        var resolvedEntry = await promise;
        var outRes = cloneCachedResponse(resolvedEntry);
        if (outRes) return outRes;
      }

      var res = await fetch(url, fetchOpts);
      if (res.status === 401) {
        handleUnauthorized(skipAuthRedirect);
      }
      return res;
    },

    get: function(url, options) {
      var opts = Object.assign({}, options || {}, { method: 'GET' });
      return api.request(url, opts);
    },

    post: function(url, body, options) {
      var opts = Object.assign({}, options || {}, {
        method: 'POST',
        body: serializeBody(body)
      });
      return api.request(url, opts);
    },

    put: function(url, body, options) {
      var opts = Object.assign({}, options || {}, {
        method: 'PUT',
        body: serializeBody(body)
      });
      return api.request(url, opts);
    },

    patch: function(url, body, options) {
      var opts = Object.assign({}, options || {}, {
        method: 'PATCH',
        body: serializeBody(body)
      });
      return api.request(url, opts);
    },

    delete: function(url, body, options) {
      var opts = Object.assign({}, options || {}, { method: 'DELETE' });
      if (body !== undefined) {
        opts.body = serializeBody(body);
      }
      return api.request(url, opts);
    },

    upload: function(url, formData, options) {
      var opts = Object.assign({}, options || {}, {
        method: (options && options.method) || 'POST',
        body: formData
      });
      return api.request(url, opts);
    },

    logout: async function() {
      authRedirectInFlight = true;
      try { await fetch('/api/users/logout', { method: 'POST', credentials: 'include' }); } catch (e) {}
      try { await fetch('/api/users/login/clear', { method: 'POST', credentials: 'include' }); } catch (e) {}
      window.location.replace('/admin/login');
    }
  };

  window.cmsApi = api;
})();
`;

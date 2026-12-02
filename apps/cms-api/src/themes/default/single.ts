import type { ThemeContext } from "../types";
import { _layout } from "./layout";
import {
  escapeHtml,
  formatDate,
  getImage,
  getCategory,
  cleanArticleContent,
  estimateReadingTime,
} from "./utils";

export function renderSingle(ctx: ThemeContext): string {
  const post = ctx?.data || {};
  const title = escapeHtml(post.title || "Artikel");
  const authorName = escapeHtml(post.author || "Redaksi");
  const categoryName = getCategory(post);
  const categorySlug = escapeHtml(
    String(post.categorySlug || post.category || "berita")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/(^-|-$)/g, "") || "berita"
  );
  const publishedDate = formatDate(post.createdAt || post.created_at);
  const rawBody = post.body || post.content || "";
  const readingTime = estimateReadingTime(rawBody);
  const featuredImg = getImage(post, 0);
  const bodyContent = cleanArticleContent(rawBody);
  const tagsList = Array.isArray(post.tags)
    ? post.tags
    : typeof post.tags === "string" && post.tags.trim() !== ""
    ? post.tags.split(",").map((t: string) => t.trim()).filter(Boolean)
    : [];
  const relatedPosts = Array.isArray(ctx?.sidebarPosts)
    ? ctx.sidebarPosts
    : Array.isArray((ctx as any)?.relatedPosts)
    ? (ctx as any).relatedPosts
    : [];

  const postUrl =
    (ctx as any)?.canonical ||
    (typeof window !== "undefined" ? window.location.href : `/${escapeHtml(post.slug)}`);
  const allowComments =
    post.allow_comments !== 0 &&
    post.allow_comments !== false &&
    !(ctx as any)?.isPreview &&
    Number(post.id) > 0;

  const contentHtml = `
  <div class="container" style="max-width: 900px;">
    
    <!-- BREADCRUMBS -->
    <nav style="display:flex; align-items:center; gap:0.5rem; font-size:0.8125rem; color:var(--text-muted); margin-bottom:1.5rem; flex-wrap:wrap;">
      <a href="/" style="color:var(--text-secondary);"><i class="fas fa-home"></i> Beranda</a>
      <span>/</span>
      <a href="/${categorySlug}" style="color:var(--accent-primary); font-weight:600;">${categoryName}</a>
      <span>/</span>
      <span style="color:var(--text-muted); max-width:250px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${title}</span>
    </nav>

    <!-- ARTICLE HEADER -->
    <header style="margin-bottom: 2rem;">
      <a href="/${categorySlug}" class="badge" style="margin-bottom: 1rem;">
        ${categoryName}
      </a>
      <h1 style="font-size: clamp(1.75rem, 3.5vw, 2.5rem); font-weight: 900; line-height: 1.25; color: var(--text-primary); margin-bottom: 1.25rem;">
        ${title}
      </h1>

      <div style="display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 1rem; border-top: 1px solid var(--border-subtle); border-bottom: 1px solid var(--border-subtle); padding: 0.85rem 0; font-size: 0.8125rem; color: var(--text-secondary);">
        <div style="display: flex; align-items: center; gap: 0.75rem;">
          <div style="width: 36px; height: 36px; border-radius: 50%; background: var(--accent-subtle); color: var(--accent-primary); display: flex; align-items: center; justify-content: center; font-weight: 700; font-size: 0.95rem;">
            ${authorName.charAt(0).toUpperCase()}
          </div>
          <div>
            <div style="font-weight: 700; color: var(--text-primary);">${authorName}</div>
            <div style="color: var(--text-muted); font-size: 0.75rem;">Penulis & Kontributor</div>
          </div>
        </div>

        <div style="display: flex; align-items: center; gap: 1rem; color: var(--text-muted);">
          <span><i class="far fa-calendar-alt"></i> ${publishedDate}</span>
          <span>&bull;</span>
          <span><i class="far fa-clock"></i> ${readingTime}</span>
          ${post.views ? `<span>&bull;</span><span><i class="far fa-eye"></i> ${post.views} views</span>` : ""}
        </div>
      </div>
    </header>

    <!-- FEATURED IMAGE -->
    ${
      featuredImg
        ? `
    <figure style="margin-bottom: 2.5rem; border-radius: var(--radius-lg); overflow: hidden; background: var(--border-subtle);">
      <img src="${featuredImg}" alt="${title}" style="width: 100%; max-height: 520px; object-fit: cover;">
      ${
        post.caption
          ? `<figcaption style="padding: 0.75rem 1rem; font-size: 0.8125rem; color: var(--text-muted); font-style: italic; background: var(--bg-surface); text-align: center; border-bottom: 1px solid var(--border-subtle);">${escapeHtml(post.caption)}</figcaption>`
          : ""
      }
    </figure>
    `
        : ""
    }

    <!-- ARTICLE BODY -->
    <article class="article-body" style="font-size: 1.1rem; line-height: 1.8; color: var(--text-primary); margin-bottom: 3rem;">
      ${bodyContent}
    </article>

    <!-- TAGS -->
    ${
      tagsList.length > 0
        ? `
    <div style="display: flex; flex-wrap: wrap; gap: 0.5rem; align-items: center; margin-bottom: 2.5rem; padding-top: 1.5rem; border-top: 1px solid var(--border-subtle);">
      <span style="font-size: 0.875rem; font-weight: 700; color: var(--text-secondary);"><i class="fas fa-tags"></i> Topik:</span>
      ${tagsList
        .map((t: any) => {
          const name = typeof t === "string" ? t : t.name || "";
          const slug =
            typeof t === "object" && t.slug
              ? t.slug
              : String(name)
                  .toLowerCase()
                  .trim()
                  .replace(/[^a-z0-9\s-]/g, "")
                  .replace(/\s+/g, "-");
          return `
        <a href="/tag/${escapeHtml(slug)}" class="badge" style="background: var(--bg-surface); border: 1px solid var(--border-subtle); color: var(--text-secondary); text-transform: none;">
          #${escapeHtml(name)}
        </a>
      `;
        })
        .join("")}
    </div>
    `
        : ""
    }

    <!-- SHARE BAR -->
    <div style="background: var(--bg-surface); border: 1px solid var(--border-subtle); border-radius: var(--radius-md); padding: 1.25rem 1.5rem; display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 1rem; margin-bottom: 3rem;">
      <span style="font-weight: 700; font-size: 0.95rem; color: var(--text-primary);">
        <i class="fas fa-share-alt" style="color: var(--accent-primary);"></i> Bagikan Tulisan Ini:
      </span>
      <div style="display: flex; gap: 0.5rem; align-items: center;">
        <a href="https://api.whatsapp.com/send?text=${encodeURIComponent(post.title + " " + postUrl)}" target="_blank" rel="noopener" style="background: #25d366; color: #fff; width: 36px; height: 36px; border-radius: 50%; display: flex; align-items: center; justify-content: center; font-size: 1rem;" title="Bagikan ke WhatsApp">
          <i class="fab fa-whatsapp"></i>
        </a>
        <a href="https://twitter.com/intent/tweet?text=${encodeURIComponent(post.title)}&url=${encodeURIComponent(postUrl)}" target="_blank" rel="noopener" style="background: #0f1419; color: #fff; width: 36px; height: 36px; border-radius: 50%; display: flex; align-items: center; justify-content: center; font-size: 0.9rem;" title="Bagikan ke X">
          <i class="fab fa-x-twitter"></i>
        </a>
        <a href="https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(postUrl)}" target="_blank" rel="noopener" style="background: #1877f2; color: #fff; width: 36px; height: 36px; border-radius: 50%; display: flex; align-items: center; justify-content: center; font-size: 1rem;" title="Bagikan ke Facebook">
          <i class="fab fa-facebook-f"></i>
        </a>
        <button type="button" onclick="var b=this; if(navigator.clipboard&&navigator.clipboard.writeText){navigator.clipboard.writeText(window.location.href).then(function(){ b.innerHTML='<i class=\'fas fa-check\'></i>'; b.style.background='#0d9488'; b.style.color='#fff'; setTimeout(function(){ b.innerHTML='<i class=\'fas fa-link\'></i>'; b.style.background='var(--border-subtle)'; b.style.color='var(--text-primary)'; }, 2000); }).catch(function(){});}" style="background: var(--border-subtle); color: var(--text-primary); border: none; width: 36px; height: 36px; border-radius: 50%; cursor: pointer; display: flex; align-items: center; justify-content: center; transition: all 0.2s;" title="Salin Tautan">
          <i class="fas fa-link"></i>
        </button>
      </div>
    </div>

    <!-- COMMENTS SECTION -->
    ${
      allowComments
        ? `
    <section id="cmsmu-comments-section" data-post-id="${Number(post.id)}" style="margin-top: 2.5rem; margin-bottom: 2.5rem; background: var(--bg-surface); border: 1px solid var(--border-subtle); border-radius: var(--radius-md); padding: 1.5rem;">
      <h3 style="font-size: 1.15rem; font-weight: 800; color: var(--text-primary); margin-bottom: 1rem; display: flex; align-items: center; gap: 0.5rem;">
        <i class="fas fa-comments" style="color: var(--accent-primary);"></i>
        <span>Komentar Pembaca (<span id="cmsmu-comments-count">0</span>)</span>
      </h3>

      <form id="cmsmu-comment-form" style="margin-bottom: 1.5rem;">
        <label for="cmsmu-comment-input" style="display:block; font-size: 0.85rem; font-weight: 600; color: var(--text-secondary); margin-bottom: 0.5rem;">Tulis Komentar Anda</label>
        <textarea id="cmsmu-comment-input" rows="3" maxlength="2000" placeholder="Bagikan tanggapan Anda secara santun... (wajib login untuk mengirim komentar)" style="width: 100%; padding: 0.75rem 1rem; border-radius: var(--radius-sm); border: 1px solid var(--border-strong); background: var(--bg-canvas); color: var(--text-primary); font-family: inherit; font-size: 0.9rem; resize: vertical;"></textarea>
        <div style="display: flex; align-items: center; justify-content: space-between; gap: 0.75rem; margin-top: 0.75rem; flex-wrap: wrap;">
          <span id="cmsmu-comment-feedback" style="font-size: 0.82rem; color: var(--text-secondary);"></span>
          <button type="submit" id="cmsmu-comment-submit" style="background: var(--accent-primary); color: var(--accent-contrast); border: none; border-radius: var(--radius-sm); padding: 0.6rem 1.25rem; font-weight: 700; font-size: 0.85rem; cursor: pointer;">
            Kirim Komentar
          </button>
        </div>
      </form>

      <div id="cmsmu-comments-list" style="display: flex; flex-direction: column; gap: 1rem;">
        <p style="font-size: 0.875rem; color: var(--text-muted);">Memuat komentar...</p>
      </div>
    </section>
    <script>
      (function() {
        var section = document.getElementById('cmsmu-comments-section');
        if (!section) return;
        var postId = Number(section.getAttribute('data-post-id'));
        var listEl = document.getElementById('cmsmu-comments-list');
        var countEl = document.getElementById('cmsmu-comments-count');
        var formEl = document.getElementById('cmsmu-comment-form');
        var inputEl = document.getElementById('cmsmu-comment-input');
        var submitBtn = document.getElementById('cmsmu-comment-submit');
        var feedbackEl = document.getElementById('cmsmu-comment-feedback');

        function esc(s) {
          return String(s || '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
        }

        function loadComments() {
          fetch('/api/comments/' + postId)
            .then(function(r) { return r.ok ? r.json() : []; })
            .then(function(rows) {
              var items = Array.isArray(rows) ? rows : [];
              if (countEl) countEl.textContent = String(items.length);
              if (!listEl) return;
              if (items.length === 0) {
                listEl.innerHTML = '<p style="font-size:0.875rem;color:var(--text-muted);">Belum ada komentar. Jadilah yang pertama menanggapi artikel ini.</p>';
                return;
              }
              listEl.innerHTML = items.map(function(item) {
                var dateStr = item.created_at ? new Date(item.created_at).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' }) : '';
                return '<div style="padding:1rem;border:1px solid var(--border-subtle);border-radius:var(--radius-sm);background:var(--bg-canvas);">' +
                  '<div style="display:flex;align-items:center;justify-content:space-between;gap:0.5rem;margin-bottom:0.4rem;">' +
                    '<strong style="font-size:0.9rem;color:var(--text-primary);">' + esc(item.user_name || 'Pembaca') + '</strong>' +
                    '<span style="font-size:0.75rem;color:var(--text-muted);">' + esc(dateStr) + '</span>' +
                  '</div>' +
                  '<p style="font-size:0.9rem;color:var(--text-secondary);white-space:pre-wrap;margin:0;">' + esc(item.content) + '</p>' +
                '</div>';
              }).join('');
            })
            .catch(function() {
              if (listEl) listEl.innerHTML = '<p style="font-size:0.875rem;color:var(--text-muted);">Gagal memuat komentar.</p>';
            });
        }

        if (formEl) {
          formEl.addEventListener('submit', function(e) {
            e.preventDefault();
            var content = (inputEl ? inputEl.value : '').trim();
            if (content.length < 2) {
              if (feedbackEl) { feedbackEl.style.color = '#d97706'; feedbackEl.textContent = 'Komentar minimal 2 karakter.'; }
              return;
            }
            if (submitBtn) submitBtn.disabled = true;
            if (feedbackEl) { feedbackEl.style.color = 'var(--text-secondary)'; feedbackEl.textContent = 'Mengirim komentar...'; }
            fetch('/api/comments', {
              method: 'POST',
              credentials: 'include',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ post_id: postId, content: content })
            })
            .then(function(res) { return res.json().then(function(d) { return { ok: res.ok, status: res.status, data: d }; }); })
            .then(function(r) {
              if (r.ok && r.data && r.data.success) {
                if (inputEl) inputEl.value = '';
                if (feedbackEl) { feedbackEl.style.color = '#059669'; feedbackEl.textContent = r.data.message || 'Komentar terkirim dan menunggu moderasi.'; }
                loadComments();
              } else if (r.status === 401) {
                if (feedbackEl) { feedbackEl.style.color = '#dc2626'; feedbackEl.innerHTML = 'Silakan <a href="/login" style="text-decoration:underline;font-weight:700;">masuk terlebih dahulu</a> untuk mengirim komentar.'; }
              } else {
                if (feedbackEl) { feedbackEl.style.color = '#dc2626'; feedbackEl.textContent = (r.data && r.data.error) || 'Gagal mengirim komentar.'; }
              }
            })
            .catch(function() {
              if (feedbackEl) { feedbackEl.style.color = '#dc2626'; feedbackEl.textContent = 'Terjadi gangguan jaringan.'; }
            })
            .finally(function() {
              if (submitBtn) submitBtn.disabled = false;
            });
          });
        }

        loadComments();
      })();
    </script>
    `
        : ""
    }

    <!-- RELATED POSTS (IF ANY) -->
    ${
      relatedPosts.length > 0
        ? `
    <section style="margin-top: 3.5rem; border-top: 2px solid var(--border-subtle); padding-top: 2rem;">
      <h3 style="font-size: 1.25rem; font-weight: 800; color: var(--text-primary); margin-bottom: 1.5rem; border-left: 4px solid var(--accent-primary); padding-left: 0.75rem;">
        Tulisan Terkait
      </h3>
      <div style="display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 260px), 1fr)); gap: 1.5rem;">
        ${relatedPosts
          .slice(0, 3)
          .map(
            (r: any, idx: number) => `
          <article class="post-card">
            <a href="/${escapeHtml(r.slug)}" style="overflow:hidden;">
              <img src="${getImage(r, idx + 5)}" alt="${escapeHtml(r.title)}" class="post-card-thumb" loading="lazy">
            </a>
            <div class="post-card-body">
              <span class="badge">${getCategory(r)}</span>
              <a href="/${escapeHtml(r.slug)}">
                <h4 class="post-card-title" style="font-size: 1rem;">${escapeHtml(r.title)}</h4>
              </a>
              <div class="post-card-meta">
                <span>${formatDate(r.createdAt || r.created_at)}</span>
              </div>
            </div>
          </article>
        `
          )
          .join("")}
      </div>
    </section>
    `
        : ""
    }

  </div>

  <style>
    .article-body {
      max-width: 100%;
      overflow-wrap: anywhere;
      word-break: break-word;
    }
    .article-body pre {
      max-width: 100%;
      overflow-x: auto;
      -webkit-overflow-scrolling: touch;
      padding: 1rem 1.25rem;
      border-radius: var(--radius-sm);
      background: var(--bg-surface);
      border: 1px solid var(--border-subtle);
      font-size: 0.875rem;
      line-height: 1.6;
      margin: 1.5rem 0;
    }
    .article-body code {
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      font-size: 0.9em;
      overflow-wrap: anywhere;
      word-break: break-word;
    }
    .article-body pre code {
      overflow-wrap: normal;
      word-break: normal;
      white-space: pre;
    }
    .article-body table {
      display: block;
      max-width: 100%;
      overflow-x: auto;
    }
    .article-body p {
      margin-bottom: 1.5rem;
    }
    .article-body h2 {
      font-size: 1.6rem;
      font-weight: 800;
      margin: 2.25rem 0 1rem;
      color: var(--text-primary);
    }
    .article-body h3 {
      font-size: 1.35rem;
      font-weight: 700;
      margin: 1.75rem 0 0.75rem;
      color: var(--text-primary);
    }
    .article-body blockquote {
      border-left: 4px solid var(--accent-primary);
      padding: 1rem 1.5rem;
      background: var(--bg-surface);
      border-radius: var(--radius-sm);
      font-style: italic;
      color: var(--text-secondary);
      margin: 2rem 0;
    }
    .article-body ul, .article-body ol {
      margin: 1.5rem 0 1.5rem 1.5rem;
    }
    .article-body li {
      margin-bottom: 0.5rem;
    }
    .article-body img {
      border-radius: var(--radius-md);
      margin: 1.5rem auto;
      max-width: 100%;
    }
    .table-responsive {
      width: 100%;
      overflow-x: auto;
      margin: 1.5rem 0;
    }
    .table-responsive table {
      width: 100%;
      border-collapse: collapse;
    }
    .table-responsive th, .table-responsive td {
      border: 1px solid var(--border-subtle);
      padding: 0.75rem;
      font-size: 0.9rem;
    }
  </style>
  `;

  return _layout(contentHtml, post.title || "Artikel", ctx, "single");
}

/**
 * 🌐 CMSMu Fullstack Astro Portal + Edge API Gateway
 * Project: __PROJECT_NAME__
 */

export function renderPortalHome(siteTitle = "__PROJECT_NAME__") {
  return `<!doctype html>
<html lang="id">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${siteTitle} — CMSMu Fullstack Astro</title>
  <style>
    :root { --bg-canvas:#f8fafc; --bg-surface:#ffffff; --border-subtle:#e2e8f0; --text-primary:#0f172a; --text-secondary:#475569; }
    @media (prefers-color-scheme: dark) {
      :root { --bg-canvas:#090d16; --bg-surface:#111827; --border-subtle:#1e293b; --text-primary:#f8fafc; --text-secondary:#94a3b8; }
    }
    body { margin:0; font-family:system-ui,sans-serif; background:var(--bg-canvas); color:var(--text-primary); }
    main { max-width:960px; margin:0 auto; padding:48px 16px; }
    .card { background:var(--bg-surface); border:1px solid var(--border-subtle); border-radius:16px; padding:32px; }
  </style>
</head>
<body>
  <main><section class="card"><h1>${siteTitle}</h1><p style="color:var(--text-secondary);">CMSMu Fullstack Astro Portal Ready.</p></section></main>
</body>
</html>`;
}

export const fullstackKernelConfig = {
  name: "__PROJECT_NAME__",
  version: "0.1.0",
  allowedOrigins: ["http://localhost:4321"],
  collections: [],
  plugins: [],
};

let kernelPromise = null;
async function getOptionalKernel() {
  if (!kernelPromise) {
    kernelPromise = import("@cmsmu/core")
      .then(mod =>
        typeof mod.createCmsMuApp === "function"
          ? mod.createCmsMuApp(fullstackKernelConfig)
          : null
      )
      .catch(() => null);
  }
  return kernelPromise;
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/api/")) {
      const kernel = await getOptionalKernel();
      if (kernel) return await kernel.fetch(request, env, ctx);
    }
    if (url.pathname === "/api/health") {
      return new Response(
        JSON.stringify({
          status: "ok",
          project: "__PROJECT_NAME__",
          template: "starter-fullstack-astro",
          d1Bound: Boolean(env?.DB),
        }),
        { status: 200, headers: { "content-type": "application/json; charset=utf-8" } }
      );
    }
    return new Response(renderPortalHome("__PROJECT_NAME__"), {
      status: 200,
      headers: { "content-type": "text/html; charset=utf-8" },
    });
  },
};

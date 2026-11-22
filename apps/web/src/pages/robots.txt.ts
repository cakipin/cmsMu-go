import type { APIRoute } from "astro";

export const GET: APIRoute = ({ request, site }) => {
  const url = new URL(request.url);
  const host = url.hostname.toLowerCase();
  const isStagingOrPreview =
    host.includes("localhost") ||
    host.includes("127.0.0.1") ||
    host.includes("staging") ||
    host.endsWith(".pages.dev") ||
    host.endsWith(".workers.dev");

  const origin = url.origin || (site ? site.origin : "https://cms.labmu.dev");

  const body = isStagingOrPreview
    ? `User-agent: *\nDisallow: /\n\n# Staging/Preview host (${host}) — blocked from search engine indexing\n`
    : `User-agent: *\nAllow: /\nDisallow: /admin/\nDisallow: /api/\nDisallow: /theme-editor\n\nSitemap: ${origin}/sitemap.xml\n`;

  return new Response(body, {
    status: 200,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "public, max-age=3600",
    },
  });
};

import { Hono } from "hono";
import type { Bindings } from "../../../types";
import { getDb } from "@cmsmu/db";
import { posts as postsTable, pages as pagesTable } from "@cmsmu/db";
import { eq, desc } from "drizzle-orm";
import { getCachedPublishedPostCount, getGlobalData } from "../helpers";

const seoRouter = new Hono<{ Bindings: Bindings }>();
const POSTS_PER_SITEMAP = 1000;
const XML_HEADERS = {
  "Content-Type": "application/xml; charset=utf-8",
  "Cache-Control": "public, max-age=3600, s-maxage=86400, stale-while-revalidate=86400",
};
const RSS_HEADERS = {
  "Content-Type": "application/rss+xml; charset=utf-8",
  "Cache-Control": "public, max-age=1800, s-maxage=3600, stale-while-revalidate=3600",
};

const escapeXml = (str: any): string =>
  String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");

const fmtRfc822 = (d: any): string => {
  if (!d) return new Date().toUTCString();
  const parsed =
    typeof d === "number" || /^\d{10,13}$/.test(String(d).trim())
      ? new Date(Number(d))
      : new Date(d);
  return isNaN(parsed.getTime()) ? new Date().toUTCString() : parsed.toUTCString();
};

const getBase = (req: any) => {
  const host = req.header("host") || "";
  const scheme = req.url.startsWith("https") ? "https" : "http";
  return `${scheme}://${host}`;
};

const fmt = (d: any) => {
  if (!d) return new Date().toISOString().split("T")[0];
  const parsed =
    typeof d === "number" || /^\d{10,13}$/.test(String(d).trim())
      ? new Date(Number(d))
      : new Date(d);
  if (isNaN(parsed.getTime())) {
    return new Date().toISOString().split("T")[0];
  }
  return parsed.toISOString().split("T")[0];
};

// ============================================================
// SEO: robots.txt — noindex staging, allow production
// ============================================================
seoRouter.get("/robots.txt", async c => {
  const host = c.req.header("host") || "";
  const isLocalOrPreview =
    host.includes("localhost") ||
    host.includes("127.0.0.1") ||
    host.includes("pages.dev") ||
    host.includes("workers.dev");
  const isStaging = isLocalOrPreview || host.includes("staging");
  const base = getBase(c.req);

  const txt = !isStaging
    ? `User-agent: *\nAllow: /\nDisallow: /admin/\nDisallow: /api/\nDisallow: /theme-editor\n\nSitemap: ${base}/sitemap.xml\n`
    : `User-agent: *\nDisallow: /\n\n# Staging/Dev site — not for indexing\n`;
  return c.text(txt, 200, {
    "Content-Type": "text/plain; charset=utf-8",
    "Cache-Control": "public, max-age=3600, s-maxage=3600",
  });
});

// ============================================================
// SEO: sitemap index (Tiered sitemap dengan cached post count)
// ============================================================
const sitemapIndexHandler = async (c: any) => {
  const base = escapeXml(getBase(c.req));
  try {
    const total = await getCachedPublishedPostCount(c.env);
    const pageCount = Math.max(1, Math.ceil(total / POSTS_PER_SITEMAP));
    const now = new Date().toISOString();

    let entries = `  <sitemap>\n    <loc>${base}/sitemap-main.xml</loc>\n    <lastmod>${now}</lastmod>\n  </sitemap>`;
    for (let i = 1; i <= pageCount; i++) {
      entries += `\n  <sitemap>\n    <loc>${base}/sitemap-posts-${i}.xml</loc>\n    <lastmod>${now}</lastmod>\n  </sitemap>`;
    }
    const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${entries}\n</sitemapindex>`;
    return c.body(xml, 200, XML_HEADERS);
  } catch (e: any) {
    return c.text("Sitemap error: " + e.message, 500);
  }
};

seoRouter.get("/sitemap_index.xml", sitemapIndexHandler);
seoRouter.get("/sitemap.xml", sitemapIndexHandler);

// ============================================================
// SEO: sitemap-main.xml (Pages & Root)
// ============================================================
seoRouter.get("/sitemap-main.xml", async c => {
  const base = getBase(c.req);
  try {
    const dbDrizzle = getDb(c.env.DB);
    const pages = await dbDrizzle
      .select({
        slug: pagesTable.slug,
        updated_at: pagesTable.updatedAt,
        created_at: pagesTable.createdAt,
      })
      .from(pagesTable)
      .where(eq(pagesTable.status, "publish"))
      .limit(200);

    const pageUrls = (pages || [])
      .map(
        (p: any) =>
          `  <url>\n    <loc>${escapeXml(`${base}/${p.slug}`)}</loc>\n    <lastmod>${fmt(p.updated_at || p.created_at)}</lastmod>\n    <changefreq>monthly</changefreq>\n    <priority>0.5</priority>\n  </url>`
      )
      .join("\n");

    const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n  <url>\n    <loc>${escapeXml(`${base}/`)}</loc>\n    <changefreq>daily</changefreq>\n    <priority>1.0</priority>\n  </url>\n${pageUrls}\n</urlset>`;
    return c.body(xml, 200, XML_HEADERS);
  } catch (e: any) {
    return c.text("Sitemap error: " + e.message, 500);
  }
});

// ============================================================
// SEO: sitemap-posts-:page.xml (Paginated Posts - Hono Full-Segment Regex)
// ============================================================
seoRouter.get("/:sitemapFile{sitemap-posts-\\d+\\.xml}", async c => {
  const base = getBase(c.req);
  const fileName = c.req.param("sitemapFile") || "";
  const match = fileName.match(/^sitemap-posts-(\d+)\.xml$/);
  const pageNum = Math.min(50, Math.max(1, parseInt(match?.[1] || "1", 10) || 1));
  const offset = (pageNum - 1) * POSTS_PER_SITEMAP;

  try {
    const dbDrizzle = getDb(c.env.DB);
    const posts = await dbDrizzle
      .select({
        slug: postsTable.slug,
        updated_at: postsTable.updatedAt,
        created_at: postsTable.createdAt,
      })
      .from(postsTable)
      .where(eq(postsTable.status, "publish"))
      .orderBy(desc(postsTable.createdAt))
      .limit(POSTS_PER_SITEMAP)
      .offset(offset);

    const postUrls = (posts || [])
      .map(
        (p: any) =>
          `  <url>\n    <loc>${escapeXml(`${base}/${p.slug}`)}</loc>\n    <lastmod>${fmt(p.updated_at || p.created_at)}</lastmod>\n    <changefreq>weekly</changefreq>\n    <priority>0.8</priority>\n  </url>`
      )
      .join("\n");

    const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${postUrls}\n</urlset>`;
    return c.body(xml, 200, XML_HEADERS);
  } catch (e: any) {
    return c.text("Sitemap error: " + e.message, 500);
  }
});

// ============================================================
// SEO: /rss.xml (Dynamic RSS 2.0 Feed dari D1 — Zero Hardcode)
// ============================================================
seoRouter.get("/rss.xml", async c => {
  const base = getBase(c.req);
  try {
    const dbDrizzle = getDb(c.env.DB);
    const [{ settings }, recentPosts] = await Promise.all([
      getGlobalData(c.env).catch(() => ({ settings: {} })),
      dbDrizzle
        .select({
          title: postsTable.title,
          slug: postsTable.slug,
          excerpt: postsTable.excerpt,
          body: postsTable.body,
          category: postsTable.category,
          author: postsTable.author,
          updated_at: postsTable.updatedAt,
          created_at: postsTable.createdAt,
        })
        .from(postsTable)
        .where(eq(postsTable.status, "publish"))
        .orderBy(desc(postsTable.createdAt))
        .limit(30),
    ]);

    const siteTitle = String(settings?.site_title || "CMSMu");
    const siteDesc = String(settings?.site_desc || siteTitle);
    const itemsXml = (recentPosts || [])
      .map((p: any) => {
        const link = `${base}/${p.slug}`;
        const rawDesc = String(p.excerpt || p.body || "")
          .replace(/<[^>]+>/g, " ")
          .replace(/\s+/g, " ")
          .trim()
          .slice(0, 240);
        const catXml = p.category
          ? `\n      <category>${escapeXml(p.category)}</category>`
          : "";
        return `    <item>
      <title>${escapeXml(p.title || "Untitled")}</title>
      <link>${escapeXml(link)}</link>
      <guid isPermaLink="true">${escapeXml(link)}</guid>
      <description>${escapeXml(rawDesc)}</description>
      <pubDate>${fmtRfc822(p.created_at || p.updated_at)}</pubDate>${catXml}
    </item>`;
      })
      .join("\n");

    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>${escapeXml(siteTitle)}</title>
    <link>${escapeXml(base)}/</link>
    <description>${escapeXml(siteDesc)}</description>
    <atom:link href="${escapeXml(base)}/rss.xml" rel="self" type="application/rss+xml" />
    <lastBuildDate>${new Date().toUTCString()}</lastBuildDate>
${itemsXml}
  </channel>
</rss>`;
    return c.body(xml, 200, RSS_HEADERS);
  } catch (e: any) {
    return c.text("RSS error: " + e.message, 500);
  }
});

export default seoRouter;

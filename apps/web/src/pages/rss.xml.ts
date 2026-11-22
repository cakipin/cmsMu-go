import type { APIContext } from "astro";
import { env } from "cloudflare:workers";
import { getDb, posts, settings } from "@cmsmu/db";
import { eq, desc } from "drizzle-orm";

const escapeXml = (str: unknown): string =>
  String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");

const formatRfc822 = (d: unknown): string => {
  if (!d) return new Date().toUTCString();
  const parsed =
    typeof d === "number" || /^\d{10,13}$/.test(String(d).trim())
      ? new Date(Number(d))
      : new Date(String(d));
  return isNaN(parsed.getTime()) ? new Date().toUTCString() : parsed.toUTCString();
};

export async function GET(context: APIContext) {
  const origin = context.url.origin.replace(/\/+$/, "");
  const d1 = (env as any)?.DB;

  let siteTitle = "CMSMu";
  let siteDesc = "";
  let recentPosts: Array<{
    title: string | null;
    slug: string | null;
    excerpt: string | null;
    body: string | null;
    category: string | null;
    createdAt: string | null;
    updatedAt: string | null;
  }> = [];

  if (d1) {
    try {
      const db = getDb(d1);
      const [settingsRows, postRows] = await Promise.all([
        db.select().from(settings).all(),
        db
          .select({
            title: posts.title,
            slug: posts.slug,
            excerpt: posts.excerpt,
            body: posts.body,
            category: posts.category,
            createdAt: posts.createdAt,
            updatedAt: posts.updatedAt,
          })
          .from(posts)
          .where(eq(posts.status, "publish"))
          .orderBy(desc(posts.createdAt))
          .limit(30),
      ]);

      const settingsMap: Record<string, string> = {};
      for (const row of settingsRows || []) {
        if (row.key) settingsMap[row.key] = row.value || "";
      }
      if (settingsMap.site_title) siteTitle = settingsMap.site_title;
      if (settingsMap.site_desc) siteDesc = settingsMap.site_desc;
      recentPosts = postRows || [];
    } catch (err) {
      console.error("[rss.xml] D1 query error:", err);
    }
  }

  if (!siteDesc) siteDesc = siteTitle;

  const itemsXml = recentPosts
    .filter(p => p.slug)
    .map(p => {
      const link = `${origin}/${p.slug}`;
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
      <pubDate>${formatRfc822(p.createdAt || p.updatedAt)}</pubDate>${catXml}
    </item>`;
    })
    .join("\n");

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>${escapeXml(siteTitle)}</title>
    <link>${escapeXml(origin)}/</link>
    <description>${escapeXml(siteDesc)}</description>
    <atom:link href="${escapeXml(origin)}/rss.xml" rel="self" type="application/rss+xml" />
    <lastBuildDate>${new Date().toUTCString()}</lastBuildDate>
${itemsXml}
  </channel>
</rss>`;

  return new Response(xml, {
    status: 200,
    headers: {
      "Content-Type": "application/rss+xml; charset=utf-8",
      "Cache-Control":
        "public, max-age=1800, s-maxage=3600, stale-while-revalidate=3600",
    },
  });
}

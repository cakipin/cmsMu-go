import { Hono } from "hono";
import { renderAdmin } from "./ui/view"; // Import Dashboard dari views.ts
import { resolveAdminSsrSession } from "./session-guard";
import { ssoCallbackPage } from "./ui/pages/sso-callback.page";
import { getDb } from "@cmsmu/db";
import { users } from "@cmsmu/db";
import { desc } from "drizzle-orm";
import { requireMinRole } from "../../middleware/rbac";

// Definisikan tipe Bindings agar TypeScript tidak error saat akses c.env.DB
interface Bindings {
  DB: D1Database;
}

const admin = new Hono<{ Bindings: Bindings }>();

// 1. DASHBOARD UTAMA (SSR Edge Auth Gate)
admin.get("/", async c => {
  const session = await resolveAdminSsrSession(c);
  if (!session.ok) return session.response;
  return c.html(renderAdmin({ view: "dash", bootstrap: session.bootstrap }));
});

// 1b. SSO CALLBACK (Publik — menukar OAuth code menjadi HttpOnly session cookie)
admin.get("/sso/callback", c => {
  c.header("Cache-Control", "private, no-store, no-cache, must-revalidate");
  return c.html(ssoCallbackPage);
});

// 2. EDITOR ROUTES (Menangani Post & Page — Dilindungi SSR Edge Auth Gate)
// Redirect ke SPA view terbungkus `renderAdmin` (anti-Quirks Mode fragment mentah)
admin.get("/:type/new", async c => {
  const session = await resolveAdminSsrSession(c);
  if (!session.ok) return session.response;
  const type = c.req.param("type");
  if (type === "post") {
    return c.redirect("/admin/add", 302);
  }
  if (type === "page") {
    return c.redirect("/admin/add-page", 302);
  }
  return c.redirect("/admin", 302);
});

// Route untuk edit langsung: /admin/post/123/edit ATAU /admin/page/123/edit
admin.get("/:type/:id/edit", async c => {
  const session = await resolveAdminSsrSession(c);
  if (!session.ok) return session.response;
  const type = c.req.param("type");
  const rawId = c.req.param("id");
  const numId = parseInt(String(rawId || ""), 10);
  if ((type !== "post" && type !== "page") || !Number.isInteger(numId) || numId <= 0) {
    return c.redirect("/admin", 302);
  }
  const targetView = type === "page" ? "add-page" : "add";
  return c.redirect(
    `/admin/${targetView}?editId=${encodeURIComponent(String(numId))}&editType=${encodeURIComponent(type)}`,
    302
  );
});

// 3. API INTERNAL (Data Users - RBAC Admin Only + Bounded Limit)
// Endpoint ini bisa dipanggil oleh fetch di ui/views.ts untuk loadUsers()
admin.get("/data/users", requireMinRole("admin"), async c => {
  try {
    const db = getDb(c.env.DB);
    const results = await db
      .select({
        id: users.id,
        username: users.username,
        name: users.name,
        email: users.email,
        role: users.role,
        created_at: users.createdAt,
      })
      .from(users)
      .orderBy(desc(users.id))
      .limit(200)
      .all();

    return c.json({ success: true, data: results });
  } catch (e: any) {
    return c.json({ success: false, error: e.message }, 500);
  }
});

export default admin;

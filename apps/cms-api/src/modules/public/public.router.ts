import { Hono } from "hono";
import type { Bindings } from "../../types";

// Import Modular Sub-Routers
import seoRouter from "./routes/seo.router";
import profileRouter from "./routes/profile.router";
import homeRouter from "./routes/home.router";
import searchRouter from "./routes/search.router";
import taxonomyRouter from "./routes/taxonomy.router";
import postsRouter from "./routes/posts.router";

// Architecture: Lookahead pagination (limit + 1) & LIMIT 11 diterapkan di sub-router homeRouter & taxonomyRouter
const publicRouter = new Hono<{ Bindings: Bindings }>();

// 1. Mount Sub-Routers Berurutan
publicRouter.route("/", seoRouter);
publicRouter.route("/", profileRouter);
publicRouter.route("/", homeRouter);
publicRouter.route("/", searchRouter);
publicRouter.route("/", taxonomyRouter);
publicRouter.route("/", postsRouter);

export default publicRouter;

export const prerender = false;
import type { APIRoute } from "astro";
import app from "@cmsmu/cms-api";
import { wrapEdgeSecurity } from "@cmsmu/core";
import { env } from "cloudflare:workers";

const securedFetch = wrapEdgeSecurity((request, runtimeEnv, ctx) =>
  app.fetch(request, runtimeEnv, ctx)
);

export const ALL: APIRoute = (context) => {
  const cfContext = (context.locals as any)?.cfContext;
  return securedFetch(context.request, env || process.env, cfContext);
};

/**
 * ⚡ __PROJECT_NAME__ — Monorepo Edge API Worker (`apps/cms-api` powered by `createCmsMuApp`)
 */
import { workspacePlugins } from "../../packages/plugins/index.mjs";

export const monorepoKernelConfig = {
  name: "__PROJECT_NAME__",
  version: "0.1.0",
  allowedOrigins: ["http://localhost:4321", "http://localhost:8787"],
  plugins: [...workspacePlugins],
};

let kernelPromise = null;
async function getOptionalKernel() {
  if (!kernelPromise) {
    kernelPromise = import("@cmsmu/core")
      .then(mod =>
        typeof mod.createCmsMuApp === "function"
          ? mod.createCmsMuApp(monorepoKernelConfig)
          : null
      )
      .catch(() => null);
  }
  return kernelPromise;
}

export default {
  async fetch(request, env, ctx) {
    const kernel = await getOptionalKernel();
    if (kernel) return await kernel.fetch(request, env, ctx);

    const url = new URL(request.url);
    if (url.pathname === "/api/health") {
      return new Response(
        JSON.stringify({
          status: "ok",
          project: "__PROJECT_NAME__",
          template: "starter-monorepo",
          workspace: "apps/cms-api",
          d1Bound: Boolean(env?.DB),
        }),
        { status: 200, headers: { "content-type": "application/json; charset=utf-8" } }
      );
    }
    return new Response(
      JSON.stringify({ project: "__PROJECT_NAME__", workspace: "apps/cms-api" }),
      { status: 200, headers: { "content-type": "application/json; charset=utf-8" } }
    );
  },
};

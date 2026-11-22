import { Hono } from "hono";
import { otaDistributorRouter } from "./routes/ota.distributor.router";
import { otaClientRouter } from "./routes/ota.client.router";
import { otaHubRouter } from "./hub.router";

export const otaRouter = new Hono<{ Bindings: any }>();

// 0. OPTIONS /* - Handle CORS preflight requests
otaRouter.options("*", c => c.body(null, 204));

// 1. Mount Modular OTA Sub-Routers
otaRouter.route("/", otaDistributorRouter);
otaRouter.route("/", otaClientRouter);
otaRouter.route("/", otaHubRouter);

export default otaRouter;

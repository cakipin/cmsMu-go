/**
 * 🛡️ CMSMu Opt-In Guarded D1 Wrapper (`createGuardedD1`)
 *
 * Membungkus binding Cloudflare D1 (`env.DB`) dengan `assertSafeQuery` dari Query Guard
 * secara non-breaking dan opt-in (tidak memodifikasi perilaku `getDb(d1)` eksisting).
 */

import type { D1Database } from "@cloudflare/workers-types";
import { assertSafeQuery, type QueryGuardOptions } from "./guard-enforcer";

export function createGuardedD1<T extends Pick<D1Database, "prepare">>(
  db: T,
  options: QueryGuardOptions = { mode: "strict", isPublicContext: true }
): T {
  if (!db || typeof db !== "object") {
    throw new Error("[createGuardedD1] Binding D1 tidak valid.");
  }

  return new Proxy(db, {
    get(target, prop, receiver) {
      if (prop === "prepare") {
        return (sqlQuery: string) => {
          assertSafeQuery(sqlQuery, options);
          return target.prepare(sqlQuery);
        };
      }
      const value = Reflect.get(target, prop, receiver);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

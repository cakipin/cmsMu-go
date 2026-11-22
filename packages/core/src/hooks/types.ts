/**
 * 🔌 CMSMU HOOK LIFECYCLE ENGINE — TYPE CONTRACTS
 * Menyediakan peta event type-safe yang dapat diperluas (declaration merging)
 * oleh plugin pihak ketiga tanpa memodifikasi kode inti.
 * Otoritas: @expert-developer
 */

export interface ContentLifecyclePayload {
  id?: number | string;
  slug?: string;
  title?: string;
  type?: string;
  status?: string;
  locale?: string;
  authorId?: number | string;
  attributes?: Record<string, unknown>;
}

export interface ContentDeletePayload {
  id: number | string;
  slug?: string;
  type?: string;
  actorId?: number | string;
}

/**
 * Peta Event Baku Kernel CMSMu.
 * Plugin eksternal dapat melakukan module augmentation:
 * ```ts
 * declare module "@cmsmu/core" {
 *   interface HookEventMap {
 *     "plugin:custom_event": { foo: string };
 *   }
 * }
 * ```
 */
export interface HookEventMap {
  "content:before_insert": ContentLifecyclePayload;
  "content:after_insert": ContentLifecyclePayload;
  "content:before_update": ContentLifecyclePayload;
  "content:after_update": ContentLifecyclePayload;
  "content:before_delete": ContentDeletePayload;
  "content:after_delete": ContentDeletePayload;
  "content:after_publish": ContentLifecyclePayload;
  "after_post_create": ContentLifecyclePayload;
}

export type HookEventName = keyof HookEventMap | (string & {});

export type EventPayload<K extends HookEventName> = K extends keyof HookEventMap
  ? HookEventMap[K]
  : unknown;

export interface HookContext {
  timestamp: number;
  requestId?: string;
  actorId?: string | number;
  /**
   * Mendukung Cloudflare Workers `executionCtx.waitUntil` untuk penjadwalan background.
   */
  waitUntil?: (promise: Promise<unknown>) => void;
  meta?: Record<string, unknown>;
}

export interface HookOptions {
  /**
   * Urutan eksekusi handler (semakin kecil semakin awal dieksekusi).
   * @default 10
   */
  priority?: number;
  /**
   * Identitas unik opsional untuk memudahkan pencabutan hook atau debugging.
   */
  id?: string;
}

export type ActionHandler<TPayload = unknown> = (
  payload: TPayload,
  context: HookContext
) => void | Promise<void>;

export type FilterHandler<TValue = unknown, TParams = unknown> = (
  value: TValue,
  params: TParams,
  context: HookContext
) => TValue | Promise<TValue>;

export interface ActionFailureRecord {
  hookName: string;
  handlerId?: string;
  priority: number;
  error: unknown;
}

export interface ActionExecutionReport {
  hookName: string;
  executedCount: number;
  failedCount: number;
  failures: ActionFailureRecord[];
}

export interface LegacyHookSystemLike {
  addAction?: (
    hookName: string,
    callback: (params?: unknown) => void | Promise<void>
  ) => void;
  doAction?: (hookName: string, params?: unknown) => Promise<void>;
  addFilter?: (
    hookName: string,
    callback: (value: unknown, params?: unknown) => unknown | Promise<unknown>
  ) => void;
  applyFilters?: (
    hookName: string,
    value: unknown,
    params?: unknown
  ) => Promise<unknown>;
  onAnyAction?: (
    callback: (hookName: string, params?: unknown) => void | Promise<void>
  ) => void;
}

/**
 * ⚙️ CMSMU HOOK LIFECYCLE ENGINE
 * Engine event & filter berprioritas dengan isolasi kegagalan untuk Action (Fail-Safe)
 * dan proteksi ketat untuk Filter (Fail-Fast).
 * Otoritas: @expert-developer
 */

import type {
  ActionExecutionReport,
  ActionFailureRecord,
  ActionHandler,
  EventPayload,
  FilterHandler,
  HookContext,
  HookEventName,
  HookOptions,
  LegacyHookSystemLike,
} from "./types";

const DEFAULT_PRIORITY = 10;

interface RegisteredHandler<THandler> {
  handler: THandler;
  priority: number;
  order: number;
  id?: string;
}

export class HookFilterError extends Error {
  public readonly code = "ERR_HOOK_FILTER_FAILED" as const;
  public readonly hookName: string;
  public readonly handlerId?: string;
  public readonly causeError: unknown;

  constructor(hookName: string, causeError: unknown, handlerId?: string) {
    const causeMsg =
      causeError instanceof Error ? causeError.message : String(causeError);
    super(
      `[HookFilterError] Filter '${hookName}'${
        handlerId ? ` (handler: ${handlerId})` : ""
      } gagal dieksekusi: ${causeMsg}`
    );
    this.name = "HookFilterError";
    this.hookName = hookName;
    this.handlerId = handlerId;
    this.causeError = causeError;
  }
}

export interface HookEngine {
  addAction<K extends HookEventName>(
    hookName: K,
    handler: ActionHandler<EventPayload<K>>,
    options?: HookOptions
  ): () => void;
  addFilter<TValue = unknown, TParams = unknown>(
    hookName: HookEventName,
    handler: FilterHandler<TValue, TParams>,
    options?: HookOptions
  ): () => void;
  removeAction<K extends HookEventName>(
    hookName: K,
    handlerOrId: ActionHandler<EventPayload<K>> | string
  ): boolean;
  removeFilter<TValue = unknown, TParams = unknown>(
    hookName: HookEventName,
    handlerOrId: FilterHandler<TValue, TParams> | string
  ): boolean;
  doAction<K extends HookEventName>(
    hookName: K,
    payload?: EventPayload<K>,
    context?: Partial<HookContext>
  ): Promise<ActionExecutionReport>;
  applyFilters<TValue = unknown, TParams = unknown>(
    hookName: HookEventName,
    initialValue: TValue,
    params?: TParams,
    context?: Partial<HookContext>
  ): Promise<TValue>;
  hasHook(hookName: HookEventName, type?: "action" | "filter"): boolean;
  clearAll(): void;
}

function insertSorted<T>(
  list: Array<RegisteredHandler<T>>,
  entry: RegisteredHandler<T>
): void {
  list.push(entry);
  list.sort((a, b) => {
    if (a.priority !== b.priority) {
      return a.priority - b.priority;
    }
    return a.order - b.order;
  });
}

function createContext(partial?: Partial<HookContext>): HookContext {
  return {
    timestamp: partial?.timestamp ?? Date.now(),
    requestId: partial?.requestId,
    actorId: partial?.actorId,
    waitUntil: partial?.waitUntil,
    meta: partial?.meta,
  };
}

export function createHookEngine(): HookEngine {
  const actions = new Map<
    string,
    Array<RegisteredHandler<ActionHandler<unknown>>>
  >();
  const filters = new Map<
    string,
    Array<RegisteredHandler<FilterHandler<unknown, unknown>>>
  >();
  let sequenceCounter = 0;

  function addAction<K extends HookEventName>(
    hookName: K,
    handler: ActionHandler<EventPayload<K>>,
    options?: HookOptions
  ): () => void {
    const key = String(hookName);
    const list = actions.get(key) ?? [];
    const entry: RegisteredHandler<ActionHandler<unknown>> = {
      handler: handler as ActionHandler<unknown>,
      priority: options?.priority ?? DEFAULT_PRIORITY,
      order: ++sequenceCounter,
      id: options?.id,
    };
    insertSorted(list, entry);
    actions.set(key, list);

    return () => {
      removeAction(hookName, handler);
    };
  }

  function addFilter<TValue = unknown, TParams = unknown>(
    hookName: HookEventName,
    handler: FilterHandler<TValue, TParams>,
    options?: HookOptions
  ): () => void {
    const key = String(hookName);
    const list = filters.get(key) ?? [];
    const entry: RegisteredHandler<FilterHandler<unknown, unknown>> = {
      handler: handler as FilterHandler<unknown, unknown>,
      priority: options?.priority ?? DEFAULT_PRIORITY,
      order: ++sequenceCounter,
      id: options?.id,
    };
    insertSorted(list, entry);
    filters.set(key, list);

    return () => {
      removeFilter(hookName, handler);
    };
  }

  function removeAction<K extends HookEventName>(
    hookName: K,
    handlerOrId: ActionHandler<EventPayload<K>> | string
  ): boolean {
    const key = String(hookName);
    const list = actions.get(key);
    if (!list || list.length === 0) return false;

    const initialLength = list.length;
    const filtered = list.filter(item =>
      typeof handlerOrId === "string"
        ? item.id !== handlerOrId
        : item.handler !== (handlerOrId as ActionHandler<unknown>)
    );

    if (filtered.length === 0) {
      actions.delete(key);
    } else {
      actions.set(key, filtered);
    }
    return filtered.length !== initialLength;
  }

  function removeFilter<TValue = unknown, TParams = unknown>(
    hookName: HookEventName,
    handlerOrId: FilterHandler<TValue, TParams> | string
  ): boolean {
    const key = String(hookName);
    const list = filters.get(key);
    if (!list || list.length === 0) return false;

    const initialLength = list.length;
    const filtered = list.filter(item =>
      typeof handlerOrId === "string"
        ? item.id !== handlerOrId
        : item.handler !== (handlerOrId as FilterHandler<unknown, unknown>)
    );

    if (filtered.length === 0) {
      filters.delete(key);
    } else {
      filters.set(key, filtered);
    }
    return filtered.length !== initialLength;
  }

  async function doAction<K extends HookEventName>(
    hookName: K,
    payload?: EventPayload<K>,
    context?: Partial<HookContext>
  ): Promise<ActionExecutionReport> {
    const key = String(hookName);
    const list = actions.get(key);

    // Zero-overhead early return jika tidak ada listener terdaftar
    if (!list || list.length === 0) {
      return {
        hookName: key,
        executedCount: 0,
        failedCount: 0,
        failures: [],
      };
    }

    const snapshot = [...list];
    const ctx = createContext(context);
    const failures: ActionFailureRecord[] = [];
    let executedCount = 0;

    const runAll = async (): Promise<void> => {
      for (const item of snapshot) {
        executedCount += 1;
        try {
          await item.handler(payload, ctx);
        } catch (error) {
          failures.push({
            hookName: key,
            handlerId: item.id,
            priority: item.priority,
            error,
          });
        }
      }
    };

    const executionPromise = runAll();
    if (typeof ctx.waitUntil === "function") {
      ctx.waitUntil(executionPromise);
    }
    await executionPromise;

    return {
      hookName: key,
      executedCount,
      failedCount: failures.length,
      failures,
    };
  }

  async function applyFilters<TValue = unknown, TParams = unknown>(
    hookName: HookEventName,
    initialValue: TValue,
    params?: TParams,
    context?: Partial<HookContext>
  ): Promise<TValue> {
    const key = String(hookName);
    const list = filters.get(key);

    // Zero-overhead early return jika tidak ada filter terdaftar
    if (!list || list.length === 0) {
      return initialValue;
    }

    const snapshot = [...list];
    const ctx = createContext(context);
    let currentValue: unknown = initialValue;

    for (const item of snapshot) {
      try {
        currentValue = await item.handler(currentValue, params, ctx);
      } catch (error) {
        if (error instanceof HookFilterError) {
          throw error;
        }
        throw new HookFilterError(key, error, item.id);
      }
    }

    return currentValue as TValue;
  }

  function hasHook(
    hookName: HookEventName,
    type?: "action" | "filter"
  ): boolean {
    const key = String(hookName);
    if (type === "action") {
      return (actions.get(key)?.length ?? 0) > 0;
    }
    if (type === "filter") {
      return (filters.get(key)?.length ?? 0) > 0;
    }
    return (
      (actions.get(key)?.length ?? 0) > 0 ||
      (filters.get(key)?.length ?? 0) > 0
    );
  }

  function clearAll(): void {
    actions.clear();
    filters.clear();
  }

  return {
    addAction,
    addFilter,
    removeAction,
    removeFilter,
    doAction,
    applyFilters,
    hasHook,
    clearAll,
  };
}

/**
 * Singleton default HookEngine untuk kemudahan pemakaian lintas modul.
 */
export const kernelHooks: HookEngine = createHookEngine();

/**
 * Adapter jembatan kompatibilitas (backward-compatible bridge) dengan `nusaHooks` lama
 * tanpa memodifikasi berkas `apps/cms-api/src/core/hooks.ts` yang terkunci di `core-lock.json`.
 *
 * Ketika `legacyHooks.doAction(name, params)` dipanggil di kode lama, event tersebut
 * secara otomatis diteruskan ke `engine.doAction(name, params)`.
 */
export function bridgeLegacyHooks(
  legacyHooks: LegacyHookSystemLike,
  targetEngine: HookEngine = kernelHooks
): HookEngine {
  if (legacyHooks && typeof legacyHooks.onAnyAction === "function") {
    legacyHooks.onAnyAction(async (hookName: string, params?: unknown) => {
      await targetEngine.doAction(hookName, params);
    });
  }
  return targetEngine;
}

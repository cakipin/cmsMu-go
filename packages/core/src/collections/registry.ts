import type { CollectionDefinition } from "./types";

const GLOBAL_COLLECTIONS_REGISTRY_KEY = Symbol.for("cmsmu.core.collections.registry");
const collectionsMap: Map<string, CollectionDefinition> =
  ((globalThis as unknown as Record<symbol, Map<string, CollectionDefinition>>)[GLOBAL_COLLECTIONS_REGISTRY_KEY] ??=
    new Map<string, CollectionDefinition>());

export interface RegisterCollectionOptions {
  /** Izinkan menimpa definisi dengan nama sama (khusus unit test / hot reload) */
  overwrite?: boolean;
}

/**
 * Mendaftarkan CollectionDefinition ke dalam registry global isolate.
 * Menolak nama duplikat secara default untuk mencegah tabrakan tabel antar plugin.
 */
export function registerCollection(
  definition: CollectionDefinition,
  options?: RegisterCollectionOptions
): CollectionDefinition {
  if (!definition || typeof definition.name !== "string" || !definition.tableName) {
    throw new Error(
      "[ERR_COLLECTION_REGISTRY_INVALID] Invalid CollectionDefinition passed to registerCollection(). Use defineCollection() first."
    );
  }

  if (collectionsMap.has(definition.name) && !options?.overwrite) {
    throw new Error(
      `[ERR_COLLECTION_DUPLICATE] Collection "${definition.name}" (${definition.tableName}) is already registered.`
    );
  }

  collectionsMap.set(definition.name, definition);
  return definition;
}

export function getCollection(name: string): CollectionDefinition | undefined {
  return collectionsMap.get(name);
}

export function hasCollection(name: string): boolean {
  return collectionsMap.has(name);
}

export function listCollections(): CollectionDefinition[] {
  return Array.from(collectionsMap.values());
}

export function unregisterCollection(name: string): boolean {
  return collectionsMap.delete(name);
}

export function clearCollectionsRegistry(): void {
  collectionsMap.clear();
}

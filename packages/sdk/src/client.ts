import type { SDUIPage, LocaleItem } from "@cmsmu/schema-sdui";
import type {
  AuthResponse,
  CmsMuClientConfig,
  CollectionDeleteResponse,
  CollectionItemResponse,
  CollectionListOptions,
  CollectionListResponse,
  GetPageOptions,
  GetPostsOptions,
  PostItem,
  PostsResponse,
} from "./types";

function normalizePostItem(raw: any): PostItem {
  if (!raw || typeof raw !== "object") return raw;
  const createdAt = raw.createdAt ?? raw.created_at ?? "";
  const updatedAt = raw.updatedAt ?? raw.updated_at ?? createdAt;
  const featuredImage = raw.featuredImage ?? raw.featured_image ?? "";
  return {
    ...raw,
    createdAt,
    created_at: createdAt,
    updatedAt,
    updated_at: updatedAt,
    featuredImage,
    featured_image: featuredImage,
  } as PostItem;
}

const RETRYABLE_STATUSES = new Set([429, 502, 503, 504]);

export class CmsMuApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly endpoint: string;
  readonly details?: unknown;

  constructor(message: string, status: number, code: string, endpoint: string, details?: unknown) {
    super(message);
    this.name = "CmsMuApiError";
    this.status = status;
    this.code = code;
    this.endpoint = endpoint;
    this.details = details;
  }
}

export class CmsMuClient {
  private baseUrl: string;
  private token?: string;
  private fetchFn: typeof fetch;
  private defaultLocale: string;
  private credentials: RequestCredentials;
  private retries: number;
  private retryDelayMs: number;
  private collectionsBasePath: string;

  constructor(config: CmsMuClientConfig) {
    this.baseUrl = config.baseUrl.replace(/\/+$/, "");
    this.token = config.token;
    this.fetchFn = config.fetch || (globalThis.fetch ? globalThis.fetch.bind(globalThis) : fetch);
    this.defaultLocale = config.defaultLocale || "id";
    this.credentials = config.credentials ?? "include";
    this.retries = Math.max(0, Math.min(config.retries ?? 0, 5));
    this.retryDelayMs = Math.max(10, config.retryDelayMs ?? 200);
    this.collectionsBasePath = (config.collectionsBasePath || "/api/collections").replace(/\/+$/, "");
  }

  private async request<T>(endpoint: string, options: RequestInit = {}): Promise<T> {
    const normalizedEndpoint = endpoint.startsWith("/") ? endpoint : `/${endpoint}`;
    const url = `${this.baseUrl}${normalizedEndpoint}`;
    const headers = new Headers(options.headers || {});

    if (!headers.has("Accept")) {
      headers.set("Accept", "application/json");
    }
    if (options.body && !headers.has("Content-Type")) {
      headers.set("Content-Type", "application/json");
    }
    if (this.token && !headers.has("Authorization")) {
      headers.set("Authorization", `Bearer ${this.token}`);
    }

    let attempt = 0;
    while (true) {
      const response = await this.fetchFn(url, {
        credentials: this.credentials,
        ...options,
        headers,
      });

      if (response.ok) {
        return (await response.json()) as T;
      }

      if (RETRYABLE_STATUSES.has(response.status) && attempt < this.retries) {
        attempt += 1;
        const delay = this.retryDelayMs * Math.pow(2, attempt - 1);
        await new Promise(resolve => setTimeout(resolve, delay));
        continue;
      }

      let errorMessage = `HTTP ${response.status} ${response.statusText}`.trim();
      let errorCode = `HTTP_${response.status}`;
      let errorDetails: unknown;
      try {
        const errorJson = (await response.json()) as any;
        if (errorJson?.error && typeof errorJson.error === "object") {
          errorMessage = errorJson.error.message || errorMessage;
          errorCode = errorJson.error.code || errorCode;
          errorDetails = errorJson.error.details;
        } else if (errorJson && (errorJson.message || errorJson.error)) {
          errorMessage = String(errorJson.message || errorJson.error);
          if (typeof errorJson.code === "string") errorCode = errorJson.code;
        }
      } catch {}

      throw new CmsMuApiError(
        `[cmsMu SDK] Request gagal: ${errorMessage}`,
        response.status,
        errorCode,
        normalizedEndpoint,
        errorDetails
      );
    }
  }

  /**
   * 🔐 Cookie-First Authentication Service (`HttpOnly; SameSite=Strict`)
   */
  readonly auth = {
    login: async (username: string, password: string): Promise<AuthResponse> => {
      return this.request<AuthResponse>("/api/users/login", {
        method: "POST",
        body: JSON.stringify({ username, password }),
      });
    },

    me: async (): Promise<AuthResponse> => {
      return this.request<AuthResponse>("/api/users/me");
    },

    logout: async (): Promise<{ success: boolean; message?: string }> => {
      return this.request<{ success: boolean; message?: string }>("/api/users/logout", {
        method: "POST",
      });
    },
  };

  /**
   * 🗂️ Dynamic Collections Auto-CRUD Service (Lookahead Cursor & Indexed Filters)
   */
  readonly collections = {
    list: async <T = Record<string, unknown>>(
      collection: string,
      options: CollectionListOptions = {}
    ): Promise<CollectionListResponse<T>> => {
      const base = (options.basePath || this.collectionsBasePath).replace(/\/+$/, "");
      const params = new URLSearchParams();
      if (options.limit !== undefined) params.set("limit", String(options.limit));
      if (options.cursor !== undefined && options.cursor !== null) {
        params.set("cursor", String(options.cursor));
      }
      if (options.sort) params.set("sort", options.sort);
      if (options.filters) {
        for (const [key, val] of Object.entries(options.filters)) {
          if (val !== undefined && val !== "") params.set(key, String(val));
        }
      }
      const qs = params.toString();
      const raw = await this.request<any>(
        `${base}/${encodeURIComponent(collection)}${qs ? `?${qs}` : ""}`
      );
      return {
        success: raw.success ?? true,
        items: (raw.items || raw.data || []) as T[],
        hasNextPage: Boolean(raw.hasNextPage),
        nextCursor: raw.nextCursor ?? null,
      };
    },

    get: async <T = Record<string, unknown>>(
      collection: string,
      id: number | string,
      options: { basePath?: string } = {}
    ): Promise<CollectionItemResponse<T>> => {
      const base = (options.basePath || this.collectionsBasePath).replace(/\/+$/, "");
      const raw = await this.request<any>(
        `${base}/${encodeURIComponent(collection)}/${encodeURIComponent(String(id))}`
      );
      return { success: raw.success ?? true, data: (raw.data ?? raw) as T };
    },

    create: async <T = Record<string, unknown>>(
      collection: string,
      payload: Record<string, unknown>,
      options: { basePath?: string } = {}
    ): Promise<CollectionItemResponse<T>> => {
      const base = (options.basePath || this.collectionsBasePath).replace(/\/+$/, "");
      return this.request<CollectionItemResponse<T>>(
        `${base}/${encodeURIComponent(collection)}`,
        { method: "POST", body: JSON.stringify(payload) }
      );
    },

    update: async <T = Record<string, unknown>>(
      collection: string,
      id: number | string,
      payload: Record<string, unknown>,
      options: { basePath?: string } = {}
    ): Promise<CollectionItemResponse<T>> => {
      const base = (options.basePath || this.collectionsBasePath).replace(/\/+$/, "");
      return this.request<CollectionItemResponse<T>>(
        `${base}/${encodeURIComponent(collection)}/${encodeURIComponent(String(id))}`,
        { method: "PATCH", body: JSON.stringify(payload) }
      );
    },

    delete: async (
      collection: string,
      id: number | string,
      options: { basePath?: string } = {}
    ): Promise<CollectionDeleteResponse> => {
      const base = (options.basePath || this.collectionsBasePath).replace(/\/+$/, "");
      return this.request<CollectionDeleteResponse>(
        `${base}/${encodeURIComponent(collection)}/${encodeURIComponent(String(id))}`,
        { method: "DELETE" }
      );
    },
  };

  /**
   * 🎨 Server-Driven UI (SDUI) Service
   * Mengambil struktur blok kanvas siap render untuk Next.js atau React Native.
   */
  readonly sdui = {
    getPage: async (slug: string, options: GetPageOptions = {}): Promise<SDUIPage> => {
      const params = new URLSearchParams();
      params.set("locale", options.locale || this.defaultLocale);
      if (options.platform) {
        params.set("platform", options.platform);
      }

      const endpoint = options.preview
        ? `/api/theme-editor/sdui/${encodeURIComponent(slug)}?${params.toString()}`
        : `/api/public/sdui/${encodeURIComponent(slug)}?${params.toString()}`;

      return this.request<SDUIPage>(endpoint);
    },
  };

  /**
   * 📰 Posts & Warta Service
   */
  readonly posts = {
    list: async (options: GetPostsOptions = {}): Promise<PostsResponse> => {
      const params = new URLSearchParams();
      if (options.limit) params.set("limit", String(options.limit));
      if (options.page) params.set("page", String(options.page));
      if (options.category) params.set("category", options.category);
      if (options.search) params.set("search", options.search);
      if (options.locale) params.set("locale", options.locale);

      const query = params.toString();
      const endpoint = options.preview
        ? `/api/posts${query ? `?${query}` : ""}`
        : `/api/public/posts${query ? `?${query}` : ""}`;

      const raw = await this.request<any>(endpoint);
      const rawItems = Array.isArray(raw) ? raw : raw?.items || raw?.data || [];
      const items = (Array.isArray(rawItems) ? rawItems : []).map(normalizePostItem);
      return {
        success: Array.isArray(raw) ? true : (raw?.success ?? true),
        data: items,
        items,
        hasNextPage: Array.isArray(raw) ? undefined : raw?.hasNextPage,
        total: Array.isArray(raw) ? items.length : (raw?.total ?? (raw?.meta ? raw.meta.total : undefined)),
        page: Array.isArray(raw) ? options.page : (raw?.page ?? (raw?.meta ? raw.meta.page : undefined)),
        limit: Array.isArray(raw) ? options.limit : (raw?.limit ?? (raw?.meta ? raw.meta.limit : undefined)),
      };
    },

    get: async (
      slug: string,
      options: { locale?: string; preview?: boolean } = {}
    ): Promise<{ success: boolean; data: PostItem }> => {
      const params = new URLSearchParams();
      if (options.locale) params.set("locale", options.locale);
      const query = params.toString();

      const endpoint = options.preview
        ? `/api/posts/${encodeURIComponent(slug)}${query ? `?${query}` : ""}`
        : `/api/public/posts/${encodeURIComponent(slug)}${query ? `?${query}` : ""}`;

      const raw = await this.request<any>(endpoint);
      const postData = normalizePostItem(raw?.data || raw?.item || raw);
      return {
        success: raw?.success ?? true,
        data: postData,
      };
    },
  };

  /**
   * 🌐 Multi-Language (i18n) Locales Service
   */
  readonly locales = {
    list: async (): Promise<{ success: boolean; data: LocaleItem[] }> => {
      return this.request<{ success: boolean; data: LocaleItem[] }>("/api/public/locales");
    },
  };
}

/**
 * Factory function untuk inisialisasi CmsMuClient
 */
export function createCmsMuClient(config: CmsMuClientConfig): CmsMuClient {
  return new CmsMuClient(config);
}

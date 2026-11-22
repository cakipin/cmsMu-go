import type { SDUIPage, LocaleItem } from "@cmsmu/schema-sdui";

export interface CmsMuClientConfig {
  /** URL dasar instalasi cmsMu (contoh: https://cms.labmu.dev) */
  baseUrl: string;
  /** Token otentikasi Bearer (opsional; default memakai HttpOnly Cookie `credentials: "include"`) */
  token?: string;
  /** Kustom fetch implementation (untuk Next.js revalidation cache atau React Native) */
  fetch?: typeof fetch;
  /** Bahasa bawaan klien (default: 'id') */
  defaultLocale?: string;
  /** Mode pengiriman cookie lintas/satu origin (default: 'include') */
  credentials?: RequestCredentials;
  /** Jumlah percobaan ulang otomatis untuk HTTP 429/502/503/504 (default: 0) */
  retries?: number;
  /** Jeda dasar retry dalam ms (default: 200) */
  retryDelayMs?: number;
  /** Prefix endpoint Dynamic Collections (default: '/api/collections', kompatibel '/api/plugins/collections') */
  collectionsBasePath?: string;
}

export interface GetPageOptions {
  /** Kode bahasa target (contoh: 'id', 'en', 'ar') */
  locale?: string;
  /** Platform target klien ('web' | 'mobile') */
  platform?: "web" | "mobile";
  /** Ambil versi draft kanvas (memerlukan hak editor dan sesi valid) */
  preview?: boolean;
}

export interface GetPostsOptions {
  /** Jumlah postingan per halaman (default: 10) */
  limit?: number;
  /** Nomor halaman paginasi (1-indexed) */
  page?: number;
  /** Filter berdasarkan slug kategori */
  category?: string;
  /** Filter pencarian judul */
  search?: string;
  /** Filter berdasarkan bahasa */
  locale?: string;
  /** Akses rute back-office untuk melihat draft (memerlukan sesi valid) */
  preview?: boolean;
}

export interface PostItem {
  id: number;
  title: string;
  slug: string;
  body?: string;
  content?: string;
  excerpt?: string;
  category?: string;
  category_id?: number;
  tags?: string;
  featuredImage?: string;
  cover_image?: string;
  author?: string;
  author_id?: number;
  views?: number;
  createdAt?: string;
  created_at?: string;
  updatedAt?: string;
  updated_at?: string;
}

export interface PostsResponse {
  success: boolean;
  data: PostItem[];
  items?: PostItem[];
  hasNextPage?: boolean;
  total?: number;
  page?: number;
  limit?: number;
}

export interface CmsMuAuthUser {
  id: number | string;
  username: string;
  name?: string;
  n?: string;
  role: string;
  avatar?: string;
}

export interface AuthResponse {
  success: boolean;
  user?: CmsMuAuthUser;
  message?: string;
}

export interface CollectionListOptions {
  limit?: number;
  cursor?: number | string;
  sort?: string;
  filters?: Record<string, string | number | boolean>;
  basePath?: string;
}

export interface CollectionListResponse<T = Record<string, unknown>> {
  success: boolean;
  items: T[];
  hasNextPage: boolean;
  nextCursor: number | null;
}

export interface CollectionItemResponse<T = Record<string, unknown>> {
  success: boolean;
  data: T;
}

export interface CollectionDeleteResponse {
  success: boolean;
  deleted: boolean;
}

export type { SDUIPage, LocaleItem };

/**
 * 🛡️ CMSMU HYPERDRIVE ZERO-D1 ENGINE TYPES & CONTRACTS
 * Definisi tipe data, schema respons, dan kontrak API untuk rute terpisah Hyperdrive
 */

export interface HyperdrivePostItem {
  id: number | string;
  title: string;
  slug: string;
  excerpt?: string | null;
  content?: string | null;
  featured_image?: string | null;
  category?: string | null;
  author_id?: number | string | null;
  author_name?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
  views?: number;
  status?: string;
  tags?: string[];
}

export interface LookaheadPagination {
  has_next: boolean;
  next_cursor?: string | number | null;
  limit: number;
}

export interface HyperdriveMetrics {
  db_origin: "mysql" | "d1";
  d1_rows_read: number;
  d1_rows_written: number;
  execution_ms: number;
  cache_status?: "HIT-MEMORY" | "HIT-KV" | "MISS";
}

export interface HyperdrivePostsResponse {
  success: boolean;
  data: HyperdrivePostItem[];
  pagination: LookaheadPagination;
  metrics: HyperdriveMetrics;
}

export interface HyperdrivePostDetailResponse {
  success: boolean;
  data: HyperdrivePostItem;
  metrics: HyperdriveMetrics;
}

export interface HyperdriveStatusResponse {
  success: boolean;
  status: "HEALTHY" | "DEGRADED" | "STANDALONE";
  circuit_breaker: "CLOSED" | "OPEN" | "HALF_OPEN";
  binding_detected: boolean;
  ssl_mode: string;
  metrics: {
    last_origin: "mysql" | "d1";
    total_mysql_queries: number;
    total_d1_fallback_queries: number;
    d1_rows_saved_estimate: number;
    ram_cache_hit_ratio: string;
  };
}

export interface HyperdriveQueryOptions {
  limit?: number;
  cursor?: string | number;
  category?: string;
  tag?: string;
  search?: string;
}

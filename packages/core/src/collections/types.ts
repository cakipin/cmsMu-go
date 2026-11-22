/**
 * 📋 @cmsmu/core — Dynamic Collections Types
 *
 * Tipe deklaratif untuk sistem Dynamic Collections & Auto-CRUD Form Generator.
 */

export type CollectionFieldType =
  | "text"
  | "textarea"
  | "richtext"
  | "integer"
  | "number"
  | "boolean"
  | "date"
  | "datetime"
  | "select"
  | "media"
  | "relation";

export interface CollectionFieldDef {
  /** Tipe field koleksi */
  type: CollectionFieldType;
  /** Label human-readable pada form/tabel Admin (default: humanized key) */
  label?: string;
  /** Apakah wajib diisi saat insert */
  required?: boolean;
  /** Nilai bawaan jika tidak dikirim oleh client */
  default?: string | number | boolean | null;
  /** Batas minimum: panjang karakter (text/textarea/richtext) atau nilai numerik (integer/number) */
  min?: number;
  /** Batas maksimum: panjang karakter (text/textarea/richtext) atau nilai numerik (integer/number) */
  max?: number;
  /** Daftar opsi valid (wajib untuk type: "select") */
  options?: string[];
  /** Nama tabel target relasi, wajib berawalan "col_" (wajib untuk type: "relation") */
  to?: string;
  /** Placeholder input pada form Admin */
  placeholder?: string;
  /** Deskripsi / bantuan di bawah input */
  helpText?: string;
}

export interface CollectionAccessConfig {
  /** Daftar role yang diizinkan membaca koleksi (default: ["superadmin", "admin", "editor"]) */
  read?: string[];
  /** Daftar role yang diizinkan menambah/mengubah/menghapus record (default: ["superadmin", "admin"]) */
  write?: string[];
}

export interface CollectionDefinitionInput {
  /** Slug unik koleksi, wajib memenuhi ^[a-z][a-z0-9_]{1,40}$ */
  name: string;
  /** Nama tampilan koleksi di Admin UI */
  label: string;
  /** Deskripsi opsional koleksi */
  description?: string;
  /** Icon FontAwesome untuk menu sidebar Admin (default: "fas fa-database") */
  icon?: string;
  /** Grup menu sidebar Admin (default: "Content") */
  menuGroup?: "Content" | "Appearance" | "Cloudflare BYOC" | "System";
  /** ID plugin pemilik koleksi (untuk gatekeeper on/off) */
  pluginId?: string;
  /** Definisi kolom bisnis koleksi */
  fields: Record<string, CollectionFieldDef>;
  /** Daftar composite/single index untuk mendukung filter & sort tanpa full scan */
  indexes?: string[][];
  /** Daftar kolom yang ditampilkan pada tabel daftar Admin */
  listFields?: string[];
  /** Mengaktifkan state machine workflow opsional (draft -> published -> archived) */
  workflow?: boolean;
  /** Konfigurasi RBAC per koleksi */
  access?: CollectionAccessConfig;
  /** Nama view kustom opsional jika plugin menyediakan tampilan sendiri */
  customView?: string;
}

export interface CollectionDefinition extends CollectionDefinitionInput {
  /** Nama tabel fisik di SQLite/D1, selalu berawalan "col_<name>" */
  readonly tableName: string;
  readonly icon: string;
  readonly menuGroup: "Content" | "Appearance" | "Cloudflare BYOC" | "System";
  readonly indexes: string[][];
  readonly listFields: string[];
  readonly workflow: boolean;
  readonly access: {
    readonly read: string[];
    readonly write: string[];
  };
}

export interface ValidationIssue {
  path: (string | number)[];
  message: string;
  code: string;
}

export type SafeParseSuccess<T> = {
  success: true;
  data: T;
};

export type SafeParseError = {
  success: false;
  error: {
    issues: ValidationIssue[];
    message: string;
  };
};

export type SafeParseResult<T> = SafeParseSuccess<T> | SafeParseError;

export interface SchemaValidator<T = Record<string, unknown>> {
  safeParse(input: unknown): SafeParseResult<T>;
  parse(input: unknown): T;
}

export interface CollectionListQuery {
  limit: number;
  cursor?: number;
  sort?: string;
  filters: Record<string, string | number | boolean>;
}

export interface CollectionSchemas {
  createSchema: SchemaValidator<Record<string, unknown>>;
  updateSchema: SchemaValidator<Record<string, unknown>>;
  listQuerySchema: SchemaValidator<CollectionListQuery>;
}

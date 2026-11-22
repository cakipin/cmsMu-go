import type {
  CollectionDefinition,
  CollectionDefinitionInput,
  CollectionFieldType,
} from "./types";

const IDENTIFIER_REGEX = /^[a-z][a-z0-9_]{1,40}$/;
const RELATION_TABLE_REGEX = /^col_[a-z][a-z0-9_]{1,40}$/;

const RESERVED_CORE_TABLES = new Set([
  "posts",
  "users",
  "pages",
  "media",
  "comments",
  "categories",
  "tags",
  "post_tags",
  "options",
  "menus",
  "plugins",
  "themes",
  "visitors",
  "daily_stats",
  "locales",
  "translation_groups",
  "user_projects",
  "instance_activity_logs",
  "instance_heartbeats",
  "_plugin_migrations",
  "sqlite_sequence",
]);

const RESERVED_SYSTEM_COLUMNS = new Set([
  "id",
  "created_at",
  "updated_at",
  "deleted_at",
  "created_by",
]);

const ALLOWED_FIELD_TYPES = new Set<CollectionFieldType>([
  "text",
  "textarea",
  "richtext",
  "integer",
  "number",
  "boolean",
  "date",
  "datetime",
  "select",
  "media",
  "relation",
]);

/**
 * Membangun dan memvalidasi definisi Dynamic Collection pada saat boot.
 * Melempar Error deskriptif bila ditemukan pelanggaran nama, field, atau index.
 */
export function defineCollection(
  input: CollectionDefinitionInput
): CollectionDefinition {
  if (!input || typeof input !== "object") {
    throw new Error(
      "[ERR_COLLECTION_INVALID] Collection definition must be a non-null object."
    );
  }

  const name = typeof input.name === "string" ? input.name.trim() : "";
  if (!IDENTIFIER_REGEX.test(name)) {
    throw new Error(
      `[ERR_COLLECTION_INVALID_NAME] Invalid collection name "${input.name}". Must match ^[a-z][a-z0-9_]{1,40}$.`
    );
  }

  if (RESERVED_CORE_TABLES.has(name)) {
    throw new Error(
      `[ERR_COLLECTION_RESERVED_NAME] Collection name "${name}" is reserved by CMSMu Core tables.`
    );
  }

  const label = typeof input.label === "string" ? input.label.trim() : "";
  if (!label) {
    throw new Error(
      `[ERR_COLLECTION_INVALID_LABEL] Collection "${name}" must have a non-empty label.`
    );
  }

  if (
    !input.fields ||
    typeof input.fields !== "object" ||
    Array.isArray(input.fields)
  ) {
    throw new Error(
      `[ERR_COLLECTION_EMPTY_FIELDS] Collection "${name}" must define a non-empty fields object.`
    );
  }

  const fieldEntries = Object.entries(input.fields);
  if (fieldEntries.length === 0) {
    throw new Error(
      `[ERR_COLLECTION_EMPTY_FIELDS] Collection "${name}" must have at least 1 field.`
    );
  }

  const normalizedFields: CollectionDefinition["fields"] = {};
  for (const [fieldName, fieldDef] of fieldEntries) {
    if (!IDENTIFIER_REGEX.test(fieldName)) {
      throw new Error(
        `[ERR_COLLECTION_INVALID_FIELD_NAME] Field name "${fieldName}" in collection "${name}" must match ^[a-z][a-z0-9_]{1,40}$.`
      );
    }
    if (RESERVED_SYSTEM_COLUMNS.has(fieldName)) {
      throw new Error(
        `[ERR_COLLECTION_RESERVED_FIELD] Field name "${fieldName}" in collection "${name}" is a reserved system column.`
      );
    }
    if (!fieldDef || !ALLOWED_FIELD_TYPES.has(fieldDef.type)) {
      throw new Error(
        `[ERR_COLLECTION_INVALID_FIELD_TYPE] Field "${fieldName}" in collection "${name}" has unsupported type "${(fieldDef as any)?.type}".`
      );
    }

    if (fieldDef.type === "select") {
      if (
        !Array.isArray(fieldDef.options) ||
        fieldDef.options.length === 0 ||
        fieldDef.options.some(o => typeof o !== "string" || !o.trim())
      ) {
        throw new Error(
          `[ERR_COLLECTION_SELECT_OPTIONS] Field "${fieldName}" (select) in collection "${name}" requires a non-empty string[] options array.`
        );
      }
    }

    if (fieldDef.type === "relation") {
      if (
        typeof fieldDef.to !== "string" ||
        !RELATION_TABLE_REGEX.test(fieldDef.to)
      ) {
        throw new Error(
          `[ERR_COLLECTION_RELATION_TARGET] Field "${fieldName}" (relation) in collection "${name}" must specify a valid target table "to" starting with "col_" (got "${fieldDef.to}").`
        );
      }
    }

    if (
      fieldDef.min !== undefined &&
      fieldDef.max !== undefined &&
      fieldDef.min > fieldDef.max
    ) {
      throw new Error(
        `[ERR_COLLECTION_FIELD_BOUNDS] Field "${fieldName}" in collection "${name}" has min (${fieldDef.min}) > max (${fieldDef.max}).`
      );
    }

    normalizedFields[fieldName] = { ...fieldDef };
  }

  // Jika workflow: true dan belum ada field "status", tambahkan otomatis field status workflow
  const workflow = Boolean(input.workflow);
  if (workflow && !normalizedFields.status) {
    normalizedFields.status = {
      type: "select",
      label: "Status",
      options: ["draft", "published", "archived"],
      default: "draft",
      required: false,
    };
  }

  const validIndexColumns = new Set<string>([
    ...Object.keys(normalizedFields),
    "id",
    "created_at",
    "updated_at",
    "created_by",
    "deleted_at",
  ]);

  const normalizedIndexes: string[][] = [];
  if (input.indexes !== undefined) {
    if (!Array.isArray(input.indexes)) {
      throw new Error(
        `[ERR_COLLECTION_INVALID_INDEXES] "indexes" in collection "${name}" must be an array of string arrays.`
      );
    }
    for (const idx of input.indexes) {
      if (!Array.isArray(idx) || idx.length === 0) {
        throw new Error(
          `[ERR_COLLECTION_EMPTY_INDEX] Collection "${name}" contains an empty index definition.`
        );
      }
      for (const col of idx) {
        if (!validIndexColumns.has(col)) {
          throw new Error(
            `[ERR_COLLECTION_UNKNOWN_INDEX_COLUMN] Index column "${col}" in collection "${name}" does not exist in fields or system columns.`
          );
        }
      }
      normalizedIndexes.push([...idx]);
    }
  }

  const allFieldKeys = Object.keys(normalizedFields);
  const listFields =
    Array.isArray(input.listFields) && input.listFields.length > 0
      ? input.listFields.filter(f => validIndexColumns.has(f))
      : allFieldKeys.slice(0, 5);

  const readRoles =
    Array.isArray(input.access?.read) && input.access.read.length > 0
      ? input.access.read.map(r => r.toLowerCase())
      : ["superadmin", "admin", "editor"];
  const writeRoles =
    Array.isArray(input.access?.write) && input.access.write.length > 0
      ? input.access.write.map(r => r.toLowerCase())
      : ["superadmin", "admin"];

  return Object.freeze({
    ...input,
    name,
    label,
    tableName: `col_${name}`,
    icon: input.icon || "fas fa-database",
    menuGroup: input.menuGroup || "Content",
    fields: normalizedFields,
    indexes: normalizedIndexes,
    listFields,
    workflow,
    access: Object.freeze({
      read: readRoles,
      write: writeRoles,
    }),
  });
}

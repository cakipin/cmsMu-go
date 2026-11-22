import { z } from "zod";

export type SduiSourceFieldType =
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

export interface SduiSourceFieldDef {
  type: SduiSourceFieldType;
  label?: string;
  required?: boolean;
  default?: string | number | boolean | null;
  min?: number;
  max?: number;
  options?: string[];
  to?: string;
  placeholder?: string;
  helpText?: string;
}

export interface SduiSourceCollectionDef {
  readonly name: string;
  readonly tableName: string;
  readonly label: string;
  readonly description?: string;
  readonly icon: string;
  readonly workflow: boolean;
  readonly fields: Record<string, SduiSourceFieldDef>;
  readonly indexes: string[][];
  readonly listFields: string[];
  readonly access: {
    readonly read: string[];
    readonly write: string[];
  };
}

export type SduiFormControlType =
  | "text-input"
  | "textarea"
  | "richtext-editor"
  | "number-input"
  | "toggle-switch"
  | "date-picker"
  | "datetime-picker"
  | "select-dropdown"
  | "media-picker"
  | "relation-lookup";

export const SduiFormFieldSchema = z.object({
  key: z.string(),
  label: z.string(),
  fieldType: z.string(),
  control: z.enum([
    "text-input",
    "textarea",
    "richtext-editor",
    "number-input",
    "toggle-switch",
    "date-picker",
    "datetime-picker",
    "select-dropdown",
    "media-picker",
    "relation-lookup",
  ]),
  required: z.boolean(),
  defaultValue: z.union([z.string(), z.number(), z.boolean(), z.null()]).optional(),
  min: z.number().optional(),
  max: z.number().optional(),
  options: z.array(z.string()).optional(),
  relationTargetTable: z.string().optional(),
  relationCollectionName: z.string().optional(),
  placeholder: z.string().optional(),
  helpText: z.string().optional(),
});
export type SduiFormField = z.infer<typeof SduiFormFieldSchema>;

export const SduiTableColumnSchema = z.object({
  key: z.string(),
  label: z.string(),
  type: z.string(),
  sortable: z.boolean(),
  filterable: z.boolean(),
});
export type SduiTableColumn = z.infer<typeof SduiTableColumnSchema>;

export const SduiCollectionViewSchema = z.object({
  name: z.string(),
  tableName: z.string(),
  label: z.string(),
  description: z.string().optional(),
  icon: z.string(),
  workflow: z.boolean(),
  access: z.object({
    read: z.array(z.string()),
    write: z.array(z.string()),
  }),
  formFields: z.array(SduiFormFieldSchema),
  tableColumns: z.array(SduiTableColumnSchema),
  indexedColumns: z.array(z.string()),
});
export type SduiCollectionView = z.infer<typeof SduiCollectionViewSchema>;

function humanizeFieldKey(key: string): string {
  return key
    .split("_")
    .filter(Boolean)
    .map(w => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}

function mapFieldTypeToControl(type: SduiSourceFieldType): SduiFormControlType {
  switch (type) {
    case "text":
      return "text-input";
    case "textarea":
      return "textarea";
    case "richtext":
      return "richtext-editor";
    case "integer":
    case "number":
      return "number-input";
    case "boolean":
      return "toggle-switch";
    case "date":
      return "date-picker";
    case "datetime":
      return "datetime-picker";
    case "select":
      return "select-dropdown";
    case "media":
      return "media-picker";
    case "relation":
      return "relation-lookup";
    default:
      return "text-input";
  }
}

/**
 * Menghasilkan representasi skema SDUI (Form & Tabel) dari CollectionDefinition
 * untuk dirender secara dinamis oleh Admin View Generik.
 */
export function buildCollectionSduiSchema(
  collection: SduiSourceCollectionDef
): SduiCollectionView {
  const indexedSet = new Set<string>(["id"]);
  for (const idx of collection.indexes) {
    for (const col of idx) {
      indexedSet.add(col);
    }
  }

  const formFields: SduiFormField[] = Object.entries(collection.fields).map(
    ([key, def]: [string, SduiSourceFieldDef]) => {
      const relationCollectionName =
        def.type === "relation" && def.to?.startsWith("col_")
          ? def.to.slice(4)
          : undefined;

      return {
        key,
        label: def.label || humanizeFieldKey(key),
        fieldType: def.type,
        control: mapFieldTypeToControl(def.type),
        required: Boolean(def.required),
        defaultValue: def.default,
        min: def.min,
        max: def.max,
        options: def.options,
        relationTargetTable: def.to,
        relationCollectionName,
        placeholder: def.placeholder || `Masukkan ${(def.label || humanizeFieldKey(key)).toLowerCase()}...`,
        helpText: def.helpText,
      };
    }
  );

  const tableColumns: SduiTableColumn[] = collection.listFields.map((key: string) => {
    const def = collection.fields[key];
    return {
      key,
      label: def?.label || humanizeFieldKey(key),
      type: def?.type || "text",
      sortable: indexedSet.has(key),
      filterable: indexedSet.has(key),
    };
  });

  return {
    name: collection.name,
    tableName: collection.tableName,
    label: collection.label,
    description: collection.description,
    icon: collection.icon,
    workflow: collection.workflow,
    access: {
      read: [...collection.access.read],
      write: [...collection.access.write],
    },
    formFields,
    tableColumns,
    indexedColumns: Array.from(indexedSet),
  };
}

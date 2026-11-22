import type {
  CollectionDefinition,
  CollectionFieldDef,
  CollectionListQuery,
  CollectionSchemas,
  SafeParseResult,
  SchemaValidator,
  ValidationIssue,
} from "./types";

const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const ISO_DATETIME_REGEX =
  /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d{1,6})?)?(Z|[+-]\d{2}:?\d{2})?$/;

/**
 * Sanitasi HTML untuk tipe field "richtext" (Anti-XSS sesuai OWASP Top 10).
 * Menghapus tag <script>, <iframe>, <object>, <embed>, event handler on*=, dan URI javascript:/data:text/html.
 */
export function sanitizeRichTextHtml(raw: string): string {
  return raw
    .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, "")
    .replace(/<\/?script\b[^>]*>/gi, "")
    .replace(/<(iframe|object|embed|applet|meta|link|style)\b[^>]*>([\s\S]*?<\/\1>)?/gi, "")
    .replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(/(href|src|xlink:href|action|formaction)\s*=\s*(["']?)\s*(?:javascript|vbscript|data\s*:\s*text\/html)\s*:[^"'\s>]*/gi, '$1=$2#')
    .trim();
}

function validateSingleField(
  fieldName: string,
  def: CollectionFieldDef,
  rawVal: unknown,
  isUpdate: boolean,
  issues: ValidationIssue[]
): unknown {
  // Handle undefined / null
  if (rawVal === undefined || rawVal === null || rawVal === "") {
    if (!isUpdate && def.default !== undefined) {
      return def.default;
    }
    if (def.required && (!isUpdate || rawVal === null || rawVal === "")) {
      issues.push({
        path: [fieldName],
        code: "ERR_FIELD_REQUIRED",
        message: `Field "${fieldName}" wajib diisi.`,
      });
      return undefined;
    }
    return rawVal === undefined ? undefined : null;
  }

  switch (def.type) {
    case "text":
    case "textarea":
    case "richtext": {
      if (typeof rawVal !== "string") {
        issues.push({
          path: [fieldName],
          code: "ERR_INVALID_TYPE",
          message: `Field "${fieldName}" harus berupa string teks.`,
        });
        return undefined;
      }
      const val =
        def.type === "richtext" ? sanitizeRichTextHtml(rawVal) : rawVal.trim();
      const maxLen =
        def.max ??
        (def.type === "text" ? 500 : def.type === "textarea" ? 10000 : 100000);
      const minLen = def.min ?? (def.required ? 1 : 0);

      if (val.length < minLen) {
        issues.push({
          path: [fieldName],
          code: "ERR_STRING_TOO_SHORT",
          message: `Field "${fieldName}" minimal ${minLen} karakter.`,
        });
      }
      if (val.length > maxLen) {
        issues.push({
          path: [fieldName],
          code: "ERR_STRING_TOO_LONG",
          message: `Field "${fieldName}" maksimal ${maxLen} karakter.`,
        });
      }
      return val;
    }

    case "integer": {
      const num =
        typeof rawVal === "number"
          ? rawVal
          : typeof rawVal === "string" && /^-?\d+$/.test(rawVal.trim())
            ? Number(rawVal.trim())
            : NaN;
      if (!Number.isInteger(num)) {
        issues.push({
          path: [fieldName],
          code: "ERR_INVALID_INTEGER",
          message: `Field "${fieldName}" harus berupa bilangan bulat (integer).`,
        });
        return undefined;
      }
      if (def.min !== undefined && num < def.min) {
        issues.push({
          path: [fieldName],
          code: "ERR_NUMBER_TOO_SMALL",
          message: `Field "${fieldName}" minimal bernilai ${def.min}.`,
        });
      }
      if (def.max !== undefined && num > def.max) {
        issues.push({
          path: [fieldName],
          code: "ERR_NUMBER_TOO_LARGE",
          message: `Field "${fieldName}" maksimal bernilai ${def.max}.`,
        });
      }
      return num;
    }

    case "number": {
      const num =
        typeof rawVal === "number"
          ? rawVal
          : typeof rawVal === "string" && rawVal.trim() !== ""
            ? Number(rawVal.trim())
            : NaN;
      if (typeof num !== "number" || !Number.isFinite(num)) {
        issues.push({
          path: [fieldName],
          code: "ERR_INVALID_NUMBER",
          message: `Field "${fieldName}" harus berupa angka valid.`,
        });
        return undefined;
      }
      if (def.min !== undefined && num < def.min) {
        issues.push({
          path: [fieldName],
          code: "ERR_NUMBER_TOO_SMALL",
          message: `Field "${fieldName}" minimal bernilai ${def.min}.`,
        });
      }
      if (def.max !== undefined && num > def.max) {
        issues.push({
          path: [fieldName],
          code: "ERR_NUMBER_TOO_LARGE",
          message: `Field "${fieldName}" maksimal bernilai ${def.max}.`,
        });
      }
      return num;
    }

    case "boolean": {
      if (typeof rawVal === "boolean") {
        return rawVal ? 1 : 0;
      }
      if (rawVal === 1 || rawVal === "1" || rawVal === "true") return 1;
      if (rawVal === 0 || rawVal === "0" || rawVal === "false") return 0;
      issues.push({
        path: [fieldName],
        code: "ERR_INVALID_BOOLEAN",
        message: `Field "${fieldName}" harus berupa boolean (true/false atau 1/0).`,
      });
      return undefined;
    }

    case "date": {
      if (typeof rawVal !== "string" || !ISO_DATE_REGEX.test(rawVal.trim())) {
        issues.push({
          path: [fieldName],
          code: "ERR_INVALID_DATE",
          message: `Field "${fieldName}" harus berformat tanggal YYYY-MM-DD.`,
        });
        return undefined;
      }
      const parsed = Date.parse(rawVal.trim());
      if (Number.isNaN(parsed)) {
        issues.push({
          path: [fieldName],
          code: "ERR_INVALID_DATE",
          message: `Field "${fieldName}" bukan tanggal kalender yang valid.`,
        });
        return undefined;
      }
      return rawVal.trim();
    }

    case "datetime": {
      if (
        typeof rawVal !== "string" ||
        !ISO_DATETIME_REGEX.test(rawVal.trim()) ||
        Number.isNaN(Date.parse(rawVal.trim()))
      ) {
        issues.push({
          path: [fieldName],
          code: "ERR_INVALID_DATETIME",
          message: `Field "${fieldName}" harus berformat ISO-8601 datetime.`,
        });
        return undefined;
      }
      return rawVal.trim();
    }

    case "select": {
      const options = def.options || [];
      if (typeof rawVal !== "string" || !options.includes(rawVal)) {
        issues.push({
          path: [fieldName],
          code: "ERR_INVALID_ENUM",
          message: `Field "${fieldName}" harus salah satu dari: ${options.join(", ")}.`,
        });
        return undefined;
      }
      return rawVal;
    }

    case "media": {
      // Media dapat berupa integer ID ke tabel media atau URL/path string aset R2
      if (typeof rawVal === "number" && Number.isInteger(rawVal) && rawVal > 0) {
        return String(rawVal);
      }
      if (typeof rawVal === "string" && rawVal.trim().length > 0 && rawVal.trim().length <= 500) {
        return rawVal.trim();
      }
      issues.push({
        path: [fieldName],
        code: "ERR_INVALID_MEDIA",
        message: `Field "${fieldName}" harus berupa ID media positif atau path media valid.`,
      });
      return undefined;
    }

    case "relation": {
      const idNum =
        typeof rawVal === "number"
          ? rawVal
          : typeof rawVal === "string" && /^\d+$/.test(rawVal.trim())
            ? Number(rawVal.trim())
            : NaN;
      if (!Number.isInteger(idNum) || idNum <= 0) {
        issues.push({
          path: [fieldName],
          code: "ERR_INVALID_RELATION_ID",
          message: `Field "${fieldName}" (relasi ke ${def.to}) harus berupa integer ID positif.`,
        });
        return undefined;
      }
      return idNum;
    }

    default:
      issues.push({
        path: [fieldName],
        code: "ERR_UNSUPPORTED_TYPE",
        message: `Tipe field "${def.type}" tidak didukung.`,
      });
      return undefined;
  }
}

function makeValidator<T>(
  runner: (input: unknown) => SafeParseResult<T>
): SchemaValidator<T> {
  return {
    safeParse: runner,
    parse(input: unknown): T {
      const res = runner(input);
      if (!res.success) {
        const err = new Error(res.error.message);
        (err as any).issues = res.error.issues;
        (err as any).code = res.error.issues[0]?.code || "ERR_VALIDATION_FAILED";
        throw err;
      }
      return res.data;
    },
  };
}

/**
 * Membangun validator skema dinamis untuk operasi Create, Update, dan List Query
 * berdasarkan CollectionDefinition.
 */
export function buildCollectionSchemas(
  collection: CollectionDefinition
): CollectionSchemas {
  const knownFields = new Set(Object.keys(collection.fields));

  // Kolom yang diizinkan untuk difilter/disortir pada listQuerySchema:
  // HANYA kolom yang tercakup dalam `collection.indexes` (plus kolom sistem `id` yang selalu terindeks)
  const indexedColumns = new Set<string>(["id"]);
  for (const idx of collection.indexes) {
    for (const col of idx) {
      indexedColumns.add(col);
    }
  }

  const createSchema = makeValidator<Record<string, unknown>>(input => {
    if (!input || typeof input !== "object" || Array.isArray(input)) {
      return {
        success: false,
        error: {
          message: "Payload request harus berupa JSON object.",
          issues: [
            {
              path: [],
              code: "ERR_INVALID_PAYLOAD",
              message: "Payload request harus berupa JSON object.",
            },
          ],
        },
      };
    }

    const rawObj = input as Record<string, unknown>;
    const issues: ValidationIssue[] = [];
    const output: Record<string, unknown> = {};

    // Anti Mass-Assignment: tolak field yang tidak terdaftar di collection.fields
    for (const key of Object.keys(rawObj)) {
      if (!knownFields.has(key)) {
        issues.push({
          path: [key],
          code: "ERR_UNKNOWN_FIELD",
          message: `Field "${key}" tidak terdaftar pada collection "${collection.name}".`,
        });
      }
    }

    for (const [fieldName, fieldDef] of Object.entries(collection.fields)) {
      const val = validateSingleField(
        fieldName,
        fieldDef,
        rawObj[fieldName],
        false,
        issues
      );
      if (val !== undefined) {
        output[fieldName] = val;
      }
    }

    if (issues.length > 0) {
      return {
        success: false,
        error: {
          message: issues.map(i => i.message).join(" "),
          issues,
        },
      };
    }

    return { success: true, data: output };
  });

  const updateSchema = makeValidator<Record<string, unknown>>(input => {
    if (!input || typeof input !== "object" || Array.isArray(input)) {
      return {
        success: false,
        error: {
          message: "Payload update harus berupa JSON object.",
          issues: [
            {
              path: [],
              code: "ERR_INVALID_PAYLOAD",
              message: "Payload update harus berupa JSON object.",
            },
          ],
        },
      };
    }

    const rawObj = input as Record<string, unknown>;
    const keys = Object.keys(rawObj);
    if (keys.length === 0) {
      return {
        success: false,
        error: {
          message: "Payload update tidak boleh kosong.",
          issues: [
            {
              path: [],
              code: "ERR_EMPTY_UPDATE",
              message: "Payload update minimal harus menyertakan 1 field.",
            },
          ],
        },
      };
    }

    const issues: ValidationIssue[] = [];
    const output: Record<string, unknown> = {};

    for (const key of keys) {
      if (!knownFields.has(key)) {
        issues.push({
          path: [key],
          code: "ERR_UNKNOWN_FIELD",
          message: `Field "${key}" tidak terdaftar pada collection "${collection.name}".`,
        });
        continue;
      }

      const fieldDef = collection.fields[key];
      const val = validateSingleField(
        key,
        fieldDef,
        rawObj[key],
        true,
        issues
      );
      if (val !== undefined) {
        output[key] = val;
      }
    }

    if (issues.length > 0) {
      return {
        success: false,
        error: {
          message: issues.map(i => i.message).join(" "),
          issues,
        },
      };
    }

    return { success: true, data: output };
  });

  const listQuerySchema = makeValidator<CollectionListQuery>(input => {
    const rawObj =
      input && typeof input === "object" && !Array.isArray(input)
        ? (input as Record<string, unknown>)
        : {};

    const issues: ValidationIssue[] = [];
    let limit = 20;

    if (rawObj.limit !== undefined && rawObj.limit !== "") {
      const parsedLimit = Number(rawObj.limit);
      if (!Number.isInteger(parsedLimit) || parsedLimit < 1 || parsedLimit > 50) {
        issues.push({
          path: ["limit"],
          code: "ERR_INVALID_LIMIT",
          message: "Parameter 'limit' harus berupa bilangan bulat antara 1 hingga 50.",
        });
      } else {
        limit = parsedLimit;
      }
    }

    let cursor: number | undefined;
    if (rawObj.cursor !== undefined && rawObj.cursor !== "") {
      const parsedCursor = Number(rawObj.cursor);
      if (!Number.isInteger(parsedCursor) || parsedCursor < 1) {
        issues.push({
          path: ["cursor"],
          code: "ERR_INVALID_CURSOR",
          message: "Parameter 'cursor' harus berupa integer ID positif.",
        });
      } else {
        cursor = parsedCursor;
      }
    }

    let sort: string | undefined;
    if (rawObj.sort !== undefined && rawObj.sort !== "") {
      const sortStr = String(rawObj.sort).trim();
      const sortCol = sortStr.startsWith("-") ? sortStr.slice(1) : sortStr;
      if (!indexedColumns.has(sortCol)) {
        issues.push({
          path: ["sort"],
          code: "ERR_UNINDEXED_SORT_COLUMN",
          message: `Kolom sort "${sortCol}" tidak memiliki index di collection "${collection.name}". Hanya kolom ber-index yang diizinkan.`,
        });
      } else {
        sort = sortStr;
      }
    }

    const filters: Record<string, string | number | boolean> = {};
    for (const [key, rawVal] of Object.entries(rawObj)) {
      if (key === "limit" || key === "cursor" || key === "sort") continue;
      if (rawVal === undefined || rawVal === "") continue;

      if (!indexedColumns.has(key)) {
        issues.push({
          path: [key],
          code: "ERR_UNINDEXED_FILTER_COLUMN",
          message: `Filter pada kolom "${key}" ditolak karena kolom tidak terdaftar dalam indexes collection "${collection.name}" (Anti-Full-Table-Scan).`,
        });
        continue;
      }

      const fieldDef = collection.fields[key];
      if (fieldDef) {
        const validated = validateSingleField(
          key,
          { ...fieldDef, required: false },
          rawVal,
          true,
          issues
        );
        if (validated !== undefined && validated !== null) {
          filters[key] = validated as string | number | boolean;
        }
      } else if (key === "id") {
        const parsedId = Number(rawVal);
        if (Number.isInteger(parsedId) && parsedId > 0) {
          filters.id = parsedId;
        } else {
          issues.push({
            path: ["id"],
            code: "ERR_INVALID_ID_FILTER",
            message: "Filter 'id' harus berupa integer positif.",
          });
        }
      } else {
        filters[key] = String(rawVal);
      }
    }

    if (issues.length > 0) {
      return {
        success: false,
        error: {
          message: issues.map(i => i.message).join(" "),
          issues,
        },
      };
    }

    return {
      success: true,
      data: {
        limit,
        cursor,
        sort,
        filters,
      },
    };
  });

  return {
    createSchema,
    updateSchema,
    listQuerySchema,
  };
}

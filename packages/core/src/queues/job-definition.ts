import type {
  JobDefinition,
  JobDefinitionInput,
  JobSchemaValidator,
} from "./types";

const JOB_NAME_REGEX = /^[a-z][a-z0-9:_-]{2,64}$/;

const registeredJobs = new Map<string, JobDefinition<any>>();

/**
 * Helper membuat validator skema sederhana (Zod-compatible `safeParse`)
 * tanpa ketergantungan paket eksternal.
 */
export function createObjectJobSchema<T extends Record<string, unknown>>(
  fieldChecks: Record<
    string,
    {
      type: "string" | "number" | "boolean" | "object";
      required?: boolean;
    }
  >
): JobSchemaValidator<T> {
  return {
    safeParse(input: unknown) {
      if (!input || typeof input !== "object" || Array.isArray(input)) {
        return {
          success: false,
          error: { message: "Job payload must be a non-null JSON object." },
        };
      }
      const obj = input as Record<string, unknown>;
      for (const [key, rule] of Object.entries(fieldChecks)) {
        const val = obj[key];
        if (val === undefined || val === null) {
          if (rule.required) {
            return {
              success: false,
              error: { message: `Missing required job field "${key}".` },
            };
          }
          continue;
        }
        if (typeof val !== rule.type) {
          return {
            success: false,
            error: {
              message: `Field "${key}" must be of type ${rule.type}, got ${typeof val}.`,
            },
          };
        }
      }
      return { success: true, data: obj as T };
    },
  };
}

/**
 * Mendefinisikan Background Job secara type-safe beserta konfigurasi retry & timeout.
 */
export function defineJob<TPayload = Record<string, unknown>>(
  input: JobDefinitionInput<TPayload>
): JobDefinition<TPayload> {
  if (!input || typeof input !== "object") {
    throw new Error("[ERR_JOB_INVALID] Job definition must be an object.");
  }

  const name = typeof input.name === "string" ? input.name.trim() : "";
  if (!JOB_NAME_REGEX.test(name)) {
    throw new Error(
      `[ERR_JOB_INVALID_NAME] Job name "${input.name}" must match ^[a-z][a-z0-9:_-]{2,64}$.`
    );
  }

  if (typeof input.handler !== "function") {
    throw new Error(
      `[ERR_JOB_MISSING_HANDLER] Job "${name}" must provide a handler function.`
    );
  }

  const maxRetries =
    input.maxRetries !== undefined
      ? Math.max(0, Math.min(10, Math.floor(input.maxRetries)))
      : 3;

  const backoffSeconds =
    Array.isArray(input.backoffSeconds) && input.backoffSeconds.length > 0
      ? input.backoffSeconds.map(s => Math.max(0, Number(s) || 0))
      : [2, 10, 30];

  const timeoutMs =
    input.timeoutMs !== undefined && input.timeoutMs > 0
      ? Math.min(60000, Math.floor(input.timeoutMs))
      : 10000;

  const def: JobDefinition<TPayload> = Object.freeze({
    name,
    schema: input.schema,
    maxRetries,
    backoffSeconds: Object.freeze(backoffSeconds),
    timeoutMs,
    handler: input.handler,
  });

  registeredJobs.set(name, def);
  return def;
}

export function registerJob<TPayload = Record<string, unknown>>(
  job: JobDefinition<TPayload>
): JobDefinition<TPayload> {
  registeredJobs.set(job.name, job);
  return job;
}

export function getRegisteredJob(
  name: string
): JobDefinition<any> | undefined {
  return registeredJobs.get(name);
}

export function listRegisteredJobs(): JobDefinition<any>[] {
  return Array.from(registeredJobs.values());
}

export function clearRegisteredJobs(): void {
  registeredJobs.clear();
}

import { createCmsMuClient } from "@cmsmu/sdk";

// Endpoint dapat dikonfigurasi via ENV (EXPO_PUBLIC_CMSMU_API_URL / CMSMU_API_URL)
const runtimeEnv = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env;
const CMSMU_API_URL =
  runtimeEnv?.EXPO_PUBLIC_CMSMU_API_URL ||
  runtimeEnv?.CMSMU_API_URL ||
  "https://cms.labmu.dev";

export const cmsMuClient = createCmsMuClient({
  baseUrl: CMSMU_API_URL,
  defaultLocale: "id",
});

export const SUPPORTED_LOCALES = [
  { code: "id", label: "Bahasa Indonesia", flag: "ID", direction: "ltr" as const },
  { code: "en", label: "English", flag: "EN", direction: "ltr" as const },
  { code: "ar", label: "العربية", flag: "AR", direction: "rtl" as const },
];

/**
 * 🎨 CMSMu Dynamic Theme Registry
 *
 * Registri tema otomatis yang dihasilkan saat build-time melalui scripts/generate-registries.mjs.
 * Tema baru cukup diletakkan di folder apps/cms-api/src/themes/ dengan theme.json & index.ts,
 * dan akan otomatis terdaftar tanpa mengedit berkas ini secara manual.
 */

export {
  availableThemes,
  themeRenderers,
  getActiveTheme,
  type ThemeMeta,
} from "./registry.generated";

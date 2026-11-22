import eslintPluginAstro from "eslint-plugin-astro";
import tsParser from "@typescript-eslint/parser";

export default [
  ...eslintPluginAstro.configs.recommended,
  {
    files: ["**/*.astro"],
    languageOptions: {
      parserOptions: {
        parser: tsParser,
      },
    },
  },
  {
    files: ["**/*.ts", "**/*.tsx"],
    languageOptions: {
      parser: tsParser,
    },
  },
  { rules: { "no-console": "warn" } },
  {
    ignores: [
      "dist/**",
      "dist-release/**",
      "**/.wrangler/**",
      "**/.turbo/**",
      "**/.astro/**",
      "**/.next/**",
      "node_modules/**",
      "packages/create-cmsmu/templates/**",
      "public/pagefind/**",
      "**/*_copy*",
      "**/*.old",
      "generate-perfect-config.mjs",
      "test-*",
      "tests/**",
    ],
  },
];

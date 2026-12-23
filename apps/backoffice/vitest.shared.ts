import path from "node:path";
import { fileURLToPath } from "node:url";

const rootDir = fileURLToPath(new URL(".", import.meta.url));

export const docsVitestResolveConfig = {
  alias: [
    {
      find: /^@\//,
      replacement: `${path.resolve(rootDir, "app")}/`,
    },
    {
      find: "ajv",
      replacement: path.resolve(rootDir, "shims/ajv.ts"),
    },
    {
      find: "ajv-formats",
      replacement: path.resolve(rootDir, "shims/ajv-formats.ts"),
    },
    {
      find: "svix",
      replacement: path.resolve(rootDir, "shims/svix.ts"),
    },
    {
      find: "undici",
      replacement: path.resolve(rootDir, "shims/undici.ts"),
    },
  ],
};

/**
 * Stylesheets Backoffice imports as text: those marketplace packages ship, which
 * static-entries.ts imports, and skills' examples, such as the building-sites starter's. Vitest
 * otherwise empties every CSS file it does not process, even one imported with `?raw`.
 */
export const textStylesheetsVitestCss = {
  include: [/\/content\/(?:marketplace|static\/skills)\/.*\.css(?:\?|$)/u],
};

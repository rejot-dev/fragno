import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, URL } from "node:url";

// The frontend compiler compiles Tailwind CSS with this package's copy of Tailwind, so it also
// carries that copy's stylesheets: Workers have no file system to read them from at run time.
const outputPath = fileURLToPath(
  new URL("../src/compiler/tailwind-stylesheets.generated.json", import.meta.url),
);
const packageDirectory = path.dirname(
  fileURLToPath(import.meta.resolve("tailwindcss/package.json")),
);
const files = ["package.json", "index.css", "preflight.css", "theme.css", "utilities.css"];

const generatedContent = `${JSON.stringify(
  Object.fromEntries(
    files.map((file) => [
      `node_modules/tailwindcss/${file}`,
      readFileSync(path.join(packageDirectory, file), "utf8"),
    ]),
  ),
  null,
  2,
)}\n`;
if (process.argv.includes("--check")) {
  if (readFileSync(outputPath, "utf8") !== generatedContent) {
    throw new Error(
      "Tailwind stylesheet pack is stale. Run pnpm --dir apps/cf-sandbox-bridge compiler:generate.",
    );
  }
} else {
  writeFileSync(outputPath, generatedContent);
}

import { globSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, extname, join, resolve } from "node:path";

import { defineConfig, type Rolldown } from "tsdown";

// Builds the published package. The repository's apps import the sources directly through
// `exports`; npm consumers get this build through `publishConfig.exports`.

const sourceRoot = resolve(import.meta.dirname, "src");

const imageMimeTypes: Record<string, string> = {
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".webp": "image/webp",
};

const urlImportPattern = /^import (\w+) from "([^"]+)\?url";$/gm;

// Theme.css points at the fontsource files through this package's own node_modules, a path that
// only exists in the repository. The build ships the fonts beside the stylesheet instead.
const cssFontUrlPattern =
  /url\("(\.\.\/node_modules\/@fontsource-variable\/[^/]+\/files\/([^"]+))"\)/g;

function assets(): Rolldown.Plugin {
  const emitted = new Map<string, string>();

  function emitFont(context: Rolldown.PluginContext, file: string) {
    const fileName = `fonts/${basename(file)}`;
    const existing = emitted.get(fileName);
    if (existing) {
      return existing;
    }
    const reference = context.emitFile({ type: "asset", fileName, source: readFileSync(file) });
    emitted.set(fileName, reference);
    return reference;
  }

  return {
    name: "design-system-assets",
    // `?url` imports are Vite's, so the build replaces them. Images are small and inlined, which
    // needs no bundler support. Fonts stay files so a preload from brand-font fetches the same
    // file the @font-face rule does.
    transform(code, id) {
      if (!code.includes("?url")) {
        return null;
      }
      const require = createRequire(id);
      // Each import becomes one line, so the original line mappings still hold.
      const transformed = code.replaceAll(
        urlImportPattern,
        (_, name: string, specifier: string) => {
          const file = require.resolve(specifier);
          if (extname(file) === ".woff2") {
            return `const ${name} = import.meta.ROLLUP_FILE_URL_${emitFont(this, file)};`;
          }
          const mimeType = imageMimeTypes[extname(file)];
          if (!mimeType) {
            throw new Error(`No inline type for ${file}`);
          }
          const dataUrl = `data:${mimeType};base64,${readFileSync(file).toString("base64")}`;
          return `const ${name} = ${JSON.stringify(dataUrl)};`;
        },
      );
      return { code: transformed, map: null };
    },
    generateBundle() {
      for (const name of ["theme.css", "components.css"]) {
        const css = readFileSync(join(sourceRoot, name), "utf8").replaceAll(
          cssFontUrlPattern,
          (_, path: string, fileName: string) => {
            emitFont(this, resolve(sourceRoot, path));
            return `url("./fonts/${fileName}")`;
          },
        );
        this.emitFile({ type: "asset", fileName: name, source: css });
      }
      // Exported as files for consumers that reference an icon directly.
      for (const icon of globSync("connection-icons/*.svg", { cwd: sourceRoot })) {
        this.emitFile({
          type: "asset",
          fileName: icon,
          source: readFileSync(join(sourceRoot, icon)),
        });
      }
    },
  };
}

export default defineConfig({
  entry: globSync("**/*.{ts,tsx}", {
    cwd: sourceRoot,
    exclude: (path) => /\.(stories|test)\.tsx?$/.test(path),
  }).map((path) => join("src", path)),
  unbundle: true,
  fixedExtension: false,
  platform: "neutral",
  dts: true,
  outDir: "dist",
  // Private to this repository, so it ships inside the package.
  deps: { alwaysBundle: ["@fragno-dev/workflow-visualizer-tokens"] },
  plugins: [assets()],
});

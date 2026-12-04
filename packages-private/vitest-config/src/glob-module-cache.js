/**
 * Keeps modules that use `import.meta.glob` out of Vitest's persistent transform cache, which keys
 * a module on its own source, not on the files its globs match. Vitest skips modules containing
 * `import.meta.glob(`, but not typed calls such as `import.meta.glob<Module>(`, whose stale
 * transforms would miss files added under the glob until the cache is deleted.
 */
export function globModuleCache() {
  return {
    name: "fragno:glob-module-cache",
    configureVitest({ defineCacheKeyGenerator }) {
      defineCacheKeyGenerator(({ sourceCode }) =>
        sourceCode.includes("import.meta.glob") ? false : undefined,
      );
    },
  };
}

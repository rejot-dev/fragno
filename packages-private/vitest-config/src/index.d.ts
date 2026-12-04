/**
 * Keeps modules that use `import.meta.glob` out of Vitest's persistent transform cache. In
 * `baseConfig` already; projects a config lists by file do not inherit its plugins, so add it to
 * theirs. Typed `never`, as `baseConfig.plugins`, to fit each package's copy of Vite.
 */
export declare function globModuleCache(): never;

export declare const baseConfig: {
  // Packages resolve their own copy of Vite, whose `Plugin` types differ: `never` fits each.
  plugins: never[];
  test: {
    globals: boolean;
    silent: boolean;
    // Not Vitest's `Reporter`: packages resolve their own copy of Vitest, whose types differ.
    reporters: ["default", object];
    coverage: {
      provider: "istanbul";
      exclude: string[];
      reporter: [["json", { file: string }]];
      enabled: boolean;
    };
  };
  resolve: {
    conditions: string[];
  };
};

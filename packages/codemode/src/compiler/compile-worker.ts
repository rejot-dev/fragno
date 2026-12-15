import type { WorkerBundle } from "./worker-bundle";

export type CompileWorkerInput = {
  files: Readonly<Record<string, string>>;
  entryPoint: string;
  dependencies: Readonly<Record<string, string>>;
  runtime: {
    compatibilityDate: string;
    compatibilityFlags: readonly string[];
  };
};

export type CompiledWorker = {
  bundle: WorkerBundle;
  warnings: string[];
};

/**
 * A web app's browser files to build: scripts are bundled for the browser with the npm packages
 * they import, and stylesheets are compiled with Tailwind CSS.
 */
export type CompileFrontendInput = {
  /**
   * The app's sources by path, such as `src/main.jsx` or `public/index.html`. Every file is read
   * for the Tailwind classes it names; only `entries` are built.
   */
  files: Readonly<Record<string, string>>;
  /** Paths in `files` to build: scripts (`.js`, `.jsx`, `.ts`, `.tsx`) or stylesheets (`.css`). */
  entries: readonly string[];
  /** The npm packages the entries import, each with its version, as `package.json` lists them. */
  dependencies: Readonly<Record<string, string>>;
};

export type CompiledFrontend = {
  /**
   * What the app serves, by URL path: each entry at `frontendOutputPath`, and the files its
   * stylesheets refer to, such as fonts, under `/assets/`.
   */
  files: Record<string, string | Uint8Array<ArrayBuffer>>;
  warnings: string[];
};

/** Lazily reads one project file when the compiler request stream needs it. */
export type TypeCheckFileSource = {
  path: string;
  read: () => Promise<string>;
};

export type TypeCheckFilesInput = {
  files: readonly TypeCheckFileSource[];
  sourcePaths: readonly string[];
};

/** Complete project stream consumed once inside the compiler Worker. */
export type TypeCheckProjectInput = {
  files: AsyncIterable<readonly [path: string, content: string]>;
  sourcePaths: readonly string[];
};

export type TypeCheckDiagnostic = {
  code: number;
  path: string | null;
  line: number | null;
  column: number | null;
  message: string;
};

export type TypeCheckFilesResult = {
  diagnostics: TypeCheckDiagnostic[];
};

export type WorkerCompilationErrorCode =
  | "INVALID_INPUT"
  | "DEPENDENCY_INSTALL_FAILED"
  | "UNSUPPORTED_MODULE"
  | "INTERNAL_ERROR";

/** Failure returned by the stateless codemode compiler service. */
export class WorkerCompilationError extends Error {
  readonly code: WorkerCompilationErrorCode;

  constructor(code: WorkerCompilationErrorCode, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "WorkerCompilationError";
    this.code = code;
  }
}

/** Compiles source files into a Worker bundle without owning where compilation executes. */
export type WorkerCompiler = (input: CompileWorkerInput) => Promise<CompiledWorker>;

/** Type checks JavaScript source by streaming an explicit project into the compiler Worker. */
export type WorkerTypeChecker = (input: TypeCheckFilesInput) => Promise<TypeCheckFilesResult>;

/** Builds a web app's browser files without owning where compilation executes. */
export type FrontendCompiler = (input: CompileFrontendInput) => Promise<CompiledFrontend>;

/** Private streaming RPC API implemented by the bridge's named compiler entrypoint. */
export type WorkerCompilerService = {
  compileWorker(request: Request): Promise<Response>;
  typeCheckFiles(request: Request): Promise<Response>;
  compileFrontend(request: Request): Promise<Response>;
};

import { CODEMODE_LIMITS } from "@fragno-dev/codemode/codemode-limits";
import { runWithCodemodeCompilerAdmission } from "@fragno-dev/codemode/compiler/codemode-compiler-admission";
import {
  createCompileFrontendServiceResponse,
  createCompileWorkerServiceResponse,
  createCompilerServiceErrorResponse,
  createTypeCheckFilesServiceResponse,
  readCompileFrontendServiceRequest,
  readCompileWorkerServiceRequest,
  readTypeCheckFilesServiceRequest,
} from "@fragno-dev/codemode/compiler/compiler-service-protocol";

type CompilerExecutionContext = Pick<ExecutionContext, "waitUntil">;

/**
 * Ends an operation's wait for admission, and its reading of the request, when its caller
 * disconnects or its compile budget ends. Admission is taken before the request is read, so a
 * sender that stalls must not hold it past the budget.
 */
function compilerDeadline(request: Request): AbortSignal {
  return AbortSignal.any([request.signal, AbortSignal.timeout(CODEMODE_LIMITS.compileTimeoutMs)]);
}

/** Compiles a streamed project; HTTP and service-binding RPC share admission and disconnect cleanup. */
export async function compileCodemodeWorkerRequest(
  request: Request,
  ctx: CompilerExecutionContext,
): Promise<Response> {
  const deadline = compilerDeadline(request);
  const compilation = runWithCodemodeCompilerAdmission(
    "shared",
    async () => {
      const { buildWorkerProject } = await import("./build-worker-project");
      return await buildWorkerProject(await readCompileWorkerServiceRequest(request, deadline));
    },
    deadline,
  );
  // Keep cleanup alive after the caller disconnects, just as for WebSocket activations.
  ctx.waitUntil(compilation.catch(() => {}));
  try {
    return createCompileWorkerServiceResponse(await compilation);
  } catch (error) {
    return createCompilerServiceErrorResponse(error);
  }
}

/**
 * Builds a streamed web app's browser files. It installs the app's dependency tree in this
 * isolate's memory, so it runs with no other compilation beside it.
 */
export async function compileCodemodeFrontendRequest(
  request: Request,
  ctx: CompilerExecutionContext,
): Promise<Response> {
  const deadline = compilerDeadline(request);
  const compilation = runWithCodemodeCompilerAdmission(
    "exclusive",
    async () => {
      const { buildFrontendProject } = await import("./build-frontend-project");
      return await buildFrontendProject(await readCompileFrontendServiceRequest(request, deadline));
    },
    deadline,
  );
  ctx.waitUntil(compilation.catch(() => {}));
  try {
    return createCompileFrontendServiceResponse(await compilation);
  } catch (error) {
    return createCompilerServiceErrorResponse(error);
  }
}

/** Type checks a streamed project using the same compiler admission as Worker builds. */
export async function typeCheckCodemodeFilesRequest(
  request: Request,
  ctx: CompilerExecutionContext,
): Promise<Response> {
  const deadline = compilerDeadline(request);
  const checking = runWithCodemodeCompilerAdmission(
    "shared",
    async () => {
      const { typeCheckProject } = await import("./type-check-project");
      return await typeCheckProject(await readTypeCheckFilesServiceRequest(request, deadline));
    },
    deadline,
  );
  ctx.waitUntil(checking.catch(() => {}));
  try {
    return createTypeCheckFilesServiceResponse(await checking);
  } catch (error) {
    return createCompilerServiceErrorResponse(error);
  }
}

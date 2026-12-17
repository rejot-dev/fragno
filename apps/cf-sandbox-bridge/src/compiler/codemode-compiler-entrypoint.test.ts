import { afterAll, beforeAll, expect, test, assert } from "vitest";

import { CODEMODE_LIMITS } from "@fragno-dev/codemode/codemode-limits";
import { createCodemodeCompilerHttpClient } from "@fragno-dev/codemode/compiler/compiler-service-client";
import {
  createCompileFrontendServiceRequest,
  createCompileWorkerServiceRequest,
  createTypeCheckFilesServiceRequest,
  readCompileFrontendServiceResponse,
  readCompileWorkerServiceResponse,
  readTypeCheckFilesServiceResponse,
} from "@fragno-dev/codemode/compiler/compiler-service-protocol";
import { createCodemodeHost } from "@fragno-dev/codemode/host/codemode-host-capabilities";
import { createCodemodeNodeExecutor } from "@fragno-dev/codemode/remote/codemode-node-executor";

import { createCodemodeBridgeTestServer } from "../testing/codemode-bridge-test-server";

let server: Awaited<ReturnType<typeof createCodemodeBridgeTestServer>>;
beforeAll(async () => {
  server = await createCodemodeBridgeTestServer();
});
afterAll(async () => {
  await server?.close();
});

const runtime = { compatibilityDate: "2026-08-06", compatibilityFlags: ["nodejs_compat"] };

test("named compiler RPC streams TypeScript and returns a Worker bundle", async () => {
  const request = createCompileWorkerServiceRequest({
    files: { "worker.ts": "const value: number = 42; export default value;" },
    entryPoint: "worker.ts",
    dependencies: {},
    runtime,
  });
  const response = await server.requestCompiler(new Request("http://compiler/compile", request));
  const compiled = await readCompileWorkerServiceResponse(response);
  expect(compiled.bundle.modules[compiled.bundle.mainModule]).toContain("42");
});

test("named compiler RPC bundles a frontend's scripts and compiles its stylesheets", async () => {
  const request = createCompileFrontendServiceRequest({
    files: {
      "src/main.ts": `import isNumber from "is-number";
const count: number = 7;
document.title = String(isNumber(count));`,
      "src/app.css": '@import "tailwindcss";\n.note { @apply text-teal-600; }',
      "public/index.html": '<main class="p-4"><p class="note">Hello</p></main>',
    },
    entries: ["src/main.ts", "src/app.css"],
    dependencies: { "is-number": "7.0.0" },
  });
  const compiled = await readCompileFrontendServiceResponse(
    await server.requestCompiler(new Request("http://compiler/compile-frontend", request)),
  );
  const script = compiled.files["/main.js"];
  const css = compiled.files["/app.css"];
  assert(typeof script === "string" && typeof css === "string");
  expect(script).toContain("document.title");
  expect(script).not.toMatch(/from\s*["']is-number/u);
  expect(css).toMatch(/\.p-4\s*\{/u);
  expect(css).toMatch(/\.note\s*\{[^}]*--color-teal-600/u);
});

test("a frontend bundles packages that resolve their own # imports", async () => {
  const request = createCompileFrontendServiceRequest({
    files: {
      "src/main.jsx": `import { createRoot } from "react-dom/client";
import { Tabs } from "@base-ui/react/tabs";
createRoot(document.body).render(<Tabs.Root value="a"><Tabs.List><Tabs.Tab value="a">A</Tabs.Tab></Tabs.List></Tabs.Root>);`,
    },
    entries: ["src/main.jsx"],
    dependencies: { "@base-ui/react": "1.9.0", react: "19.3.1", "react-dom": "19.3.1" },
  });
  const compiled = await readCompileFrontendServiceResponse(
    await server.requestCompiler(new Request("http://compiler/compile-frontend", request)),
  );
  const script = compiled.files["/main.js"];
  assert(typeof script === "string");
  // Base UI's prehydration scripts are reached through its # imports, which nothing leaves open.
  expect(script).not.toMatch(/["']#prehydration/u);
});

test("a frontend importing a package it does not list fails with a fixable message", async () => {
  const request = createCompileFrontendServiceRequest({
    files: { "src/main.js": 'import isNumber from "is-number";\nconsole.log(isNumber(1));' },
    entries: ["src/main.js"],
    dependencies: {},
  });
  await expect(
    readCompileFrontendServiceResponse(
      await server.requestCompiler(new Request("http://compiler/compile-frontend", request)),
    ),
  ).rejects.toThrow("list 'is-number' in the dependencies");
});

test("a compiler caller executes the returned bundle with its own Worker Loader", async () => {
  const request = createCompileWorkerServiceRequest({
    files: {
      "worker.ts": `import { WorkerEntrypoint } from "cloudflare:workers";
export default class extends WorkerEntrypoint {
  evaluate() { const value: number = 42; return { result: value }; }
}`,
    },
    entryPoint: "worker.ts",
    dependencies: {},
    runtime,
  });
  const response = await server.requestCompiler(new Request("http://compiler/execute", request));
  expect(await response.json()).toEqual({ result: 42 });
});

test("a compiler caller executes a bundle with installed npm dependencies", async () => {
  const request = createCompileWorkerServiceRequest({
    files: {
      "worker.js": `import { WorkerEntrypoint } from "cloudflare:workers";
import isNumber from "is-number";
export default class extends WorkerEntrypoint {
  evaluate() { return { result: isNumber(7) }; }
}`,
    },
    entryPoint: "worker.js",
    dependencies: { "is-number": "7.0.0" },
    runtime,
  });
  const response = await server.requestCompiler(new Request("http://compiler/execute", request));
  expect(await response.json()).toEqual({ result: true });
});

test("named compiler RPC type-checks streamed JavaScript against caller declarations", async () => {
  const files = {
    "workspace/example.js": "const value = declaredValue; const invalid = value.missing;",
    "workspace/globals.d.ts": "declare const declaredValue: { name: string };",
  };
  const request = createTypeCheckFilesServiceRequest({
    files: Object.entries(files).map(([path, content]) => ({ path, read: async () => content })),
    sourcePaths: ["workspace/example.js"],
  });
  const response = await server.requestCompiler(new Request("http://compiler/typecheck", request));
  expect(await readTypeCheckFilesServiceResponse(response)).toEqual({
    diagnostics: [expect.objectContaining({ code: 2339, path: "workspace/example.js", line: 1 })],
  });
});

test("absolute and relative imports of source modules bundle and type-check from the project root", async () => {
  const compile = createCompileWorkerServiceRequest({
    files: {
      "worker.js": `import { WorkerEntrypoint } from "cloudflare:workers";
export default class extends WorkerEntrypoint {
  async evaluate() { const { add } = await import("/workspace/lib/add.js"); return { result: add(2, 3) }; }
}`,
      "workspace/lib/add.js":
        'import { offset } from "./offset.js"; export const add = (a, b) => a + b + offset;',
      "workspace/lib/offset.js": "export const offset = 100;",
    },
    entryPoint: "worker.js",
    dependencies: {},
    runtime,
  });
  const executed = await server.requestCompiler(new Request("http://compiler/execute", compile));
  expect(await executed.json()).toEqual({ result: 105 });

  const files = {
    "workspace/main.js": 'import { add } from "/workspace/lib/add.js"; add(1, "2");',
    "workspace/lib/add.js":
      "/** @param {number} a @param {number} b @returns {number} */ export const add = (a, b) => a + b;",
  };
  const check = createTypeCheckFilesServiceRequest({
    files: Object.entries(files).map(([path, content]) => ({ path, read: async () => content })),
    sourcePaths: Object.keys(files),
  });
  const checked = await server.requestCompiler(new Request("http://compiler/typecheck", check));
  expect(await readTypeCheckFilesServiceResponse(checked)).toEqual({
    diagnostics: [expect.objectContaining({ code: 2345, path: "workspace/main.js", line: 1 })],
  });
});

test("Node HTTP clients compile and type-check through the authenticated public API", async () => {
  const compiler = createCodemodeCompilerHttpClient({ url: server.url, apiKey: server.apiKey });
  const compiled = await compiler.compileWorker({
    files: { "worker.ts": "const value: number = 42; export default value;" },
    entryPoint: "worker.ts",
    dependencies: {},
    runtime,
  });
  expect(compiled.bundle.modules[compiled.bundle.mainModule]).toContain("42");

  const checked = await compiler.typeCheckFiles({
    files: [
      {
        path: "workspace/example.js",
        read: async () => "const value = declaredValue; const invalid = value.missing;",
      },
      {
        path: "workspace/globals.d.ts",
        read: async () => "declare const declaredValue: { name: string };",
      },
    ],
    sourcePaths: ["workspace/example.js"],
  });
  expect(checked).toEqual({
    diagnostics: [expect.objectContaining({ code: 2339, path: "workspace/example.js", line: 1 })],
  });
});

test("public compiler HTTP routes require bearer authentication and POST", async () => {
  const url = server.url.replace(/^ws:/, "http:");
  const compileUrl = new URL("/v1/codemode/compile-worker", url);
  const unauthorizedResponse = await fetch(compileUrl);
  assert(unauthorizedResponse.status === 401);
  assert.deepEqual(await unauthorizedResponse.json(), {
    code: "AUTHENTICATION_FAILED",
    message: "Codemode HTTP authentication failed.",
  });
  assert(
    (
      await fetch(compileUrl, {
        headers: { authorization: `Bearer ${server.apiKey}` },
      })
    ).status === 405,
  );
  const unauthorizedCompiler = createCodemodeCompilerHttpClient({
    url: server.url,
    apiKey: "incorrect-api-key",
  });
  await expect(
    unauthorizedCompiler.compileWorker({
      files: { "worker.ts": "export default 42;", "payload.txt": "x".repeat(8 * 1024 * 1024) },
      entryPoint: "worker.ts",
      dependencies: {},
      runtime,
    }),
  ).rejects.toMatchObject({
    name: "CodemodeHttpAuthenticationError",
    code: "AUTHENTICATION_FAILED",
  });
});

/**
 * Starts `count` type checks whose file stays unread until `release`, and returns once they took
 * their admission, so what arrives next queues behind them.
 */
async function holdTypeChecks(count: number) {
  let release!: () => void;
  const fileReady = new Promise<void>((resolve) => {
    release = resolve;
  });
  const checks = Array.from({ length: count }, () =>
    server
      .requestCompiler(
        new Request(
          "http://compiler/typecheck",
          createTypeCheckFilesServiceRequest({
            files: [
              {
                path: "script.js",
                async read() {
                  await fileReady;
                  return "const value = 42;";
                },
              },
            ],
            sourcePaths: ["script.js"],
          }),
        ),
      )
      .then(readTypeCheckFilesServiceResponse),
  );
  await new Promise((resolve) => setTimeout(resolve, 500));
  return { settled: Promise.all(checks), release };
}

test("RPC, HTTP, and WebSocket compilation queue behind one shared compiler admission", async () => {
  const held = await holdTypeChecks(CODEMODE_LIMITS.maxBridgeCompilations);
  const compileInput = {
    files: { "worker.ts": "export default 42;" },
    entryPoint: "worker.ts",
    dependencies: {},
    runtime,
  };
  const httpCompiler = createCodemodeCompilerHttpClient(server);
  const settled: string[] = [];
  const record = <T>(name: string, operation: Promise<T>) =>
    operation.finally(() => {
      settled.push(name);
    });
  const queued = Promise.all([
    record(
      "rpc compile",
      server
        .requestCompiler(
          new Request("http://compiler/compile", createCompileWorkerServiceRequest(compileInput)),
        )
        .then(readCompileWorkerServiceResponse),
    ),
    record("http compile", httpCompiler.compileWorker(compileInput)),
    record(
      "http typecheck",
      httpCompiler.typeCheckFiles({
        files: [{ path: "script.js", read: async () => "const value = 42;" }],
        sourcePaths: ["script.js"],
      }),
    ),
    record(
      "websocket execute",
      createCodemodeNodeExecutor(server)(
        {
          kind: "immediate",
          modules: {},
          code: "42",
          dependencies: {},
          providers: [],
          timeoutMs: 10_000,
        },
        createCodemodeHost([], null),
      ),
    ),
  ]);
  try {
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(settled).toEqual([]);
  } finally {
    held.release();
  }
  expect(await held.settled).toHaveLength(CODEMODE_LIMITS.maxBridgeCompilations);
  const [rpcCompiled, httpCompiled, , executed] = await queued;
  expect(rpcCompiled.bundle.modules[rpcCompiled.bundle.mainModule]).toContain("42");
  expect(httpCompiled.bundle.modules[httpCompiled.bundle.mainModule]).toContain("42");
  expect(executed).toMatchObject({ status: "completed", value: 42 });
});

test("a frontend build waits until no other compilation runs in the isolate", async () => {
  const buildFrontend = () =>
    server
      .requestCompiler(
        new Request(
          "http://compiler/compile-frontend",
          createCompileFrontendServiceRequest({
            files: { "src/main.js": 'document.title = "waited";' },
            entries: ["src/main.js"],
            dependencies: {},
          }),
        ),
      )
      .then(readCompileFrontendServiceResponse);
  // Load the bundler first, so the build below would finish well inside the wait if admitted.
  await buildFrontend();
  const held = await holdTypeChecks(1);
  let frontendSettled = false;
  const frontend = buildFrontend().finally(() => {
    frontendSettled = true;
  });
  try {
    await new Promise((resolve) => setTimeout(resolve, 1_000));
    assert(!frontendSettled);
  } finally {
    held.release();
  }
  await held.settled;
  expect((await frontend).files["/main.js"]).toContain("waited");
});

test("named compiler RPC preserves invalid-project errors and unrelated HTTP paths", async () => {
  const request = createCompileWorkerServiceRequest({
    files: { "worker.ts": "export default {};", "package.json": "{}" },
    entryPoint: "worker.ts",
    dependencies: {},
    runtime,
  });
  const response = await server.requestCompiler(new Request("http://compiler/compile", request));
  await expect(readCompileWorkerServiceResponse(response)).rejects.toMatchObject({
    code: "INVALID_INPUT",
  });
  assert(
    (await server.requestCompiler(new Request("http://compiler/private-fetch"))).status === 404,
  );
  // Miniflare resets service-binding sockets; its dispatcher avoids racing Node's pooled fetch.
  const publicResponse = await server.requestBridge(
    new Request(new URL("/compile", server.url), { method: "POST" }),
  );
  assert(publicResponse.status === 404);
});

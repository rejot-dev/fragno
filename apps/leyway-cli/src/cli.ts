#!/usr/bin/env node
import { once } from "node:events";
import { createReadStream, readFileSync } from "node:fs";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { Readable } from "node:stream";
import { fileURLToPath } from "node:url";

import { backofficeErrorMessage } from "@leyway/client/error-message";

import {
  downloadBackofficeFile,
  executeBackofficeBash,
  executeBackofficeCodemode,
  fetchBackofficeDocsPage,
  fetchBackofficeSystemPrompt,
  listBackofficeAvailableScopesForServer,
  listBackofficeDocs,
  openBackofficeAutomationsStream,
  parseBackofficeScope,
  probeBackofficeServer,
  resolveBackofficeAuthFile,
  resolveBackofficeDefaultScopeForServer,
  startBackofficeLogin,
  uploadBackofficeWorkspaceFile,
  waitForBackofficeLogin,
} from "@leyway/client";

import { consumeAutomationOutboxStream } from "./automation-outbox-stream.js";
import { writeBackofficeSystemPrompt } from "./system-prompt-output.js";

const configuredBaseUrl = process.env["LEYWAY_URL"]?.replace(/\/$/, "") ?? null;
const packageJsonPath = new URL("../package.json", import.meta.url);
const cliVersion = JSON.parse(readFileSync(fileURLToPath(packageJsonPath), "utf8")).version;

function usage(exitCode = 1): never {
  const output = exitCode === 0 ? console.log : console.error;
  output(`Leyway CLI

Connect to Leyway and run authenticated codemode operations.

Usage:
  leyway <command> [options]

Commands:
  login                  Reuse stored authentication or sign in through the browser
  scopes                 Print scopes available to the authenticated user
  probe                  Print the selected Leyway server URL
  doctor                 Verify authentication, SYSTEM.md, and read-only execution
  system [scope] [file]  Print SYSTEM.md or create an owner-only output file
  listen <scope>         Listen to the scoped Automations NDJSON mutation stream
  exec <scope> <code>    Execute a JavaScript codemode function
  bash <scope> <command> Execute a shell command in the scoped runtime
  upload <scope> <local-file> <workspace-path>
                         Upload a local file into Leyway /workspace
  download <scope> <leyway-path> <local-file>
                         Download a Leyway file locally
  docs                   List the pages of the Leyway docs
  docs <page>            Print a docs page as markdown

Scope syntax:
  system
  org:<organization-slug>
  user:<user-id>
  app:<owner>:<app-id>
  project:<owner>:<project-id>

  An app's <owner> is org:<organization-slug> or user:<user-id>. A project's owner is
  org:<organization-slug> or an app, e.g. project:app:user:<user-id>:<app-id>:<project-id>;
  personal scopes own no projects.

  Organization scopes always use the slug after org:, never the internal organization ID.
  Run 'leyway scopes' to print the exact values available to you.

Login options:
  --open                 Open the browser when device authorization is required
  --force                Ignore stored authentication and request new approval
  --start                Print the approval URL and exit instead of waiting
  --wait                 Wait for approval requested by login --start; rerun
                         it to keep waiting after an interruption

Listen options:
  --after-versionstamp VALUE
                         Resume after an Automations stream versionstamp

Exec and bash options:
  -                      Read the code or command from stdin instead of an argument
  --file PATH            Read the code or command from a file
  --timeout MS           Abort after MS milliseconds
  --dependencies JSON    exec only: npm packages to install, e.g. '{"zod":"4.1.0"}'
  --cwd PATH             bash only: working directory

  exec prints the function's return value, strings verbatim, and its logs to stderr.
  bash prints the combined output and exits with the command's exit code.

Docs options:
  --lang LANG            The docs' language: en (default) or nl

  The docs are public: they need no sign-in.

Global options:
  --base-url URL         Select a Leyway server instead of auto-discovery
  -h, --help             Show this help
  -v, --version          Show the CLI version

Examples:
  leyway login --open
  leyway login --start && leyway login --wait
  leyway scopes
  leyway doctor
  leyway system org:acme ./SYSTEM.md
  leyway listen org:acme
  leyway exec org:acme 'async () => await state.readdir({ path: "/" })'
  leyway bash org:acme --cwd /workspace 'find . -maxdepth 2'
  leyway upload org:acme ./report.pdf /workspace/reports/report.pdf
  leyway download org:acme /workspace/reports/report.pdf ./report.pdf
  leyway docs
  leyway docs mcp --lang nl

Environment:
  LEYWAY_URL              Default Leyway server URL
  LEYWAY_AUTH_FILE        Override the credential file location
  LEYWAY_OPEN_BROWSER     Open the browser during login when set to 1
`);
  process.exit(exitCode);
}

async function readStdin(): Promise<string> {
  let input = "";
  process.stdin.setEncoding("utf8");
  for await (const chunk of process.stdin) {
    input += chunk;
  }
  return input;
}

function getFlag(
  args: string[],
  name: string,
  fallback: string | null | undefined,
): string | null | undefined {
  const index = args.indexOf(name);
  if (index === -1) {
    return fallback;
  }
  const value = args[index + 1];
  if (!value || value.startsWith("--")) {
    usage();
  }
  args.splice(index, 2);
  return value;
}

function takeFlag(args: string[], name: string): boolean {
  const index = args.indexOf(name);
  if (index === -1) {
    return false;
  }
  args.splice(index, 1);
  return true;
}

function parsePositiveInteger(value: string | null | undefined, flag: string): number | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }
  const number = Number(value);
  if (!Number.isInteger(number) || number <= 0) {
    throw new Error(`Invalid ${flag} value: ${value}. Expected a positive integer.`);
  }
  return number;
}

function parseDependencies(value: string | null | undefined): Record<string, string> | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch (error) {
    throw new Error(`Invalid --dependencies JSON: ${backofficeErrorMessage(error)}`, {
      cause: error,
    });
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Invalid --dependencies value. Expected a JSON object of package versions.");
  }
  const dependencies = parsed as Record<string, unknown>;
  if (Object.values(dependencies).some((version) => typeof version !== "string" || !version)) {
    throw new Error("Invalid --dependencies value. Every package version must be a string.");
  }
  return dependencies as Record<string, string>;
}

async function resolveCliBaseUrl(requestedBaseUrl: string | null | undefined): Promise<string> {
  return await probeBackofficeServer({ print: false, baseUrl: requestedBaseUrl ?? null });
}

async function login(args: string[]): Promise<void> {
  const openFlag = takeFlag(args, "--open");
  const openBrowser = openFlag || process.env["LEYWAY_OPEN_BROWSER"] === "1";
  const forceLogin = takeFlag(args, "--force");
  const startOnly = takeFlag(args, "--start");
  const waitOnly = takeFlag(args, "--wait");
  const requestedBaseUrl = getFlag(args, "--base-url", configuredBaseUrl);
  if (args.length > 0 || (waitOnly && (startOnly || openFlag || forceLogin))) {
    usage();
  }
  const baseUrl = await resolveCliBaseUrl(requestedBaseUrl);

  if (!waitOnly) {
    const started = await startBackofficeLogin({ baseUrl, openBrowser, forceLogin });
    if (started.kind === "stored") {
      printLoginSummary(
        started.summary,
        `Reused OAuth credential state from ${resolveBackofficeAuthFile()}`,
      );
      return;
    }
    console.log(`Open ${started.authorization.verificationUrl}`);
    console.log(`Enter code: ${started.authorization.userCode}`);
    if (startOnly) {
      console.log(`Then run leyway login --wait --base-url ${baseUrl} to finish signing in.`);
      return;
    }
  }

  console.log("Waiting for approval…");
  const summary = await waitForBackofficeLogin({ baseUrl });
  printLoginSummary(summary, `Stored OAuth credential state in ${resolveBackofficeAuthFile()}`);
}

function printLoginSummary(
  summary: Awaited<ReturnType<typeof waitForBackofficeLogin>>,
  credentialMessage: string,
): void {
  console.log(`Authenticated as ${summary.user.email}`);
  console.error(credentialMessage);
  console.log(JSON.stringify(summary, null, 2));
}

async function printAvailableScopes(args: string[]): Promise<void> {
  const requestedBaseUrl = getFlag(args, "--base-url", configuredBaseUrl);
  if (args.length > 0) {
    usage();
  }

  const baseUrl = await resolveCliBaseUrl(requestedBaseUrl);
  const scopes = await listBackofficeAvailableScopesForServer({ baseUrl });
  const argumentWidth = Math.max(...scopes.map((scope) => scope.argument.length));

  console.log("Available Leyway scopes:");
  for (const scope of scopes) {
    const defaultLabel = scope.isDefault ? " (default)" : "";
    console.log(`  ${scope.argument.padEnd(argumentWidth)}  ${scope.label}${defaultLabel}`);
  }
  console.log("\nOrganization scopes use slugs after org:, never internal organization IDs.");
  console.log("Project scope syntax: project:<owner>:<project-id>, e.g. project:org:acme:website");
}

async function doctor(args: string[]): Promise<void> {
  const requestedBaseUrl = getFlag(args, "--base-url", configuredBaseUrl);
  if (args.length > 0) {
    usage();
  }
  const baseUrl = await resolveCliBaseUrl(requestedBaseUrl);
  const scope = await resolveBackofficeDefaultScopeForServer({ baseUrl });
  const systemPrompt = await fetchBackofficeSystemPrompt({ baseUrl, scope });
  const result = await executeBackofficeCodemode({
    baseUrl,
    scope,
    code: 'async () => ({ rootEntries: await state.readdir({ path: "/" }) })',
  });
  console.log(
    JSON.stringify({ ok: true, baseUrl, systemPrompt: systemPrompt.length > 0, result }, null, 2),
  );
}

async function fetchSystem(args: string[]): Promise<void> {
  const requestedBaseUrl = getFlag(args, "--base-url", configuredBaseUrl);
  const scopeArg = args.shift();
  const outputFile = args.shift() ?? null;
  if (args.length > 0) {
    usage();
  }
  const baseUrl = await resolveCliBaseUrl(requestedBaseUrl);
  const systemPrompt = await fetchBackofficeSystemPrompt({
    baseUrl,
    ...(scopeArg ? { scope: parseBackofficeScope(scopeArg) } : {}),
  });
  const destination = await writeBackofficeSystemPrompt({
    systemPrompt,
    outputFile,
    writeStdout(content) {
      process.stdout.write(content);
    },
  });
  if (destination.kind === "file") {
    console.log(destination.outputFile);
  }
}

async function writeAutomationStreamLine(line: string): Promise<void> {
  if (!process.stdout.write(`${line}\n`)) {
    await once(process.stdout, "drain");
  }
}

async function waitForAutomationStreamReconnect(signal: AbortSignal): Promise<void> {
  if (signal.aborted) {
    return;
  }

  await new Promise<void>((resolve) => {
    const timeout = setTimeout(finish, 1_000);
    function finish() {
      clearTimeout(timeout);
      signal.removeEventListener("abort", finish);
      resolve();
    }
    signal.addEventListener("abort", finish, { once: true });
  });
}

async function listenToAutomations(args: string[]): Promise<void> {
  const requestedBaseUrl = getFlag(args, "--base-url", configuredBaseUrl);
  let afterVersionstamp = getFlag(args, "--after-versionstamp", undefined) ?? undefined;
  const scopeArg = args.shift();
  if (!scopeArg || args.length > 0) {
    usage();
  }

  const baseUrl = await resolveCliBaseUrl(requestedBaseUrl);
  const scope = parseBackofficeScope(scopeArg);
  const abortController = new AbortController();
  let hasOpenedStream = false;
  const stopListening = () => {
    abortController.abort();
  };
  process.once("SIGINT", stopListening);
  process.once("SIGTERM", stopListening);

  try {
    while (!abortController.signal.aborted) {
      try {
        const stream = await openBackofficeAutomationsStream({
          baseUrl,
          scope,
          afterVersionstamp,
          signal: abortController.signal,
        });
        hasOpenedStream = true;
        await consumeAutomationOutboxStream(stream, abortController.signal, async (entry) => {
          await writeAutomationStreamLine(JSON.stringify(entry));
          afterVersionstamp = entry.versionstamp;
        });
        continue;
      } catch (error) {
        if (abortController.signal.aborted) {
          return;
        }
        if (!hasOpenedStream) {
          throw error;
        }
        console.error(
          `Automations stream disconnected: ${backofficeErrorMessage(error)} Retrying…`,
        );
      }

      await waitForAutomationStreamReconnect(abortController.signal);
    }
  } finally {
    process.removeListener("SIGINT", stopListening);
    process.removeListener("SIGTERM", stopListening);
  }
}

async function execCodemode(args: string[]): Promise<void> {
  const requestedBaseUrl = getFlag(args, "--base-url", configuredBaseUrl);
  const timeout = parsePositiveInteger(getFlag(args, "--timeout", undefined), "--timeout");
  const dependencies = parseDependencies(getFlag(args, "--dependencies", undefined));
  const file = getFlag(args, "--file", undefined);
  const scopeArg = args.shift();
  const codeArg = args.shift();
  if (!scopeArg || args.length > 0) {
    usage();
  }
  const code = file ? await readFile(file, "utf8") : codeArg === "-" ? await readStdin() : codeArg;
  if (!code) {
    usage();
  }
  const baseUrl = await resolveCliBaseUrl(requestedBaseUrl);
  const response = (await executeBackofficeCodemode({
    baseUrl,
    scope: parseBackofficeScope(scopeArg),
    code,
    ...(dependencies ? { dependencies } : {}),
    ...(timeout ? { timeout } : {}),
  })) as { result?: unknown; logs: Array<{ channel: string; text: string }> };
  for (const { channel, text } of response.logs) {
    console.error(`[${channel}] ${text}`);
  }
  // A defineWorkflow program returns no result; its envelope carries the workflow definition.
  const output = "result" in response ? response.result : response;
  console.log(typeof output === "string" ? output : JSON.stringify(output, null, 2));
}

function backofficeWorkspaceFileKey(path: string): string {
  if (path.startsWith("/") && !path.startsWith("/workspace/")) {
    throw new Error("Workspace path must identify a file inside /workspace.");
  }
  const fileKey = path.replace(/^\/workspace\//, "").replace(/^\/+/, "");
  if (!fileKey || fileKey.split("/").includes("..")) {
    throw new Error("Workspace path must identify a file inside /workspace.");
  }
  return fileKey;
}

async function uploadFile(args: string[]): Promise<void> {
  const requestedBaseUrl = getFlag(args, "--base-url", configuredBaseUrl);
  const scopeArg = args.shift();
  const localFile = args.shift();
  const workspacePath = args.shift();
  if (!scopeArg || !localFile || !workspacePath || args.length > 0) {
    usage();
  }

  const fileKey = backofficeWorkspaceFileKey(workspacePath);
  const sourcePath = resolve(localFile);
  const sourceStat = await stat(sourcePath);
  if (!sourceStat.isFile()) {
    throw new Error(`Local upload source is not a file: ${sourcePath}`);
  }
  const baseUrl = await resolveCliBaseUrl(requestedBaseUrl);
  await uploadBackofficeWorkspaceFile({
    baseUrl,
    scope: parseBackofficeScope(scopeArg),
    fileKey,
    content: Readable.toWeb(createReadStream(sourcePath)) as ReadableStream<Uint8Array>,
    sizeBytes: sourceStat.size,
    contentType: "application/octet-stream",
  });
  console.log(`Uploaded ${sourcePath} to /workspace/${fileKey} (${sourceStat.size} bytes).`);
}

async function downloadFile(args: string[]): Promise<void> {
  const requestedBaseUrl = getFlag(args, "--base-url", configuredBaseUrl);
  const scopeArg = args.shift();
  const backofficePath = args.shift();
  const localFile = args.shift();
  if (!scopeArg || !backofficePath || !localFile || args.length > 0) {
    usage();
  }

  const baseUrl = await resolveCliBaseUrl(requestedBaseUrl);
  const content = await downloadBackofficeFile({
    baseUrl,
    scope: parseBackofficeScope(scopeArg),
    path: backofficePath,
  });
  const destination = resolve(localFile);
  await mkdir(dirname(destination), { recursive: true });
  await writeFile(destination, content);
  console.log(`Downloaded ${backofficePath} to ${destination} (${content.byteLength} bytes).`);
}

async function docs(args: string[]): Promise<void> {
  const requestedBaseUrl = getFlag(args, "--base-url", configuredBaseUrl);
  const language = getFlag(args, "--lang", undefined) ?? "en";
  const page = args.shift();
  if (args.length > 0) {
    usage();
  }
  const baseUrl = await resolveCliBaseUrl(requestedBaseUrl);

  if (page) {
    process.stdout.write(await fetchBackofficeDocsPage({ baseUrl, language, slug: page }));
    return;
  }

  const sections = await listBackofficeDocs({ baseUrl, language });
  const slugWidth = Math.max(
    ...sections.flatMap((section) => section.pages.map(({ slug }) => slug.length)),
  );
  for (const section of sections) {
    console.log(section.title);
    for (const { slug, title, description } of section.pages) {
      console.log(`  ${slug.padEnd(slugWidth)}  ${title} — ${description}`);
    }
  }
  console.log("\nPrint a page as markdown with 'leyway docs <page>'.");
}

async function execBash(args: string[]): Promise<void> {
  const requestedBaseUrl = getFlag(args, "--base-url", configuredBaseUrl);
  const timeout = parsePositiveInteger(getFlag(args, "--timeout", undefined), "--timeout");
  const cwd = getFlag(args, "--cwd", undefined);
  const file = getFlag(args, "--file", undefined);
  const scopeArg = args.shift();
  const commandArg = args.shift();
  if (!scopeArg || args.length > 0) {
    usage();
  }
  const command = file
    ? await readFile(file, "utf8")
    : commandArg === "-"
      ? await readStdin()
      : commandArg;
  if (!command) {
    usage();
  }
  const baseUrl = await resolveCliBaseUrl(requestedBaseUrl);
  const result = (await executeBackofficeBash({
    baseUrl,
    scope: parseBackofficeScope(scopeArg),
    command,
    ...(cwd ? { cwd } : {}),
    ...(timeout ? { timeout } : {}),
  })) as { output: string; exitCode: number };
  console.log(result.output);
  process.exitCode = result.exitCode;
}

export async function runLeywayCli(argv = process.argv.slice(2)): Promise<void> {
  const [command, ...args] = argv;
  try {
    if (!command || command === "help" || command === "--help" || command === "-h") {
      usage(0);
    }
    if (command === "--version" || command === "-v") {
      console.log(cliVersion);
    } else if (command === "login") {
      await login(args);
    } else if (command === "scopes") {
      await printAvailableScopes(args);
    } else if (command === "probe") {
      const baseUrl = getFlag(args, "--base-url", configuredBaseUrl);
      if (args.length > 0) {
        usage();
      }
      await probeBackofficeServer({ baseUrl });
    } else if (command === "doctor") {
      await doctor(args);
    } else if (command === "system") {
      await fetchSystem(args);
    } else if (command === "listen") {
      await listenToAutomations(args);
    } else if (command === "exec") {
      await execCodemode(args);
    } else if (command === "bash") {
      await execBash(args);
    } else if (command === "upload") {
      await uploadFile(args);
    } else if (command === "download") {
      await downloadFile(args);
    } else if (command === "docs") {
      await docs(args);
    } else {
      console.error(`Unknown command: ${command}\n`);
      usage();
    }
  } catch (error) {
    console.error(`Leyway CLI error: ${backofficeErrorMessage(error)}`);
    process.exitCode = 1;
  }
}

if (import.meta.main) {
  await runLeywayCli();
}

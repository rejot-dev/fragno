import type { ToolProvider } from "@fragno-dev/codemode/runtime-api";
import { backofficeApiV0 } from "@leyway/api/v0";
import type { ActionHints } from "@leyway/api/v0/shared/action-hints";
import { UNALLOCATED } from "@leyway/api/v0/shared/allocation";
import type { BackofficePermissionRequirement } from "@leyway/api/v0/shared/permissions";
import type { BackofficeContextScope } from "@leyway/api/v0/shared/scope";
import type { Command } from "just-bash";
import { z } from "zod";

import { unrestrictedBackofficeAuthorityResolver } from "@/backoffice-runtime/authority-resolver";
import type { BackofficeExecutionContext } from "@/backoffice-runtime/context";
import {
  BackofficeForbiddenError,
  BackofficeKernel,
  isBackofficeConnectionResource,
  isBackofficeForbiddenError,
  noopBackofficeKernelObserver,
  type BackofficeForbiddenErrorDetails,
} from "@/backoffice-runtime/kernel";
import type { BackofficeRootOwnerResolver } from "@/backoffice-runtime/resolved-scope";
import { AUTOMATION_SYSTEM_INITIATOR } from "@/fragno/automation/actors";
import type { BackofficeCapabilityId } from "@/fragno/backoffice-capabilities/backoffice-capabilities";
import type {
  AutomationCommandExecutionResult,
  AutomationCommandHelp,
  AutomationCommandOutputOptions,
  BashAutomationCommandResult,
} from "@/fragno/runtime-tools/automation-types";
import {
  buildCommandHelp,
  ensureTrailingNewline,
  formatCommandStdout,
  hasHelpOption,
  normalizeExecutionResult,
  parseCliTokens,
  readOutputOptions,
  type ParsedCliTokens,
} from "@/fragno/runtime-tools/bash-cli";

import { BackofficeToolUnavailableError } from "./runtime-errors";

export type BackofficeToolContext<
  TRuntimes extends Record<string, unknown> = Record<string, unknown>,
> = {
  runtimes: TRuntimes;
  execution: BackofficeExecutionContext;
  kernel: BackofficeKernel;
  createScopedContext(scope: BackofficeContextScope): BackofficeToolContext<TRuntimes>;
  /** Finds where an organization or user that a caller named by ID keeps its objects. */
  resolveRootOwner: BackofficeRootOwnerResolver;
};

export const createTrustedSystemBackofficeToolContext = <
  TRuntimes extends Record<string, unknown> = Record<string, unknown>,
>({
  runtimes,
}: {
  runtimes: TRuntimes;
}): BackofficeToolContext<TRuntimes> => {
  const kernel = new BackofficeKernel({
    authorityResolver: unrestrictedBackofficeAuthorityResolver,
    kernelObserver: noopBackofficeKernelObserver,
  });
  const createContext = (scope: BackofficeContextScope): BackofficeToolContext<TRuntimes> => ({
    runtimes,
    execution: {
      kind: "deferred",
      scopeRestriction: null,
      scope,
      allocation: UNALLOCATED,
      actors: {
        initiator: AUTOMATION_SYSTEM_INITIATOR,
        principal: null,
        delegation: [],
      },
    },
    kernel,
    createScopedContext: createContext,
    resolveRootOwner: async () => {
      throw new Error("Trusted system tool contexts do not reach organizations or users by ID.");
    },
  });
  return createContext({ kind: "system" });
};

export type BackofficeBashShellContext = {
  cwd: string;
  fs: {
    resolvePath(cwd: string, path: string): string;
    readFileBuffer?(path: string): Promise<ArrayBuffer | Uint8Array> | ArrayBuffer | Uint8Array;
    writeFile(path: string, content: string | Uint8Array): Promise<void> | void;
  };
};

export type BackofficeRuntimeToolBashAdapter<
  TInputSchema extends z.ZodType = z.ZodType,
  TOutputSchema extends z.ZodType = z.ZodType,
  TContext extends BackofficeToolContext = BackofficeToolContext,
  TBashInput = z.input<TInputSchema>,
> = {
  command: string;
  help: AutomationCommandHelp;
  parse: (args: string[]) => TBashInput;
  outputOptions?(args: string[], parsed: ParsedCliTokens): AutomationCommandOutputOptions;
  format?(
    output: z.output<TOutputSchema>,
    options: AutomationCommandOutputOptions,
  ): AutomationCommandExecutionResult;
  execute?(options: {
    input: TBashInput;
    args: string[];
    context: TContext;
    commandOutput: AutomationCommandOutputOptions;
    shell: BackofficeBashShellContext;
  }): unknown;
};

export type BackofficeRuntimeToolAdapters<
  TInputSchema extends z.ZodType = z.ZodType,
  TOutputSchema extends z.ZodType = z.ZodType,
  TContext extends BackofficeToolContext = BackofficeToolContext,
  TBashInput = z.input<TInputSchema>,
> = {
  bash?: BackofficeRuntimeToolBashAdapter<TInputSchema, TOutputSchema, TContext, TBashInput>;
};

export type BackofficeRuntimeToolReferenceHints = {
  codemode?: {
    description?: string;
    inputTypeName?: string;
    outputTypeName?: string;
  };
  workflow?: {
    summary?: string;
    description?: string;
  };
};

/**
 * How a person reads one call of a tool in an agent's activity, such as "Save file" and the path
 * it saved. The label is imperative, so it reads the same while the call runs, after it succeeds,
 * and after it fails.
 */
type BackofficeRuntimeToolActivity<TInput> = {
  label: string;
  /** The one input value worth showing beside the label; never content, bodies, or credentials. */
  target(input: TInput): string | null;
};

export type BackofficeRuntimeTool<
  TInputSchema extends z.ZodType = z.ZodType,
  TOutputSchema extends z.ZodType = z.ZodType,
  TContext extends BackofficeToolContext = BackofficeToolContext,
  TBashInput = z.input<TInputSchema>,
> = {
  id: string;
  namespace: string;
  name: string;
  capabilityId?: BackofficeCapabilityId;
  description: string;
  hints: ActionHints;
  activity: BackofficeRuntimeToolActivity<z.output<TInputSchema>>;
  /** Every listed permission is required in the execution's scope. */
  requiredPermissions: readonly BackofficePermissionRequirement[];
  /** What the call acts on, in the scope it runs in; the kernel checks permissions against it. */
  getResource?(input: z.output<TInputSchema>, scope: BackofficeContextScope): unknown;
  inputSchema: TInputSchema;
  outputSchema: TOutputSchema;
  /** Secret-bearing output is returned to the caller but omitted from tool-call records. */
  resultLogging: "summary" | "redacted";
  /**
   * Whether a site's Worker may call it, as whoever built the site. A site serves what it reads to
   * everyone who opens it, so a tool is callable only when its results may be shown that way.
   */
  callableFromSites: boolean;
  /** Returns the output schema's input; callers receive it parsed, e.g. with dates as ISO strings. */
  execute(input: z.output<TInputSchema>, context: TContext): Promise<z.input<TOutputSchema>>;
  adapters?: BackofficeRuntimeToolAdapters<TInputSchema, TOutputSchema, TContext, TBashInput>;
  reference?: BackofficeRuntimeToolReferenceHints;
};

export type AnyBackofficeRuntimeTool = BackofficeRuntimeTool;

export type BackofficeRuntimeToolFamily = {
  namespace: string;
  tools: readonly AnyBackofficeRuntimeTool[];
  hidden?: boolean;
  isAvailable?: (context: BackofficeToolContext) => boolean;
};

type BackofficeApiOperations = typeof backofficeApiV0.operations;

/**
 * Tools that are API operations take their id, description, permissions, and schemas from the
 * current API version, so Bash, Codemode, and HTTP callers share one contract.
 */
export function backofficeApiOperationToolFields<TId extends keyof BackofficeApiOperations>(
  id: TId,
): {
  id: TId;
  description: string;
  hints: ActionHints;
  requiredPermissions: BackofficeApiOperations[TId]["permissions"];
  inputSchema: BackofficeApiOperations[TId]["input"];
  outputSchema: BackofficeApiOperations[TId]["output"];
} {
  const { description, hints, permissions, input, output } = backofficeApiV0.operations[id];
  return {
    id,
    description,
    hints,
    requiredPermissions: permissions,
    inputSchema: input,
    outputSchema: output,
  };
}

/** Bytes, which Codemode passes as `Uint8Array`s where the HTTP API passes base64. */
export const codemodeBytesSchema = z
  .custom<Uint8Array>(
    // A sandbox may hand over a Uint8Array of its own realm, which fails `instanceof Uint8Array`.
    (value) => Object.prototype.toString.call(value) === "[object Uint8Array]",
    "Expected Uint8Array",
  )
  .meta({ codemodeType: "Uint8Array" });

export function defineBackofficeRuntimeTool<
  TInputSchema extends z.ZodType,
  TOutputSchema extends z.ZodType,
  TContext extends BackofficeToolContext = BackofficeToolContext,
  TBashInput = z.input<TInputSchema>,
>(
  tool: Omit<
    BackofficeRuntimeTool<TInputSchema, TOutputSchema, TContext, TBashInput>,
    "resultLogging" | "callableFromSites"
  > & { callableFromSites?: boolean },
  resultLogging: "summary" | "redacted" = "summary",
): BackofficeRuntimeTool<TInputSchema, TOutputSchema, TContext, TBashInput> {
  return { ...tool, callableFromSites: tool.callableFromSites ?? false, resultLogging };
}

export const defineBackofficeRuntimeToolFamily = <
  TContext extends BackofficeToolContext = BackofficeToolContext,
>({
  namespace,
  tools,
  hidden,
  isAvailable,
}: {
  namespace: string;
  tools: readonly BackofficeRuntimeTool<z.ZodType, z.ZodType, TContext, unknown>[];
  hidden?: boolean;
  isAvailable?: (context: TContext) => boolean;
}): BackofficeRuntimeToolFamily => {
  return {
    namespace,
    tools: tools,
    ...(hidden ? { hidden } : {}),
    ...(isAvailable
      ? { isAvailable: (context: BackofficeToolContext) => isAvailable(context as TContext) }
      : {}),
  };
};

export const getAvailableRuntimeTools = ({
  families,
  context,
}: {
  families: readonly BackofficeRuntimeToolFamily[];
  context: BackofficeToolContext;
}): AnyBackofficeRuntimeTool[] => {
  return families.flatMap((family) => {
    if (family.isAvailable && !family.isAvailable(context)) {
      return [];
    }
    return [...family.tools];
  });
};

type CodemodeToolDescriptor = {
  description?: string;
  inputSchema: z.ZodType;
  inputMode: "none" | "value";
  outputSchema: z.ZodType;
  execute: (input: unknown) => Promise<unknown>;
};

function runtimeToolInputMode(schema: z.ZodType): CodemodeToolDescriptor["inputMode"] {
  return schema._zod.def.type === "void" ? "none" : "value";
}

function runtimeToolAuthorizationError(
  tool: AnyBackofficeRuntimeTool,
  operation: BackofficePermissionRequirement,
  cause: BackofficeForbiddenErrorDetails,
): BackofficeForbiddenError {
  return new BackofficeForbiddenError(
    [
      `Permission denied for ${tool.namespace}.${tool.name}.`,
      `Action: ${tool.description}`,
      `Required permission: ${operation.namespace}.${operation.permission}.`,
      `Reason: ${cause.message}`,
    ].join("\n"),
    cause.reason,
  );
}

const authorizeBackofficeRuntimeTool = async (
  tool: AnyBackofficeRuntimeTool,
  parsedInput: unknown,
  context: BackofficeToolContext,
) => {
  const resource = tool.getResource?.(parsedInput, context.execution.scope) ?? {
    kind: "runtime-tool",
    toolId: tool.id,
  };
  // A route may grant integrations.execute on named connections only, which a call can only be
  // held to when it names the one it executes on.
  if (
    tool.requiredPermissions.some(
      ({ namespace, permission }) => namespace === "integrations" && permission === "execute",
    ) &&
    !isBackofficeConnectionResource(resource)
  ) {
    throw new Error(
      `Runtime tool ${tool.namespace}.${tool.name} requires integrations.execute without naming its connection.`,
    );
  }

  // A tool that requires no permission is still held to the execution's scope ceiling.
  if (tool.requiredPermissions.length === 0) {
    await context.kernel.assertAuthorizedAll({ execution: context.execution, requirements: [] });
    return;
  }

  // TODO: Express this ordered authorization chain without triggering async-await-in-loop.
  for (const operation of tool.requiredPermissions) {
    try {
      await context.kernel.assertAuthorized({
        execution: context.execution,
        operation,
        resource,
      });
    } catch (error) {
      if (isBackofficeForbiddenError(error)) {
        throw runtimeToolAuthorizationError(tool, operation, error);
      }
      throw error;
    }
  }
};

/** Authorizes each invocation and returns the output established by the selected tool's schema. */
export async function executeBackofficeRuntimeTool<TTool extends AnyBackofficeRuntimeTool>(
  tool: TTool,
  input: unknown,
  context: BackofficeToolContext,
): Promise<z.output<TTool["outputSchema"]>> {
  const parsedInput = tool.inputSchema.parse(input);
  await authorizeBackofficeRuntimeTool(tool, parsedInput, context);
  const output = await tool.execute(parsedInput, context);
  return tool.outputSchema.parse(output) as z.output<TTool["outputSchema"]>;
}

export const createBackofficeCodemodeProviders = ({
  families,
  context,
}: {
  families: readonly BackofficeRuntimeToolFamily[];
  context: BackofficeToolContext;
}): ToolProvider[] => {
  const grouped = new Map<string, Record<string, CodemodeToolDescriptor>>();

  for (const family of families) {
    for (const tool of family.tools) {
      const providerTools = grouped.get(tool.namespace) ?? {};
      grouped.set(tool.namespace, providerTools);
      providerTools[tool.name] = {
        description: tool.description,
        inputSchema: tool.inputSchema,
        inputMode: runtimeToolInputMode(tool.inputSchema),
        outputSchema: tool.outputSchema,
        execute: async (input) => {
          if (family.isAvailable && !family.isAvailable(context)) {
            throw new BackofficeToolUnavailableError(
              `${tool.namespace}.${tool.name}`,
              context.execution.scope,
              tool.description,
            );
          }
          return await executeBackofficeRuntimeTool(tool, input, context);
        },
      };
    }
  }

  return [...grouped].map(([name, providerTools]) => ({ name, tools: providerTools }));
};

export const createBackofficeBashCommands = ({
  tools,
  context,
  commandCallsResult,
}: {
  tools: readonly AnyBackofficeRuntimeTool[];
  context: BackofficeToolContext;
  commandCallsResult: BashAutomationCommandResult[];
}): Command[] =>
  tools.flatMap((tool) => {
    const bash = tool.adapters?.bash;
    if (!bash) {
      return [];
    }

    return {
      name: bash.command,
      async execute(args, shell) {
        const parsed = parseCliTokens(args);

        if (hasHelpOption(parsed)) {
          const output = buildCommandHelp({
            name: bash.command,
            help: bash.help,
            parse: (rawArgs) => ({
              name: bash.command,
              args: bash.parse(rawArgs),
              output: readOutputOptions(parseCliTokens(rawArgs)),
              rawArgs,
            }),
          });

          commandCallsResult.push({
            command: bash.command,
            output: output.replace(/\n$/, ""),
            exitCode: 0,
          });

          return { stdout: output, stderr: "", exitCode: 0 };
        }

        try {
          const input = bash.parse(args);
          const commandOutput = bash.outputOptions
            ? bash.outputOptions(args, parsed)
            : readOutputOptions(parsed);
          let rawResult: unknown;
          if (bash.execute) {
            await authorizeBackofficeRuntimeTool(tool, tool.inputSchema.parse(input), context);
            rawResult = await bash.execute({
              input,
              args,
              context,
              commandOutput,
              shell: shell,
            });
          } else if (bash.format) {
            rawResult = bash.format(
              await executeBackofficeRuntimeTool(tool, input, context),
              commandOutput,
            );
          } else {
            rawResult = { data: await executeBackofficeRuntimeTool(tool, input, context) };
          }
          const result = normalizeExecutionResult(rawResult);
          const stdout = formatCommandStdout(commandOutput, result);
          const stderr = typeof result.stderr === "string" ? result.stderr : "";
          const exitCode = typeof result.exitCode === "number" ? result.exitCode : 0;

          commandCallsResult.push({
            command: bash.command,
            output:
              tool.resultLogging === "redacted"
                ? "[redacted]"
                : result.stdoutEncoding === "binary"
                  ? "<binary>"
                  : stdout.replace(/\n$/, ""),
            exitCode,
          });

          return {
            stdout,
            stderr,
            exitCode,
            ...(result.stdoutEncoding ? { stdoutEncoding: result.stdoutEncoding } : {}),
          };
        } catch (error) {
          commandCallsResult.push({ command: bash.command, output: "", exitCode: 1 });
          return {
            stdout: "",
            stderr: ensureTrailingNewline(error instanceof Error ? error.message : String(error)),
            exitCode: 1,
          };
        }
      },
    };
  });

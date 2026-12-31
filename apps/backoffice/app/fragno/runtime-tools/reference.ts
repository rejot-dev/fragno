import { describeActionHints } from "@leyway/api/v0/shared/action-hints";

import { zodSchemaToTypeScriptRender } from "@/lib/zod/zod-formatter";

import type { AutomationCommandOptionSpec } from "./automation-types";
import {
  createTrustedSystemBackofficeToolContext,
  getAvailableRuntimeTools,
  type AnyBackofficeRuntimeTool,
  type BackofficeRuntimeToolFamily,
  type BackofficeToolContext,
} from "./runtime-tools";

export type RuntimeToolCodemodeReference = {
  providerName: string;
  toolName: string;
  description: string;
  inputTypeName: string;
  outputTypeName: string;
  inputType: string;
  outputType: string;
  inputTypeDeclarations?: string[];
  outputTypeDeclarations?: string[];
};

export type RuntimeToolBashReference = {
  command: string;
  summary: string;
  options: readonly AutomationCommandOptionSpec[];
  examples: readonly string[];
};

export type RuntimeToolReference = {
  id: string;
  namespace: string;
  description: string;
  codemode: RuntimeToolCodemodeReference;
  bash?: RuntimeToolBashReference;
};

export type RuntimeToolFamilyReference = {
  namespace: string;
  tools: RuntimeToolReference[];
};

const pascalCase = (value: string) =>
  value
    .split(/[^a-zA-Z0-9]+|(?=[A-Z])/)
    .filter(Boolean)
    .map((part) => `${part[0]?.toUpperCase() ?? ""}${part.slice(1)}`)
    .join("");

const typeNameFor = (tool: AnyBackofficeRuntimeTool, suffix: "Input" | "Output") => {
  const override =
    suffix === "Input"
      ? tool.reference?.codemode?.inputTypeName
      : tool.reference?.codemode?.outputTypeName;
  return override ?? `${pascalCase(tool.namespace)}${pascalCase(tool.name)}${suffix}`;
};

// Route and workflow grants name these permissions, so agents read the grants a call needs here.
function describeCodemodeTool(tool: AnyBackofficeRuntimeTool) {
  const description = (tool.reference?.codemode?.description ?? tool.description).trimEnd();
  const hints = describeActionHints(tool.hints);
  const remarks = hints === null ? "" : `\n@remarks ${hints}.`;
  if (tool.requiredPermissions.length === 0) {
    return `${description}${remarks}`;
  }
  const permissions = tool.requiredPermissions
    .map(({ namespace, permission }) => `\`${namespace}.${permission}\``)
    .join(" and ");
  return `${description}\nRequires ${permissions}.${remarks}`;
}

export const toRuntimeToolReference = (tool: AnyBackofficeRuntimeTool): RuntimeToolReference => {
  const inputTypeName = typeNameFor(tool, "Input");
  const outputTypeName = typeNameFor(tool, "Output");
  const inputType = zodSchemaToTypeScriptRender(tool.inputSchema, "input", {
    rootTypeName: inputTypeName,
  });
  const outputType = zodSchemaToTypeScriptRender(tool.outputSchema, "output", {
    rootTypeName: outputTypeName,
  });
  const bash = tool.adapters?.bash;

  return {
    id: tool.id,
    namespace: tool.namespace,
    description: tool.description,
    codemode: {
      providerName: tool.namespace,
      toolName: tool.name,
      description: describeCodemodeTool(tool),
      inputTypeName,
      outputTypeName,
      inputType: inputType.type,
      outputType: outputType.type,
      inputTypeDeclarations: inputType.declarations,
      outputTypeDeclarations: outputType.declarations,
    },
    ...(bash
      ? {
          bash: {
            command: bash.command,
            summary: bash.help.summary,
            options: bash.help.options,
            examples: bash.help.examples ?? [],
          },
        }
      : {}),
  };
};

export const createRuntimeToolReferenceContext = (): BackofficeToolContext =>
  createTrustedSystemBackofficeToolContext({
    runtimes: new Proxy<Record<string, unknown>>(
      {},
      {
        get: () => ({}),
        has: () => true,
      },
    ),
  });

export const createRuntimeToolFamilyReference = ({
  family,
  context,
}: {
  family: BackofficeRuntimeToolFamily;
  context?: BackofficeToolContext;
}): RuntimeToolFamilyReference => {
  const tools =
    family.isAvailable && context && !family.isAvailable(context) ? [] : [...family.tools];
  return {
    namespace: family.namespace,
    tools: tools.map(toRuntimeToolReference),
  };
};

export const createRuntimeToolReferences = ({
  families,
  context,
}: {
  families: readonly BackofficeRuntimeToolFamily[];
  context?: BackofficeToolContext;
}): RuntimeToolReference[] => {
  const tools = context
    ? getAvailableRuntimeTools({ families, context })
    : families.flatMap((family) => [...family.tools]);
  return tools.map(toRuntimeToolReference);
};

const sanitizeComment = (value: string) => value.replace(/\*\//g, "*\\/").trim();

const renderJSDoc = (value: string, spaces = 0) => {
  const prefix = " ".repeat(spaces);
  const lines = sanitizeComment(value).split("\n").filter(Boolean);
  if (!lines.length) {
    return "";
  }
  if (lines.length === 1) {
    return `${prefix}/** ${lines[0]} */`;
  }
  return [`${prefix}/**`, ...lines.map((line) => `${prefix} * ${line}`), `${prefix} */`].join("\n");
};

const INLINE_CODEMODE_TYPES = new Set([
  "boolean",
  "never",
  "null",
  "number",
  "string",
  "undefined",
  "unknown",
  "void",
]);

const shouldInlineCodemodeType = (type: string): boolean => INLINE_CODEMODE_TYPES.has(type.trim());

export const renderCodemodeProviderNamespaceTypes = ({
  namespace,
  summary,
  references,
}: {
  namespace: string;
  summary: string;
  references: readonly RuntimeToolReference[];
}) => {
  const sharedTypeDeclarations = [
    ...new Set(
      references.flatMap((reference) => [
        ...(reference.codemode.inputTypeDeclarations ?? []),
        ...(reference.codemode.outputTypeDeclarations ?? []),
      ]),
    ),
  ];
  const typeDeclarations = [
    ...sharedTypeDeclarations,
    ...references.flatMap((reference) => {
      const { inputTypeName, outputTypeName, inputType, outputType } = reference.codemode;
      return [
        ...(shouldInlineCodemodeType(inputType) ? [] : [`type ${inputTypeName} = ${inputType};`]),
        ...(shouldInlineCodemodeType(outputType)
          ? []
          : [`type ${outputTypeName} = ${outputType};`]),
      ];
    }),
  ];

  const methods = references.map((reference) => {
    const { toolName, description, inputTypeName, outputTypeName, inputType, outputType } =
      reference.codemode;
    const renderedInputType = shouldInlineCodemodeType(inputType) ? inputType : inputTypeName;
    const renderedOutputType = shouldInlineCodemodeType(outputType) ? outputType : outputTypeName;
    const signature =
      inputType.trim() === "void"
        ? `  ${toolName}(): Promise<${renderedOutputType}>;`
        : `  ${toolName}(input: ${renderedInputType}): Promise<${renderedOutputType}>;`;
    return [renderJSDoc(description, 2), signature].filter(Boolean).join("\n");
  });

  const providerTypeName = `${pascalCase(namespace)}CodemodeProvider`;

  return [
    `// ${summary}`,
    `type ${providerTypeName} = {`,
    ...methods,
    `};`,
    `declare const ${namespace}: ${providerTypeName};`,
    "",
    ...typeDeclarations,
  ].join("\n");
};

/**
 * The only tools `context.system()` reaches: an administrator's agent asks the system scope's
 * agents for administrative work, and reads their answer once notified, so it never holds the
 * system scope's own tools.
 */
export const CODEMODE_SYSTEM_HANDLE_TOOLS = {
  namespace: "pi",
  names: ["submitPrompt", "getPrompt"],
} as const;

export const renderCodemodeScopedContextTypes = (namespaces: readonly string[]) => {
  const scopedProviderEntries = namespaces.map(
    (namespace) => `  ${namespace}: ${pascalCase(namespace)}CodemodeProvider;`,
  );
  const systemHandle = namespaces.includes(CODEMODE_SYSTEM_HANDLE_TOOLS.namespace);
  const systemProvider = `${pascalCase(CODEMODE_SYSTEM_HANDLE_TOOLS.namespace)}CodemodeProvider`;
  const systemTools = CODEMODE_SYSTEM_HANDLE_TOOLS.names.map((name) => `"${name}"`).join(" | ");

  return [
    "// Scoped context handles target a selected Backoffice context.",
    'type BackofficeCodemodeRootOwner = { kind: "org"; orgId: string } | { kind: "user"; userId: string };',
    'type BackofficeCodemodeAppScope = { kind: "app"; owner: BackofficeCodemodeRootOwner; appId: string };',
    "type BackofficeCodemodeScope =",
    '  | { kind: "system" }',
    "  | BackofficeCodemodeRootOwner",
    "  | BackofficeCodemodeAppScope",
    '  | { kind: "project"; owner: { kind: "org"; orgId: string } | BackofficeCodemodeAppScope; projectId: string };',
    "interface BackofficeCodemodeScopedProviders {",
    ...scopedProviderEntries,
    "}",
    "/** An app workspace's providers, and the projects it owns. */",
    "interface BackofficeCodemodeAppContext extends BackofficeCodemodeScopedProviders {",
    "  /** Providers bound to a project of this app workspace. */",
    "  project(projectId: string): BackofficeCodemodeScopedProviders;",
    "}",
    "/** A personal scope's providers, and the app workspaces installed in it. */",
    "interface BackofficeCodemodeUserContext extends BackofficeCodemodeScopedProviders {",
    "  /** Providers bound to an app workspace installed in this personal scope. */",
    "  app(appId: string): BackofficeCodemodeAppContext;",
    "}",
    "/** An organization's providers, and the projects and app workspaces it owns. */",
    "interface BackofficeCodemodeOrgContext extends BackofficeCodemodeScopedProviders {",
    "  /** Providers bound to a project of this organization. */",
    "  project(projectId: string): BackofficeCodemodeScopedProviders;",
    "  /** Providers bound to an app workspace installed in this organization. */",
    "  app(appId: string): BackofficeCodemodeAppContext;",
    "}",
    ...(systemHandle
      ? [
          "/** The system scope, for administrators: only its agents, to ask them for administrative work. */",
          "interface BackofficeCodemodeSystemContext {",
          `  ${CODEMODE_SYSTEM_HANDLE_TOOLS.namespace}: Pick<${systemProvider}, ${systemTools}>;`,
          "}",
        ]
      : []),
    "declare const context: {",
    "  /** Return the exact scope governing this codemode execution. */",
    "  getCurrentScope(): Promise<BackofficeCodemodeScope>;",
    "  /** Providers bound to the selected current context. */",
    "  readonly current: BackofficeCodemodeScopedProviders;",
    "  /** Providers bound to an organization context, and its projects and app workspaces. */",
    "  org(orgId: string): BackofficeCodemodeOrgContext;",
    "  /** Providers bound to a user context, and its app workspaces. */",
    "  user(userId: string): BackofficeCodemodeUserContext;",
    "  /** Providers bound to a project of the current organization or app workspace. */",
    "  project(projectId: string): BackofficeCodemodeScopedProviders;",
    ...(systemHandle
      ? [
          "  /** For administrators: the system scope's agents, such as its assistant, which does administrative work. */",
          "  system(): BackofficeCodemodeSystemContext;",
        ]
      : []),
    "};",
  ].join("\n");
};

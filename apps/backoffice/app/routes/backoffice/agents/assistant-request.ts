import {
  backofficeContextScopesEqual,
  type BackofficeContextScope,
  type BackofficeUserContextScope,
} from "@leyway/api/v0/shared/scope";

/**
 * A page's request to the person's assistant. The assistant works in their personal scope and
 * reaches every other scope they can, so a request from another scope's page names that scope, as
 * codemode's context handles reach it, for the assistant to work there.
 */
export function assistantRequest({
  personalScope,
  pageScope,
  pageLabel,
  request,
}: {
  personalScope: BackofficeUserContextScope;
  pageScope: BackofficeContextScope;
  pageLabel: string;
  request: string;
}): string {
  if (backofficeContextScopesEqual(pageScope, personalScope)) {
    return request;
  }
  // System scope has no context handle; the assistant asks the person where to work instead.
  const where =
    pageScope.kind === "system" ? pageLabel : `${pageLabel} (\`${contextHandle(pageScope)}\`)`;
  return `In ${where}:\n\n${request}`;
}

/** The codemode expression for a scope's providers; see `renderCodemodeScopedContextTypes`. */
export function contextHandle(scope: Exclude<BackofficeContextScope, { kind: "system" }>): string {
  switch (scope.kind) {
    case "org":
      return `context.org(${JSON.stringify(scope.orgId)})`;
    case "user":
      return `context.user(${JSON.stringify(scope.userId)})`;
    case "app":
      return `${contextHandle(scope.owner)}.app(${JSON.stringify(scope.appId)})`;
    case "project":
      return `${contextHandle(scope.owner)}.project(${JSON.stringify(scope.projectId)})`;
    default:
      throw new Error("Backoffice scope kind is unsupported.", { cause: scope satisfies never });
  }
}

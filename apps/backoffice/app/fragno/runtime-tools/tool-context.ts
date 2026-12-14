import type { BashHostContext } from "./bash-host";
import type { CoreBackofficeToolContext } from "./tool-families";

export const createBackofficeToolContext = (
  context: BashHostContext,
): CoreBackofficeToolContext => {
  const kernel = context.backofficeKernel;
  const runtimes = {
    state: context.stateBackend,
    fileLinks: context.fileLinks?.runtime,
    shares: context.shares?.runtime,
    blobs: context.blobs?.runtime,
    billing: context.billing?.runtime,
    billingScopeUsage: context.billingScopeUsage?.runtime,
    account: context.account?.runtime,
    admin: context.admin?.runtime,
    org: context.org?.runtime,
    apps: context.apps?.runtime,
    backoffice: context.backoffice?.runtime,
    cloudflare: context.cloudflare?.runtime,
    automations: context.automations?.runtime,
    identity: context.identity?.runtime,
    workflow: context.workflow?.runtime,
    durableHooks: context.durableHooks?.runtime,
    event: context.automation?.runtime ?? context.event?.runtime,
    eventCatalog: context.eventCatalog?.runtime,
    feedback: context.feedback?.runtime,
    integrations: context.integrations?.runtime,
    marketplace: context.marketplace?.runtime,
    packages: context.packages?.runtime,
    otp: context.otp?.runtime,
    pi: context.pi?.runtime,
    projects: context.projects?.runtime,
    reson8: context.reson8?.runtime,
    sandbox: context.sandbox?.runtime,
    javascript: context.javascript?.runtime,
    web: context.web?.runtime,
    models: context.models?.runtime,
    artifacts: context.artifacts?.runtime,
  };

  return {
    execution: context.execution,
    kernel,
    createScopedContext: (scope) =>
      createBackofficeToolContext(context.createBackofficeScopedContext(scope)),
    resolveRootOwner: context.resolveRootOwner,
    runtimes,
  };
};

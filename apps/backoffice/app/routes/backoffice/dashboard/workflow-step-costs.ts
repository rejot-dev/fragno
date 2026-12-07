import { z } from "zod";

import { backofficeRuntimeScopeFromResolvedScope } from "@/backoffice-runtime/resolved-scope";
import { billingPeriodSchema } from "@/fragno/billing";
import { requireScopeSelection } from "@/layouts/backoffice-shell-request.server";

import type { Route } from "./+types/workflow-step-costs";
import { readWorkflowRunCosts, readWorkflowStepCosts } from "./workflow-costs.server";

const RUN_GENERATION = z
  .string()
  .regex(/^\d+$/u)
  .transform((generation) => Number(generation));

/**
 * What a workflow's steps cost: `?file=` alone, across its runs this month; with `run=`, which of
 * the instance's runs it is, `generation=`, and the month that run started in, `since=`, in it.
 */
export async function loader({ request, context }: Route.LoaderArgs) {
  const scope = backofficeRuntimeScopeFromResolvedScope(requireScopeSelection(context));
  const search = new URL(request.url).searchParams;
  const scriptPath = search.get("file");
  if (scriptPath === null) {
    throw new Response("Name the workflow file with `file`.", { status: 400 });
  }
  const instanceId = search.get("run");
  if (instanceId === null) {
    return await readWorkflowStepCosts(context, scope, scriptPath);
  }
  const startedIn = billingPeriodSchema.safeParse(search.get("since"));
  if (!startedIn.success) {
    throw new Response("Name the month the run started in with `since`, as YYYY-MM.", {
      status: 400,
    });
  }
  const runGeneration = RUN_GENERATION.safeParse(search.get("generation"));
  if (!runGeneration.success) {
    throw new Response("Name which run of the instance it is with `generation`.", {
      status: 400,
    });
  }
  return await readWorkflowRunCosts(context, scope, {
    scriptPath,
    instanceId,
    runGeneration: runGeneration.data,
    startedIn: startedIn.data,
  });
}

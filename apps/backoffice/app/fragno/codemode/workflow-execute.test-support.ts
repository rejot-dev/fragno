/** Workflow options whose steps call tools as the run does, for tests not about steps' own tools. */
export function withRunToolsInSteps<TToolContext>(toolContext: TToolContext) {
  return { toolContext, stepToolContext: () => toolContext };
}

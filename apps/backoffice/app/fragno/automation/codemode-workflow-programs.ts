import { createHash } from "node:crypto";

import type { DatabaseServiceContext } from "@fragno-dev/db";

import type {
  InlineCodemodeWorkflowProgram,
  StoredCodemodeWorkflowProgram,
} from "./engine/codemode-invocation";
import type { AutomationInternalHooks } from "./internal-hooks";
import { automationFragmentSchema } from "./schema";

/** Names a program by its modules and dependencies, in whatever order they are listed. */
function programIdOf({ modules, dependencies }: InlineCodemodeWorkflowProgram) {
  const byKey = (map: Record<string, string>) =>
    Object.entries(map).sort(([a], [b]) => (a < b ? -1 : 1));
  return createHash("sha256")
    .update(JSON.stringify({ modules: byKey(modules), dependencies: byKey(dependencies) }))
    .digest("base64url");
}

/** A program, with how its runs name it once it is stored. */
export function nameCodemodeWorkflowProgram(program: InlineCodemodeWorkflowProgram): {
  program: InlineCodemodeWorkflowProgram;
  stored: StoredCodemodeWorkflowProgram;
} {
  return {
    program,
    stored: {
      filename: program.filename,
      workflowName: program.workflowName,
      programId: programIdOf(program),
    },
  };
}

/**
 * Codemode workflow runs keep their program's modules and dependencies in one row per program,
 * named by their hash, rather than each its own copy: a scheduled workflow runs the same program
 * hundreds of times, and every copy would sync to every browser. Rows are never changed, so one
 * stored before a run that then failed to start is harmless; runs read their program again on each
 * tick, and browsers to draw the run.
 *
 * The Automations object stores a run's program where a route starts it and where Marketplace
 * installs a package, before it creates the run, and where the workflows API is asked to, in the
 * transaction creating it. Callers of the API send whole programs; only the object names stored
 * ones.
 */
export function createCodemodeWorkflowProgramServices(
  defineService: <TService>(
    service: TService & ThisType<DatabaseServiceContext<AutomationInternalHooks>>,
  ) => TService,
) {
  return defineService({
    /**
     * Stores the named programs' modules and dependencies, each once and unless stored already,
     * and returns their names, in order.
     */
    storeCodemodeWorkflowPrograms(
      named: readonly ReturnType<typeof nameCodemodeWorkflowProgram>[],
    ) {
      const programIds = [...new Set(named.map(({ stored }) => stored.programId))];
      return this.serviceTx(automationFragmentSchema)
        .retrieve((uow) =>
          uow.find("codemode_workflow_program", (b) =>
            b.whereIndex("primary", (eb) => eb("id", "in", programIds)).select(["id"]),
          ),
        )
        .mutate(({ uow, retrieveResult: [storedRows] }): StoredCodemodeWorkflowProgram[] => {
          const present = new Set(storedRows.map(({ id }) => id.externalId));
          for (const {
            program,
            stored: { programId },
          } of named) {
            if (present.has(programId)) {
              continue;
            }
            present.add(programId);
            // Another run of the program may store it first; the retry finds it stored.
            uow.create(
              "codemode_workflow_program",
              { id: programId, modules: program.modules, dependencies: program.dependencies },
              { retryOnUniqueConflict: () => true },
            );
          }
          return named.map(({ stored }) => stored);
        })
        .build();
    },
    /** The modules and dependencies of a stored program. */
    getCodemodeWorkflowProgram(programId: string) {
      return this.serviceTx(automationFragmentSchema)
        .retrieve((uow) =>
          uow.findFirst("codemode_workflow_program", (b) =>
            b.whereIndex("primary", (eb) => eb("id", "=", programId)),
          ),
        )
        .transformRetrieve(([program]) => {
          if (!program) {
            throw new Error(`Codemode workflow program ${programId} is not stored.`);
          }
          return { modules: program.modules, dependencies: program.dependencies };
        })
        .build();
    },
  });
}

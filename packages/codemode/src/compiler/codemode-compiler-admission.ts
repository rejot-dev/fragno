import { CODEMODE_LIMITS } from "../codemode-limits";

/**
 * How much of the isolate an operation claims. Worker compiles and type checks share it, up to
 * `maxBridgeCompilations`; a frontend build installs a dependency tree in memory, so it runs alone.
 */
type CompilerAdmissionClaim = "shared" | "exclusive";

// Shared by WebSocket activations and private compiler RPC calls in the same Worker isolate.
let activeCompilerOperations = 0;
let exclusiveOperationActive = false;
const waitingCompilerOperations: symbol[] = [];
const ADMISSION_POLL_MS = 25;

/** The isolate already has a full queue of compilations; the caller may try again later. */
export class CodemodeCompilerBusyError extends Error {
  constructor() {
    super("CODEMODE_COMPILER_BUSY");
    this.name = "CodemodeCompilerBusyError";
  }
}

function admits(claim: CompilerAdmissionClaim): boolean {
  return claim === "exclusive"
    ? activeCompilerOperations === 0
    : !exclusiveOperationActive && activeCompilerOperations < CODEMODE_LIMITS.maxBridgeCompilations;
}

function admit(claim: CompilerAdmissionClaim): void {
  activeCompilerOperations += 1;
  exclusiveOperationActive = claim === "exclusive";
}

/**
 * Compilation runs in this isolate's memory, so operations the isolate cannot take yet wait in
 * arrival order, up to a bounded queue. An exclusive waiter at the head holds back later shared
 * operations, so a stream of small compiles never starves a frontend build. Waiters poll on their
 * own timer rather than await a promise another request resolves: workerd cancels a request whose
 * only pending work belongs to another request as hung. An aborted waiter leaves the queue
 * without compiling.
 */
async function acquireCompilerAdmission(
  claim: CompilerAdmissionClaim,
  signal: AbortSignal,
): Promise<void> {
  signal.throwIfAborted();
  if (waitingCompilerOperations.length === 0 && admits(claim)) {
    admit(claim);
    return;
  }
  if (waitingCompilerOperations.length >= CODEMODE_LIMITS.maxQueuedBridgeCompilations) {
    throw new CodemodeCompilerBusyError();
  }
  const ticket = Symbol("compiler admission");
  waitingCompilerOperations.push(ticket);
  try {
    while (waitingCompilerOperations[0] !== ticket || !admits(claim)) {
      await new Promise<void>((resolve) => {
        setTimeout(() => {
          resolve();
        }, ADMISSION_POLL_MS);
      });
      signal.throwIfAborted();
    }
    admit(claim);
  } finally {
    waitingCompilerOperations.splice(waitingCompilerOperations.indexOf(ticket), 1);
  }
}

/** Holds compiler admission until actual settlement, even if the caller disconnects or times out. */
export async function runWithCodemodeCompilerAdmission<T>(
  claim: CompilerAdmissionClaim,
  operation: () => Promise<T>,
  signal: AbortSignal,
): Promise<T> {
  await acquireCompilerAdmission(claim, signal);
  try {
    return await operation();
  } finally {
    activeCompilerOperations -= 1;
    exclusiveOperationActive = false;
  }
}

import { assert, beforeEach, describe, expect, test, vi } from "vitest";

const { enterSpan, setAttribute, setAttributes } = vi.hoisted(() => ({
  setAttribute: vi.fn(),
  setAttributes: vi.fn(),
  enterSpan: vi.fn((_name: string, callback: (span: unknown) => unknown) =>
    callback({ setAttribute: vi.fn() }),
  ),
}));

vi.mock("cloudflare:workers", () => ({ tracing: { enterSpan } }));

import { createCloudflareDatabaseTransactionInstrumentation } from "./cloudflare-database-transaction-instrumentation";

const orgScope = {
  scope: "org/org-1",
  scopeKind: "org",
  orgId: "org-1",
  projectId: null,
  appId: null,
};
const cloudflareDatabaseTransactionInstrumentation =
  createCloudflareDatabaseTransactionInstrumentation(orgScope);

describe("cloudflareDatabaseTransactionInstrumentation", () => {
  beforeEach(() => {
    enterSpan.mockReset();
    setAttribute.mockReset();
    setAttributes.mockReset();
    enterSpan.mockImplementation((_name: string, callback: (span: unknown) => unknown) =>
      callback({ setAttribute, setAttributes }),
    );
  });

  test("executes without tracing when enterSpan skips its callback", () => {
    const execute = vi.fn(() => "done");
    enterSpan.mockImplementationOnce(() => undefined);

    assert.equal(
      cloudflareDatabaseTransactionInstrumentation.run(
        {
          transactionKind: "handler",
          requestSource: "route",
          transactionName: "billing.recordEvent",
        },
        execute,
      ),
      "done",
    );
    expect(execute).toHaveBeenCalledOnce();
  });

  test("does not let an overlapping stream transaction contaminate a foreground span", async () => {
    let finishStream!: () => void;
    const streamExecution = cloudflareDatabaseTransactionInstrumentation.run(
      {
        transactionKind: "handler",
        requestSource: "stream",
        transactionName: "internal.outbox.list",
      },
      () =>
        new Promise<void>((resolve) => {
          finishStream = resolve;
        }),
    );

    assert(
      cloudflareDatabaseTransactionInstrumentation.run(
        {
          transactionKind: "handler",
          requestSource: "route",
          transactionName: "files.load",
        },
        () => "foreground",
      ) === "foreground",
    );

    expect(enterSpan).toHaveBeenCalledTimes(1);
    expect(enterSpan).toHaveBeenCalledWith("fragno.db.handler.files.load", expect.any(Function));
    finishStream();
    await streamExecution;
  });
});

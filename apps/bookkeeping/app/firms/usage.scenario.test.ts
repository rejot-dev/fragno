import { assert, expect, test } from "vitest";

import { runBookkeepingScenario, type ScenarioBrowser } from "../../scenario/bookkeeping-scenario";
import type { UsageView } from "../usage/work.server";

const FIRM = "lovelace-co";
/** The project in which Bookkeeping set up the firm's bookkeeping agent. */
const FIRM_AGENT = "Bookkeeping agent";
const CLIENT = "analytical-engines";
const ADMINISTRATION = "Analytical Engines";
const BOOKS = "/w/analytical-engines/a/analytical-engines";
/** Past how long Bookkeeping trusts a membership Backoffice confirmed. */
const CONFIRMATION_EXPIRED_MS = 61_000;

async function upload(browser: ScenarioBrowser): Promise<string> {
  const form = await browser.navigate(`${BOOKS}/documents`);
  const { documentId } = form.loaderData["documents/documents"] as { documentId: string };
  const page = await browser.upload(
    `${BOOKS}/documents`,
    { intent: "upload", documentId },
    {
      name: "receipt.pdf",
      type: "application/pdf",
      bytes: new TextEncoder().encode("%PDF-1.7\nA receipt\n%%EOF\n"),
    },
  );
  assert.equal(page.path, `${BOOKS}/documents/${documentId}`, JSON.stringify(page));
  return documentId;
}

/** A usage page's rows, by what each is and what it cost in all, and the month's total. */
async function usage(browser: ScenarioBrowser, path: string, route: string) {
  const page = await browser.navigate(path);
  assert.equal(page.status, 200, JSON.stringify(page));
  const { usage: view, month } = page.loaderData[route] as { usage: UsageView; month: string };
  assert(view.status === "read", JSON.stringify(view));
  return {
    rows: view.rows.map(({ kind, label, path: opens, total }) => ({ kind, label, opens, total })),
    // What each row cost by kind, the kinds it cost nothing in left out.
    kinds: view.rows.map(({ agents, models, workersAi, webSearch, uncategorized }) =>
      Object.fromEntries(
        Object.entries({ agents, models, workersAi, webSearch, uncategorized }).filter(
          ([, cost]) => cost !== "0",
        ),
      ),
    ),
    total: view.months.find((row) => row.month === month)!.total,
  };
}

test("a firm sees what its agent cost for each client, and the client what its own assistants cost", async () => {
  await runBookkeepingScenario(async (scenario) => {
    const { ada, clientPath } = await scenario.practice();
    await scenario.openAdministration(ada, clientPath, ADMINISTRATION);
    const books = await ada.navigate(`${BOOKS}/settings`);
    // Only the firm's clients have a usage page.
    assert.equal((await ada.navigate(`/f/${FIRM}/usage/${FIRM}`)).status, 404);
    const { administration } = books.loaderData["books/layout"] as {
      administration: { id: string };
    };
    const clientId = scenario.backoffice.organization(CLIENT).id;
    const month = new Date().toISOString().slice(0, 7);

    // Uploading asks the firm's agent, whose work is allocated to the client, the administration,
    // and the document: the event telling the firm carries the allocation to the run asking it.
    const documentId = await upload(ada);
    const subject = `document:${administration.id}:${documentId}`;
    const [proposal] = scenario.backoffice.subagentPrompts(FIRM, FIRM_AGENT);
    expect(proposal).toMatchObject({
      requestId: `${subject}:upload`,
      allocation: { paths: { client: [clientId, administration.id, subject] } },
    });
    scenario.backoffice.useAi(proposal.requestId, 12_345_000n);

    // A question in the client's own books is the administration's, and no task of its own.
    const asked = await ada.fetchResource(`${BOOKS}/ask/agent`, {
      intent: "ask",
      requestId: "question-1",
      content: "What did we spend on chairs?",
    });
    assert.equal(asked.status, 200, await asked.clone().text());
    const [question] = scenario.backoffice
      .prompts(CLIENT, ADMINISTRATION)
      .filter(({ agentName }) => agentName === "books");
    expect(question).toMatchObject({
      requestId: "question-1",
      allocation: { paths: { client: [clientId, administration.id] } },
    });
    scenario.backoffice.useAi(question.requestId, 2_000_000n);

    // The firm's usage is its own ledger's: its agent's work, by client, administration, and work.
    const firmUsage = `/f/${FIRM}/usage`;
    expect(await usage(ada, `${firmUsage}?month=${month}`, "firms/usage")).toEqual({
      rows: [
        {
          kind: null,
          label: ADMINISTRATION,
          opens: `${firmUsage}/${CLIENT}?month=${month}`,
          total: "12345000",
        },
      ],
      kinds: [{ agents: "12345000" }],
      total: "12345000",
    });
    // Another month has none, but still lists the client.
    expect(await usage(ada, `${firmUsage}?month=2001-01`, "firms/usage")).toMatchObject({
      rows: [{ label: ADMINISTRATION, total: "0" }],
      total: "0",
    });
    expect(
      await usage(ada, `${firmUsage}/${CLIENT}?month=${month}`, "firms/client-usage"),
    ).toMatchObject({
      rows: [
        {
          label: ADMINISTRATION,
          opens: `${firmUsage}/${CLIENT}/analytical-engines?month=${month}`,
          total: "12345000",
        },
      ],
    });
    expect(
      await usage(
        ada,
        `${firmUsage}/${CLIENT}/analytical-engines?month=${month}`,
        "firms/administration-usage",
      ),
    ).toMatchObject({
      rows: [
        {
          kind: "Document",
          label: "receipt.pdf",
          opens: `${BOOKS}/documents/${documentId}`,
          total: "12345000",
        },
      ],
    });

    // What the client's assistants cost is the client's, in its own workspace.
    const clientUsage = `/w/${CLIENT}/usage`;
    expect(await usage(ada, `${clientUsage}?month=${month}`, "clients/usage")).toMatchObject({
      rows: [
        {
          label: ADMINISTRATION,
          opens: `${clientUsage}/analytical-engines?month=${month}`,
          total: "2000000",
        },
      ],
      total: "2000000",
    });
    expect(
      await usage(
        ada,
        `${clientUsage}/analytical-engines?month=${month}`,
        "clients/administration-usage",
      ),
    ).toMatchObject({
      rows: [
        { kind: "Ask", label: "Questions and answers", opens: `${BOOKS}/ask`, total: "2000000" },
      ],
      kinds: [{ agents: "2000000" }],
    });

    // While Backoffice is away, the page says it cannot tell, and shows what it can again after.
    scenario.backoffice.failNextResponse("billing.allocations.branch");
    const away = await ada.navigate(`${firmUsage}?month=${month}`);
    expect((away.loaderData["firms/usage"] as { usage: UsageView }).usage).toEqual({
      status: "unavailable",
    });
    // A month of long ago reads as any other.
    expect(await usage(ada, `${firmUsage}?month=0099-01`, "firms/usage")).toMatchObject({
      total: "0",
    });

    // Installed again since, Backoffice rejects the credential Bookkeeping holds, which it renews.
    scenario.backoffice.admin.uninstall(FIRM);
    scenario.backoffice.admin.reinstall(FIRM);
    expect(await usage(ada, `${firmUsage}?month=${month}`, "firms/usage")).toMatchObject({
      total: "12345000",
    });
    // Uninstalled, the page says it cannot tell, as when Bookkeeping knew before reading.
    scenario.backoffice.admin.uninstall(FIRM);
    for (const attempt of ["held", "forgotten"]) {
      const uninstalled = await ada.navigate(`${firmUsage}?month=${month}`);
      expect(
        (uninstalled.loaderData["firms/usage"] as { usage: UsageView }).usage,
        attempt,
      ).toEqual({ status: "unavailable" });
    }
    scenario.backoffice.admin.reinstall(FIRM);

    // Once the firm no longer manages the client, its books, which name what the agent's work was
    // about, are not the firm's to read, though the cost stays in its ledger.
    scenario.backoffice.admin.setManager(CLIENT, null);
    scenario.advanceTime(CONFIRMATION_EXPIRED_MS);
    for (const page of [`${firmUsage}/${CLIENT}`, `${firmUsage}/${CLIENT}/analytical-engines`]) {
      assert.equal((await ada.navigate(`${page}?month=${month}`)).status, 404, page);
    }
    expect(await usage(ada, `${firmUsage}?month=${month}`, "firms/usage")).toMatchObject({
      total: "12345000",
    });
  });
});

test("a client's own members do not see what AI cost the client or its firm", async () => {
  await runBookkeepingScenario(async (scenario) => {
    const { ada, clientPath } = await scenario.practice();
    await scenario.openAdministration(ada, clientPath, ADMINISTRATION);
    const invitation = await scenario.invite(ada, clientPath, "charles@example.test", "member");
    const { browser: charles } = await scenario.acceptInvitation(
      "charles@example.test",
      "Charles Babbage",
      { path: invitation },
    );

    // What the workspace's assistants cost is for its owners and admins to manage.
    assert.equal((await charles.navigate(`/w/${CLIENT}/usage`)).status, 403);
    assert.equal((await charles.navigate(`/w/${CLIENT}/usage/analytical-engines`)).status, 403);
    // The firm's usage is the firm's.
    assert.equal((await charles.navigate(`/f/${FIRM}/usage`)).status, 404);
  });
});

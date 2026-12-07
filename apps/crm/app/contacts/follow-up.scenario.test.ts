import { expect, test } from "vitest";

import { runCrmScenario, type CrmScenario } from "../../scenario/crm-scenario";

/** Grace connected the CRM to Acme and added Charles; returns her browser and Charles's page. */
async function connectedCompany(scenario: CrmScenario) {
  const { grace } = await scenario.company();
  await grace.connect({ backofficeEmail: "grace@leyway.test", organization: "acme" });
  const added = await grace.submit("/?index", {
    name: "Charles Babbage",
    email: "charles@example.test",
    company: "Analytical Engines",
  });
  const { contactId } = added.actionData as { contactId: string };
  return { grace, contactPath: `/contacts/${contactId}` };
}

test("an admin links their Leyway account and asks Leyway to follow up, as themselves", async () => {
  await runCrmScenario(async (scenario) => {
    const { grace, contactPath } = await connectedCompany(scenario);

    // Without a linked account, Leyway is not asked anything.
    expect(await grace.submit(contactPath, {})).toMatchObject({
      actionData: { status: "not-linked" },
    });

    expect(await grace.linkBackofficeAccount("grace@leyway.test")).toMatchObject({
      path: "/settings/leyway",
      loaderData: {
        "settings/leyway": { account: { status: "linked", email: "grace@leyway.test" } },
      },
    });
    expect(await grace.submit(contactPath, {})).toMatchObject({
      actionData: { status: "requested" },
    });
    expect(scenario.backoffice.events("acme")).toMatchObject([
      { eventType: "crm.contact.created", firedBy: "installation" },
      {
        eventType: "crm.contact.follow_up_requested",
        payload: { name: "Charles Babbage", requestedBy: "Grace Hopper" },
        firedBy: "grace@leyway.test",
      },
    ]);
  });
});

test("revoking the link in Leyway asks the admin to link again, and nothing is sent in their place", async () => {
  await runCrmScenario(async (scenario) => {
    const { grace, contactPath } = await connectedCompany(scenario);
    await grace.linkBackofficeAccount("grace@leyway.test");

    scenario.backoffice.revokeAuthorization("grace@leyway.test");
    expect(await grace.submit(contactPath, {})).toMatchObject({ actionData: { status: "relink" } });
    expect(scenario.backoffice.events("acme").map(({ eventType }) => eventType)).toEqual([
      "crm.contact.created",
    ]);
    // Grace stays signed in to the CRM; only her link is gone.
    expect(await grace.navigate("/settings/leyway")).toMatchObject({
      status: 200,
      loaderData: { "settings/leyway": { account: { status: "reauthorization-required" } } },
    });

    await grace.linkBackofficeAccount("grace@leyway.test");
    expect(await grace.submit(contactPath, {})).toMatchObject({
      actionData: { status: "requested" },
    });
  });
});

test("denying the link on Leyway's consent page links nothing", async () => {
  await runCrmScenario(async (scenario) => {
    const { grace } = await connectedCompany(scenario);

    expect(await grace.linkBackofficeAccount("grace@leyway.test", "deny")).toMatchObject({
      loaderData: {
        "settings/leyway": { linkOutcome: "cancelled", account: { status: "not-linked" } },
      },
    });
  });
});

test("an admin links one Leyway account, and one outside the connected organization asks nothing", async () => {
  await runCrmScenario(async (scenario) => {
    const { grace, contactPath } = await connectedCompany(scenario);
    scenario.backoffice.addUser({ email: "grace@home.test", name: "Grace at home" });

    await grace.linkBackofficeAccount("grace@home.test");
    expect(await grace.submit(contactPath, {})).toMatchObject({
      actionData: { status: "refused" },
    });

    // Another account does not replace the linked one.
    expect(await grace.linkBackofficeAccount("grace@leyway.test")).toMatchObject({
      loaderData: {
        "settings/leyway": {
          linkOutcome: "failed",
          account: { status: "linked", email: "grace@home.test" },
        },
      },
    });

    await grace.submit("/settings/leyway", { intent: "unlink" });
    await grace.linkBackofficeAccount("grace@leyway.test");
    expect(await grace.submit(contactPath, {})).toMatchObject({
      actionData: { status: "requested" },
    });
  });
});

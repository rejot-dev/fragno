import { expect, test } from "vitest";

import { runCrmScenario } from "../../scenario/crm-scenario";
import { AGENT_PACKAGE } from "../../workers/backoffice/agent-package";

test("connecting installs the CRM agent, which drafts the follow-ups admins ask for through the CRM's actions", async () => {
  await runCrmScenario(async (scenario) => {
    const { grace } = await scenario.company();

    expect(
      await grace.connect({ backofficeEmail: "grace@leyway.test", organization: "acme" }),
    ).toMatchObject({
      loaderData: {
        "settings/leyway": { agent: { status: "installed", version: AGENT_PACKAGE.version } },
      },
    });
    // In the organization's own workspace, which the installation reaches.
    expect(scenario.backoffice.installedPackages("acme", null)).toEqual([
      { listingId: "app:crm#crm-agent", version: AGENT_PACKAGE.version },
    ]);
    expect(scenario.backoffice.agents("acme", null)).toMatchObject([
      { agentName: "crm", permissions: ["integrations.read", "integrations.execute"] },
    ]);

    await grace.linkBackofficeAccount("grace@leyway.test");
    const added = await grace.submit("/?index", {
      name: "Charles Babbage",
      email: "charles@example.test",
      company: "Analytical Engines",
    });
    const { contactId } = added.actionData as { contactId: string };
    expect(await grace.submit(`/contacts/${contactId}`, {})).toMatchObject({
      actionData: { status: "requested" },
    });

    // The package's route asks the agent, as Grace asked.
    expect(scenario.backoffice.prompts("acme", null)).toMatchObject([
      {
        agentName: "crm",
        content: expect.stringContaining(`contact ${contactId}`),
        subagent: true,
        prompter: "route crm-follow-up",
      },
    ]);
    // The agent's turn acts for Grace: it reads the contact and records its draft on it.
    const agent = scenario.agent({ email: "grace@leyway.test" }, "acme");
    expect(await agent.call("contacts.get", { contactId })).toMatchObject({
      status: 200,
      body: { name: "Charles Babbage", notes: [] },
    });
    expect(
      await agent.call("contacts.add-note", {
        contactId,
        text: "Follow-up draft: Subject: Catching up",
      }),
    ).toMatchObject({ status: 200, body: { addedBy: "Grace Hopper" } });
    expect(await grace.navigate(`/contacts/${contactId}`)).toMatchObject({
      loaderData: {
        "contacts/contact": {
          notes: [{ text: "Follow-up draft: Subject: Catching up", addedBy: "Grace Hopper" }],
        },
      },
    });
  });
});

test("a deploy shipping a new version upgrades the agent", async () => {
  await runCrmScenario(async (scenario) => {
    const { grace } = await scenario.company();
    await grace.connect({ backofficeEmail: "grace@leyway.test", organization: "acme" });

    scenario.deploy({ ...AGENT_PACKAGE, version: "99.0.0" });
    await scenario.runDueAlarms();
    expect(scenario.backoffice.installedPackages("acme", null)).toEqual([
      { listingId: "app:crm#crm-agent", version: "99.0.0" },
    ]);
    expect(await grace.navigate("/settings/leyway")).toMatchObject({
      loaderData: { "settings/leyway": { agent: { status: "installed", version: "99.0.0" } } },
    });
  });
});

test("an install that fails leaves the agent uninstalled until connecting again", async () => {
  await runCrmScenario(async (scenario) => {
    const { grace } = await scenario.company();
    // Members already have an agent of the package's name, which Leyway does not take over.
    scenario.backoffice.admin.defineAgent("acme", null, {
      agentName: "crm",
      description: "Ours",
      instructions: "Answer about customers.",
      permissions: [],
      model: null,
      thinkingLevel: "low",
      skills: [],
      disabledSkills: [],
      category: null,
    });

    expect(
      await grace.connect({ backofficeEmail: "grace@leyway.test", organization: "acme" }),
    ).toMatchObject({
      loaderData: { "settings/leyway": { agent: { status: "not-installed" } } },
    });
    expect(scenario.backoffice.agents("acme", null)).toMatchObject([{ description: "Ours" }]);

    scenario.backoffice.admin.deleteAgent("acme", null, "crm");
    expect(
      await grace.connect({ backofficeEmail: "grace@leyway.test", organization: "acme" }),
    ).toMatchObject({
      loaderData: { "settings/leyway": { agent: { status: "installed" } } },
    });
  });
});

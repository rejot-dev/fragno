import { expect, test, assert } from "vitest";

import { runCrmScenario, type ScenarioBrowser } from "../../scenario/crm-scenario";
import { REQUESTED_PERMISSIONS } from "../../workers/backoffice/connection";

const DELIVERY_RETRY_MS = 30_000;

async function addContact(browser: ScenarioBrowser, name: string) {
  const page = await browser.submit("/?index", {
    name,
    email: `${name.toLowerCase().replaceAll(" ", ".")}@example.test`,
    company: "Analytical Engines",
  });
  expect(page.actionData).toMatchObject({ status: "added" });
}

test("the first account administers the CRM; members neither connect it nor link Leyway", async () => {
  await runCrmScenario(async (scenario) => {
    const { grace } = await scenario.company();
    const ada = await scenario.signUp("ada@acme.test", "Ada Lovelace");

    expect(await grace.navigate("/")).toMatchObject({
      loaderData: { "shell/layout": { user: { name: "Grace Hopper", role: "admin" } } },
    });
    expect(await ada.navigate("/")).toMatchObject({
      loaderData: { "shell/layout": { user: { name: "Ada Lovelace", role: "member" } } },
    });
    expect(await ada.navigate("/settings/leyway")).toMatchObject({ status: 404 });
    expect(await ada.submit("/settings/leyway", { intent: "connect" })).toMatchObject({
      status: 404,
    });
    const linking = await ada.auth("/api/auth/link-social", {
      method: "POST",
      body: { provider: "backoffice", callbackURL: "/settings/leyway" },
    });
    assert(linking.status === 403);
  });
});

test("an admin connects the CRM to their Leyway organization, whose automations hear of new contacts", async () => {
  await runCrmScenario(async (scenario) => {
    const { grace } = await scenario.company();

    const connected = await grace.connect({
      backofficeEmail: "grace@leyway.test",
      organization: "acme",
    });
    expect(connected).toMatchObject({
      path: "/settings/leyway?connect=connected",
      loaderData: {
        "settings/leyway": {
          connectOutcome: "connected",
          connection: {
            status: "connected",
            installation: {
              owner: { kind: "org", orgId: scenario.backoffice.organization("acme").id },
              grantedPermissions: expect.arrayContaining([
                { namespace: "events", permission: "emit" },
              ]),
              connectedBy: "Grace Hopper",
            },
          },
        },
      },
    });
    // The whole CRM is one tenant, which the installation now links to.
    expect(scenario.backoffice.installation("acme")).toMatchObject({
      status: "active",
      externalAccount: { id: "crm", label: "CRM" },
    });

    await addContact(grace, "Charles Babbage");
    expect(scenario.backoffice.events("acme")).toEqual([
      {
        eventType: "crm.contact.created",
        payload: expect.objectContaining({
          name: "Charles Babbage",
          company: "Analytical Engines",
          addedBy: "Grace Hopper",
        }),
        firedBy: "installation",
      },
    ]);
  });
});

test("a cancelled install, or a callback the admin did not just start, connects nothing", async () => {
  await runCrmScenario(async (scenario) => {
    const { grace } = await scenario.company();

    expect(await grace.connect("cancel")).toMatchObject({
      loaderData: {
        "settings/leyway": { connectOutcome: "cancelled", connection: { status: "not-connected" } },
      },
    });

    // The install page returns a code for a state the CRM never issued.
    const started = await grace.submit("/settings/leyway", { intent: "connect" });
    const installUrl = new URL(started.path);
    installUrl.searchParams.set("state", "forged");
    const forged = new URL(
      scenario.backoffice.completeInstall(installUrl.toString(), {
        email: "grace@leyway.test",
        organization: "acme",
        grantedPermissions: [],
      }),
    );
    expect(await grace.navigate(forged.pathname + forged.search)).toMatchObject({
      loaderData: {
        "settings/leyway": { connectOutcome: "expired", connection: { status: "not-connected" } },
      },
    });

    // A state is used once.
    const connected = await grace.connect({
      backofficeEmail: "grace@leyway.test",
      organization: "acme",
    });
    expect(connected).toMatchObject({
      loaderData: { "settings/leyway": { connectOutcome: "connected" } },
    });
  });
});

test("an owner who grants less gets a CRM that works within it", async () => {
  await runCrmScenario(async (scenario) => {
    const { grace } = await scenario.company();

    const connected = await grace.connect({
      backofficeEmail: "grace@leyway.test",
      organization: "acme",
      grantedPermissions: [],
    });
    expect(connected).toMatchObject({
      loaderData: {
        "settings/leyway": {
          connection: { status: "connected", installation: { grantedPermissions: [] } },
          agent: { status: "not-granted" },
        },
      },
    });
    await addContact(grace, "Charles Babbage");
    expect(scenario.backoffice.events("acme")).toEqual([]);
    expect(scenario.backoffice.installedPackages("acme", null)).toEqual([]);
    expect(await grace.navigate("/")).toMatchObject({
      loaderData: { "contacts/contacts": { contacts: [{ name: "Charles Babbage" }] } },
    });

    // Connecting again asks Leyway for what the CRM requests.
    await grace.connect({ backofficeEmail: "grace@leyway.test", organization: "acme" });
    await addContact(grace, "Ada Lovelace");
    expect(scenario.backoffice.events("acme")).toMatchObject([
      { eventType: "crm.contact.created", payload: { name: "Ada Lovelace" } },
    ]);
  });
});

test("uninstalling in Leyway disconnects the CRM, which keeps its contacts until it is connected again", async () => {
  await runCrmScenario(async (scenario) => {
    const { grace } = await scenario.company();
    await grace.connect({ backofficeEmail: "grace@leyway.test", organization: "acme" });
    await addContact(grace, "Charles Babbage");

    scenario.backoffice.admin.uninstall("acme");
    await addContact(grace, "Ada Lovelace");
    expect(await grace.navigate("/settings/leyway")).toMatchObject({
      loaderData: { "settings/leyway": { connection: { status: "disconnected" } } },
    });
    expect(await grace.navigate("/")).toMatchObject({
      loaderData: {
        "contacts/contacts": { contacts: [{ name: "Ada Lovelace" }, { name: "Charles Babbage" }] },
      },
    });

    // Reinstalling is a new activation, which the CRM claims again.
    expect(
      await grace.connect({ backofficeEmail: "grace@leyway.test", organization: "acme" }),
    ).toMatchObject({
      loaderData: {
        "settings/leyway": {
          connection: { status: "connected", installation: { activation: 2 } },
        },
      },
    });
    await addContact(grace, "Alan Turing");
    expect(scenario.backoffice.events("acme").map(({ payload }) => payload.name)).toEqual([
      "Charles Babbage",
      "Alan Turing",
    ]);
  });
});

test("a reinstall nobody claimed for the CRM gets nothing from it until an admin connects again", async () => {
  await runCrmScenario(async (scenario) => {
    const { grace } = await scenario.company();
    await grace.connect({ backofficeEmail: "grace@leyway.test", organization: "acme" });
    await addContact(grace, "Charles Babbage");

    // An owner uninstalls the CRM and installs it again, but never comes back to the CRM.
    scenario.backoffice.admin.uninstall("acme");
    const started = await grace.submit("/settings/leyway", { intent: "connect" });
    scenario.backoffice.completeInstall(started.path, {
      email: "grace@leyway.test",
      organization: "acme",
      grantedPermissions: REQUESTED_PERMISSIONS,
    });
    expect(scenario.backoffice.installation("acme")).toMatchObject({
      status: "active",
      activation: 2,
      externalAccount: null,
    });

    // Leyway issues credentials for the new activation, which the CRM never claimed.
    await addContact(grace, "Ada Lovelace");
    expect(scenario.backoffice.events("acme").map(({ payload }) => payload.name)).toEqual([
      "Charles Babbage",
    ]);
    expect(await grace.navigate("/settings/leyway")).toMatchObject({
      loaderData: { "settings/leyway": { connection: { status: "disconnected" } } },
    });

    await grace.connect({ backofficeEmail: "grace@leyway.test", organization: "acme" });
    await addContact(grace, "Alan Turing");
    expect(scenario.backoffice.events("acme").map(({ payload }) => payload.name)).toEqual([
      "Charles Babbage",
      "Alan Turing",
    ]);
  });
});

test("while Leyway is unreachable, new contacts wait for it, and reach it once", async () => {
  await runCrmScenario(async (scenario) => {
    const { grace } = await scenario.company();
    await grace.connect({ backofficeEmail: "grace@leyway.test", organization: "acme" });

    scenario.backoffice.setReachable(false);
    await addContact(grace, "Charles Babbage");
    expect(await grace.navigate("/")).toMatchObject({
      loaderData: { "contacts/contacts": { contacts: [{ name: "Charles Babbage" }] } },
    });

    scenario.backoffice.setReachable(true);
    scenario.advanceTime(DELIVERY_RETRY_MS);
    await scenario.runDueAlarms();
    await scenario.runDueAlarms();
    expect(scenario.backoffice.events("acme")).toMatchObject([
      { eventType: "crm.contact.created", payload: { name: "Charles Babbage" } },
    ]);
  });
});

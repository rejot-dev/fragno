import { expect, test } from "vitest";

import { runCrmScenario } from "../../scenario/crm-scenario";

test("Leyway agents read and add contacts, credited to the CRM admin who linked the calling account", async () => {
  await runCrmScenario(async (scenario) => {
    const { grace } = await scenario.company();
    await grace.connect({ backofficeEmail: "grace@leyway.test", organization: "acme" });
    await grace.linkBackofficeAccount("grace@leyway.test");
    scenario.backoffice.addUser({ email: "ada@leyway.test", name: "Ada Lovelace" });
    scenario.backoffice.admin.addMember("acme", "ada@leyway.test", ["member"]);

    const contact = (name: string) => ({
      name,
      email: `${name.split(" ")[0].toLowerCase()}@example.test`,
      company: "Analytical Engines",
    });
    expect(
      await scenario
        .agent({ email: "grace@leyway.test" }, "acme")
        .call("contacts.create", contact("Charles Babbage")),
    ).toMatchObject({ status: 200, body: { name: "Charles Babbage", addedBy: "Grace Hopper" } });
    // Ada is a member in Leyway, but not anyone in the CRM.
    expect(
      await scenario
        .agent({ email: "ada@leyway.test" }, "acme")
        .call("contacts.create", contact("Alan Turing")),
    ).toMatchObject({ status: 200, body: { addedBy: "Leyway" } });
    expect(
      await scenario.agent("installation", "acme").call("contacts.create", contact("Kurt Gödel")),
    ).toMatchObject({ status: 200, body: { addedBy: "Leyway" } });
    expect(
      await scenario.agent("installation", "acme").call("contacts.create", { name: "No email" }),
    ).toMatchObject({ status: 400 });

    expect(
      await scenario.agent({ email: "ada@leyway.test" }, "acme").call("contacts.list", {}),
    ).toMatchObject({
      status: 200,
      body: {
        contacts: [
          { name: "Alan Turing" },
          { name: "Charles Babbage", addedBy: "Grace Hopper" },
          { name: "Kurt Gödel" },
        ],
      },
    });
    // They are the CRM's contacts, so Leyway's automations hear of them as of any other.
    expect(scenario.backoffice.events("acme").map(({ payload }) => payload.name)).toEqual([
      "Charles Babbage",
      "Alan Turing",
      "Kurt Gödel",
    ]);
    expect(await grace.navigate("/")).toMatchObject({
      loaderData: {
        "contacts/contacts": {
          contacts: [
            { name: "Alan Turing", addedThrough: "leyway" },
            { name: "Charles Babbage", addedThrough: "leyway" },
            { name: "Kurt Gödel", addedThrough: "leyway" },
          ],
        },
      },
    });
  });
});

test("the CRM serves only the installation it is connected to, and only requests Leyway signed", async () => {
  await runCrmScenario(async (scenario) => {
    const { grace } = await scenario.company();
    scenario.backoffice.admin.createOrganization("Beta", ["grace@leyway.test"]);
    await grace.connect({ backofficeEmail: "grace@leyway.test", organization: "acme" });

    const tampered = await scenario
      .agent("installation", "acme")
      .request("contacts.create", { name: "Ada", email: "ada@example.test", company: "" });
    const body = (await tampered.clone().text()).replace("Ada", "Eve");
    expect(
      await scenario
        .agent("installation", "acme")
        .send(new Request(tampered.url, { method: "POST", headers: tampered.headers, body })),
    ).toMatchObject({ status: 401 });

    // Grace moves the CRM to Beta; Acme's installation still names the CRM, but is not it.
    await grace.connect({ backofficeEmail: "grace@leyway.test", organization: "beta" });
    expect(await scenario.agent("installation", "acme").call("contacts.list", {})).toMatchObject({
      status: 403,
    });
    expect(await scenario.agent("installation", "beta").call("contacts.list", {})).toMatchObject({
      status: 200,
      body: { contacts: [] },
    });
  });
});

/// <reference path="/static/codemode/workflow-authoring.d.ts" />

/**
 * Finds the Google Calendar account the package books with: the person's own, connected through
 * Leyway's connector. Its connection ID is the installation's `calendarConnectionId` setting, which
 * the routes' grants and the workflows name. Installing again finds it anew, such as after the
 * person connects another account.
 */
export default defineWorkflow({ name: "install-google-meet-appointments" }, async (event, step) => {
  return await step.do("find the Google Calendar connection", async () => {
    const services = await integrations.discover();
    const calendar = services.find((service) => service.id === "googlecalendar");
    if (calendar === undefined) {
      throw nonRetryable(
        "This workspace cannot connect Google Calendar: Leyway's connector offers no Google Calendar here.",
      );
    }
    for (const target of calendar.setupTargets) {
      if (target.kind !== "connection") {
        continue;
      }
      const connection = await integrations.get({ connectionId: target.connectionId });
      if (connection.authorization.status === "available") {
        return { calendarConnectionId: target.connectionId };
      }
    }
    throw nonRetryable(
      "Connect Google Calendar first, with the configuring-integrations skill, then install this package again.",
    );
  });
});

/** Fails the install at once: retrying cannot connect an account. */
function nonRetryable(/** @type {string} */ message) {
  const error = new Error(message);
  error.name = "NonRetryableError";
  return error;
}

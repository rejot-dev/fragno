// Each follow-up someone asks for in the CRM starts a run of this workflow, as that person, which
// asks the CRM agent to draft it. The agent records the draft on the contact through the CRM's
// actions, so the run only hands the request over.
export default defineWorkflow({ name: "crm-follow-up" }, async (event, step) => {
  const { contactId, name, company, requestedBy } = event.payload;
  return await step.do("ask the CRM agent", async () => {
    return await pi.submitPrompt({
      agentName: "crm",
      requestId: `follow-up:${event.instanceId}`,
      subagent: true,
      content: `${requestedBy} asked in the CRM to follow up with ${name} (${company}), contact ${contactId}. Draft the follow-up and record it on the contact.`,
    });
  });
});

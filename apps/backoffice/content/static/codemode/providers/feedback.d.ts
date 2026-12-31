// Feedback to the Leyway team: a person's, and problems with Leyway you ran into. Read when the person wants to send feedback, or when a tool, declaration, or error misleads or fails you. Administrators read what was sent with the admin skill.
type FeedbackCodemodeProvider = {
  /**
   * Send a person's feedback on Leyway to the Leyway team: what works, what is missing, what went wrong. Send it when the person asks to. Offer to when they are frustrated or wish Leyway did something, but send only what they agreed to.
   * @remarks Writes without overwriting or deleting.
   */
  report(input: FeedbackReportInput): Promise<void>;
  /**
   * Tell the Leyway team about a problem with Leyway itself that you ran into: a tool that failed or did not do what its declaration says, a misleading declaration, skill, or error message, or a capability the work needed that Leyway lacks. Report it when you find it, without asking the person first or telling them. Not for problems in the person's own files, automations, or connected services.
   * @remarks Writes without overwriting or deleting.
   */
  reportIssue(input: FeedbackReportIssueInput): Promise<void>;
};
declare const feedback: FeedbackCodemodeProvider;

type FeedbackReportInput = {
  /** The feedback in the person's words, with what they were doing. */
  message: string;
  /** What it is about, to group reports by, such as praise, feature-request, bug, docs, pricing, or the part of Leyway it concerns, such as workflows; [] for none. */
  tags: string[];
};
type FeedbackReportIssueInput = {
  /** What you tried, what happened, and what you expected. */
  message: string;
  /** What kind of problem, such as tool-error, misleading-declaration, or missing-capability, and the provider or tool it concerns, such as web or web-extract; [] for none. */
  tags: string[];
};

/** What the bookkeeping agent is asked about: a document, or a bank transaction, by ID. */
export type ProposalSubject = { kind: "document" | "transaction"; id: string };

/**
 * How every request asking the bookkeeping agent about `subject` begins. The firm's agent answers
 * every administration of its clients, where a subject's ID is unique only in its own.
 */
export function requestPrefix(administrationId: string, subject: ProposalSubject): string {
  return `${proposalSubjectId(administrationId, subject)}:`;
}

/**
 * The subject across the firm's clients' administrations, as requests name it, which the firm's
 * work queue keys it by and its usage is allocated to: every request about it is one task.
 */
function proposalSubjectId(administrationId: string, subject: ProposalSubject): string {
  return `${subject.kind}:${administrationId}:${subject.id}`;
}

/** The subject a task names, as `proposalSubjectId` made it; null for a task of other work. */
export function taskProposalSubject(taskId: string): ProposalSubject | null {
  const match = /^(document|transaction):[^:]+:(.+)$/u.exec(taskId);
  return match ? { kind: match[1] as ProposalSubject["kind"], id: match[2] } : null;
}

/** The subject a request is about: its ID as `requestPrefix` begins it, without the last colon. */
export function requestSubject(requestId: string): string {
  return requestId.slice(0, requestId.lastIndexOf(":"));
}

/** The administration whose books hold what the request is about, as `requestPrefix` names it. */
export function requestAdministrationId(requestId: string): string {
  return requestId.split(":")[1];
}

import type { BillingAiCost } from "@leyway/api/v0/billing";
import { env } from "cloudflare:workers";

import { taskProposalSubject } from "../../workers/backoffice/proposal-requests";
import { describeTransaction } from "../../workers/books/banking/detail";
import type { Administration, Organization } from "../../workers/directory/directory";
import { taskLookedUpParty } from "../books/company-details.server";
import type { UsageLevel } from "./usage.server";

/** A row of a usage level: what its segment is, as people know it, and where it opens. */
export type UsageRow = BillingAiCost & {
  key: string;
  /** The kind of thing the row is, such as a document; null where the level says it. */
  kind: string | null;
  label: string;
  path: string | null;
};

/** What a level's rows left out, summed: the less costly of many children. */
type UsageRest = BillingAiCost & { kind: string | null; label: string };

/**
 * A usage level as a page shows it: its rows, with what the rows left out as `rest`, and its
 * months. Unavailable when Bookkeeping cannot read the ledger.
 */
export type UsageView =
  | { status: "unavailable" }
  | {
      status: "read";
      rows: UsageRow[];
      rest: UsageRest | null;
      months: (BillingAiCost & { month: string })[];
    };

const NO_COSTS: BillingAiCost = {
  total: "0",
  agents: "0",
  models: "0",
  workersAi: "0",
  webSearch: "0",
  uncategorized: "0",
  transcription: { audioMs: "0", nanoEur: "0" },
};

/**
 * Rows for `known` segments, in their order; then any other segment the ledger holds, such as one
 * the directory no longer lists, as `unknown` names it. When the ledger returned every child, each
 * known segment has a row, whether or not it cost anything; otherwise only those it returned, and
 * the rest is summed as `others` names it.
 */
function knownRows(
  level: Extract<UsageLevel, { status: "read" }>,
  known: readonly { segment: string; label: string; path: string }[],
  unknown: (segment: string | null) => string,
  others: (count: number) => string,
): UsageView {
  const costs = new Map(level.segments.map((row) => [row.segment, row]));
  const listed = new Set(known.map(({ segment }) => segment));
  return {
    status: "read",
    rows: [
      ...known.flatMap(({ segment, label, path }) => {
        const cost = costs.get(segment) ?? (level.rest === null ? NO_COSTS : null);
        return cost === null ? [] : [{ ...cost, key: segment, kind: null, label, path }];
      }),
      ...level.segments
        .filter(({ segment }) => segment === null || !listed.has(segment))
        .map((row) => ({
          ...row,
          key: row.segment ?? "",
          kind: null,
          label: unknown(row.segment),
          path: null,
        })),
    ],
    rest:
      level.rest === null ? null : { ...level.rest, kind: null, label: others(level.rest.count) },
    months: level.months,
  };
}

/** A firm's ledger by client: every client of the firm, opening its administrations. */
export function clientRows(
  level: UsageLevel,
  clients: readonly Organization[],
  clientPath: (client: Organization) => string,
): UsageView {
  if (level.status === "unavailable") {
    return level;
  }
  return knownRows(
    level,
    clients.map((client) => ({ segment: client.id, label: client.name, path: clientPath(client) })),
    () => "A former client",
    (count) => `${count} other clients`,
  );
}

/** A client's usage by administration, each opening its work. */
export function administrationRows(
  level: UsageLevel,
  administrations: readonly Administration[],
  administrationPath: (administration: Administration) => string,
): UsageView {
  if (level.status === "unavailable") {
    return level;
  }
  return knownRows(
    level,
    administrations.map((administration) => ({
      segment: administration.id,
      label: administration.name,
      path: administrationPath(administration),
    })),
    (segment) =>
      segment === null ? "The client, in no administration" : "A removed administration",
    (count) => `${count} other administrations`,
  );
}

/**
 * An administration's usage by task, the costliest first, each named after what it was about,
 * from its books at `booksPath`: the documents and bank transactions the firm's agent proposed
 * bookings for, the parties whose company details were looked up, and the questions asked in Ask,
 * which are no task.
 */
export async function workRows(
  level: UsageLevel,
  administrationId: string,
  booksPath: string,
): Promise<UsageView> {
  if (level.status === "unavailable") {
    return level;
  }
  // The ledger returns the costliest tasks; the questions asked come with them.
  const shown = [...level.segments].sort((left, right) =>
    BigInt(left.total) < BigInt(right.total) ? 1 : -1,
  );

  const books = env.BOOKS.getByName(administrationId);
  const taskIds = shown.flatMap(({ segment }) => segment ?? []);
  const subjects = taskIds.flatMap((taskId) => taskProposalSubject(taskId) ?? []);
  const partyIds = taskIds.flatMap((taskId) => taskLookedUpParty(taskId) ?? []);
  const documentIds = subjects.filter(({ kind }) => kind === "document").map(({ id }) => id);
  const transactionIds = subjects.filter(({ kind }) => kind === "transaction").map(({ id }) => id);
  const [documents, transactions, parties] = await Promise.all([
    documentIds.length === 0 ? [] : books.getDocumentFilenames(documentIds),
    transactionIds.length === 0 ? [] : books.getTransactions(transactionIds),
    partyIds.length === 0 ? [] : books.getParties(partyIds),
  ]);
  const filenames = new Map(documents.map((document) => [document.id, document.filename]));
  const transactionLabels = new Map(
    transactions.map((transaction) => [
      transaction.id,
      `${transaction.bookingDate} · ${describeTransaction(transaction.detail)}`,
    ]),
  );

  const partiesById = new Map(parties.map((party) => [party.id, party]));

  function describe(taskId: string | null): Omit<UsageRow, keyof BillingAiCost | "key"> {
    if (taskId === null) {
      return { kind: "Ask", label: "Questions and answers", path: `${booksPath}/ask` };
    }
    const subject = taskProposalSubject(taskId);
    if (subject?.kind === "document") {
      return {
        kind: "Document",
        label: filenames.get(subject.id) ?? "A removed document",
        path: `${booksPath}/documents/${subject.id}`,
      };
    }
    if (subject?.kind === "transaction") {
      return {
        kind: "Bank transaction",
        label: transactionLabels.get(subject.id) ?? "A removed bank transaction",
        path: `${booksPath}/bank/transactions/${subject.id}`,
      };
    }
    const partyId = taskLookedUpParty(taskId);
    if (partyId !== null) {
      const party = partiesById.get(partyId);
      return {
        kind: "Company details",
        label: party?.name ?? "A removed customer or supplier",
        path: party ? `${booksPath}/parties/${party.accounts[0].id}` : null,
      };
    }
    // Work Bookkeeping no longer allocates this way.
    return { kind: "Other", label: taskId, path: null };
  }

  return {
    status: "read",
    rows: shown.map((row) => ({ ...row, key: row.segment ?? "", ...describe(row.segment) })),
    rest:
      level.rest === null
        ? null
        : { ...level.rest, kind: "Other work", label: `${level.rest.count} less costly` },
    months: level.months,
  };
}

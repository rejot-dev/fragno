import { ButtonLink } from "@fragno-private/design-system/controls/button";
import { Callout } from "@fragno-private/design-system/feedback/callout";
import { BackofficeStatusLight } from "@fragno-private/design-system/feedback/status-light";
import { PageHeading } from "@fragno-private/design-system/layout/page-heading";
import {
  SurfaceCard,
  SurfaceFacts,
  SurfacePanelBody,
  SurfaceSection,
  SurfaceTable,
  SurfaceTableRow,
} from "@fragno-private/design-system/layout/surface-panel";
import { Link, useOutletContext } from "react-router";
import { z } from "zod";

import { ASK, BookkeeperProposal, ProposedLines } from "../books/bookkeeper-proposal";
import {
  askBookkeeper,
  releaseDocumentIfDone,
  withBookkeeperProgress,
} from "../books/bookkeeper.server";
import { formatDate } from "../books/books";
import {
  formResult,
  parseForm,
  requireBooks,
  requireBooksSubmission,
  type FormResult,
} from "../books/books.server";
import { FormDialog } from "../books/forms";
import type { BooksOutletContext } from "../books/layout";
import type { Route } from "./+types/document";
import { DocumentPreview } from "./preview";
import { documentEntries, DocumentStatus } from "./status";

export function meta({ loaderData }: Route.MetaArgs) {
  return [{ title: `${loaderData?.document.filename ?? "Document"} · Bookkeeping` }];
}

async function requireDocument(
  context: Awaited<ReturnType<typeof requireBooks>>,
  documentId: string,
) {
  const document = await context.books.getDocument(documentId);
  if (!document) {
    throw new Response("This document does not exist.", { status: 404 });
  }
  return document;
}

/**
 * The document, and how far the bookkeeping agent got with a request still unanswered. The shares
 * of a document whose request was answered, or that is booked or dismissed, are revoked.
 */
export async function loader({ request, params }: Route.LoaderArgs) {
  const context = await requireBooks(request, params);
  const { subject: document, progress } = await withBookkeeperProgress(context, () =>
    requireDocument(context, params.documentId),
  );
  if (progress === null) {
    await releaseDocumentIfDone(context, document);
  }
  return { document, progress };
}

export function headers() {
  return { "Cache-Control": "private, no-store" };
}

const DISMISS = "dismiss";

/**
 * Dismisses the document, such as a duplicate, so it no longer waits to be booked; or asks the
 * bookkeeping agent, again, to propose its entry.
 */
export async function action({ request, params }: Route.ActionArgs): Promise<FormResult> {
  const context = await requireBooksSubmission(request, params, "keep");
  const parsed = await parseForm(request, z.object({ intent: z.enum([DISMISS, ASK]) }));
  if ("refusal" in parsed) {
    return parsed.refusal;
  }
  if (parsed.data.intent === ASK) {
    const document = await requireDocument(context, params.documentId);
    const asked = await askBookkeeper(context, [{ kind: "document", document }], "again");
    return { intent: ASK, error: asked.ok ? null : asked.error };
  }
  return formResult(
    DISMISS,
    await context.books.dismissDocument({
      documentId: params.documentId,
      dismissedBy: context.user.name,
    }),
  );
}

const ENTRY_COLUMNS = [
  { label: "Entry", align: "start" },
  { label: "Date", align: "start" },
  { label: "", align: "end" },
] as const;

const MEDIA_TYPE_LABELS: Record<string, string> = {
  "application/pdf": "PDF",
  "image/png": "PNG image",
  "image/jpeg": "JPEG image",
  "image/webp": "WebP image",
};

export default function DocumentPage({ loaderData, actionData }: Route.ComponentProps) {
  const context = useOutletContext<BooksOutletContext>();
  const { base } = context;
  const { document, progress } = loaderData;
  const { state } = document;
  const entries = documentEntries(document, context);
  const entryNames = new Map(entries.map((entry) => [entry.id, entry.name]));
  return (
    <>
      <PageHeading
        eyebrow={
          <Link to={`${base}/documents`} className="hover:underline">
            Documents
          </Link>
        }
        title={document.filename}
        meta={null}
        actions={
          state.status === "to-book" ? (
            <>
              <FormDialog
                label="Dismiss"
                variant="ghost"
                title={`Dismiss ${document.filename}`}
                description="Dismiss a document that is not to be booked, such as a duplicate. It stays listed, and its file stays in Backoffice."
                intent={DISMISS}
                resultIntent={DISMISS}
                submit="Dismiss"
                result={actionData}
              >
                {null}
              </FormDialog>
              <ButtonLink variant="solid" to={`${base}/entries/new?document=${document.id}`}>
                {document.proposal?.status === "proposed"
                  ? "Review and book"
                  : entries.length === 0
                    ? "Book"
                    : "Book again"}
              </ButtonLink>
            </>
          ) : null
        }
      />
      <SurfaceCard>
        <SurfaceFacts
          items={[
            {
              key: "status",
              label: "Status",
              value: <DocumentStatus document={document} context={context} />,
            },
            {
              key: "uploaded",
              label: "Uploaded",
              value: `${formatDate(document.uploadedAt.toISOString().slice(0, 10))} by ${document.uploadedBy}`,
            },
            {
              key: "file",
              label: "File",
              value: `${MEDIA_TYPE_LABELS[document.mediaType]}, ${Math.ceil(document.sizeBytes / 1000)} kB`,
            },
            ...(state.status === "dismissed"
              ? [
                  {
                    key: "dismissed",
                    label: "Dismissed",
                    value: `${formatDate(state.at.slice(0, 10))} by ${state.by}`,
                  },
                ]
              : []),
            ...(document.source === null
              ? []
              : [
                  {
                    key: "date",
                    label: "Document date",
                    value: formatDate(document.source.documentDate),
                  },
                ]),
          ]}
        />
      </SurfaceCard>
      {entries.length === 0 ? null : (
        <SurfaceSection
          title="Entries"
          meta={entries.length === 1 ? "1 entry" : `${entries.length} entries`}
          actions={null}
        >
          <SurfaceTable columns={ENTRY_COLUMNS}>
            {entries.map((entry) => (
              <SurfaceTableRow
                key={entry.id}
                columns={ENTRY_COLUMNS}
                cells={[
                  <Link
                    key="entry"
                    to={entry.path}
                    className="font-semibold text-[var(--bo-fg)] tabular-nums hover:underline"
                  >
                    {entry.name}
                  </Link>,
                  <span key="date" className="tabular-nums">
                    {formatDate(entry.postingDate)}
                  </span>,
                  entry.reversedByEntryId !== null ? (
                    <BackofficeStatusLight key="status" tone="waiting">
                      Reversed by {entryNames.get(entry.reversedByEntryId)}
                    </BackofficeStatusLight>
                  ) : entry.reversesEntryId !== null ? (
                    <BackofficeStatusLight key="status" tone="muted">
                      Reverses {entryNames.get(entry.reversesEntryId)}
                    </BackofficeStatusLight>
                  ) : null,
                ]}
              />
            ))}
          </SurfaceTable>
        </SurfaceSection>
      )}
      {state.status === "to-book" ? (
        <BookkeeperProposal
          subject="document"
          proposal={document.proposal}
          progress={progress}
          proposed={
            document.proposal?.status === "proposed" ? (
              <>
                <SurfacePanelBody>
                  <div className="space-y-space-100">
                    <Callout tone="info" title="Proposed entry">
                      {document.proposal.note}
                    </Callout>
                    <p className="text-sm text-[var(--bo-muted)]">
                      {document.proposal.booking.description}
                      {document.proposal.booking.reference === null
                        ? ""
                        : ` · ${document.proposal.booking.reference}`}{" "}
                      · posted {formatDate(document.proposal.booking.postingDate)}, document dated{" "}
                      {formatDate(document.proposal.booking.documentDate)}. Review and book fills
                      the new entry in from it.
                    </p>
                  </div>
                </SurfacePanelBody>
                <ProposedLines lines={document.proposal.booking.lines} context={context} />
              </>
            ) : null
          }
          result={actionData}
        />
      ) : null}
      <DocumentPreview base={base} document={document} />
    </>
  );
}

import {
  Link,
  Outlet,
  useLoaderData,
  useLocation,
  useOutletContext,
  useParams,
} from "react-router";

import type { ResendEmailSummary } from "@fragno-dev/resend-fragment";

import { formatTimestamp } from "../formatting";
import type { Route } from "./+types/outbox";
import { resendConnection } from "./connection.server";
import { fetchResendOutbox } from "./data";
import type { ResendConfigState, ResendLayoutContext } from "./shared";

type ResendOutboxLoaderData = {
  configError: string | null;
  outboxError: string | null;
  emails: ResendEmailSummary[];
  cursor?: string;
  hasNextPage: boolean;
};

export type ResendOutgoingOutletContext = {
  emails: ResendEmailSummary[];
  selectedEmailId: string | null;
  isSendRoute: boolean;
  basePath: string;
  configState: ResendConfigState | null;
};

export const middleware: Route.MiddlewareFunction[] = [resendConnection.requireConfigured];

export async function loader({ request, context }: Route.LoaderArgs) {
  const connection = resendConnection.require({ request, context });
  const { configError } = await connection.configuration();
  if (configError) {
    return {
      configError,
      outboxError: null,
      emails: [],
      cursor: undefined,
      hasNextPage: false,
    } satisfies ResendOutboxLoaderData;
  }

  const { emails, cursor, hasNextPage, outboxError } = await fetchResendOutbox(
    request,
    context,
    connection.scope,
    { order: "desc", pageSize: 50 },
  );

  return {
    configError: null,
    outboxError,
    emails,
    cursor,
    hasNextPage,
  } satisfies ResendOutboxLoaderData;
}

export default function BackofficeOrganizationResendOutbox() {
  const { emails, configError, outboxError, hasNextPage } = useLoaderData<typeof loader>();
  const { basePath: integrationBasePath, configState } = useOutletContext<ResendLayoutContext>();
  const { emailId } = useParams();
  const location = useLocation();
  const selectedEmailId = emailId ?? null;
  const basePath = `${integrationBasePath}/outgoing`;
  const isSendRoute = location.pathname.replace(/\/+$/, "").endsWith("/send");
  const isDetailRoute = Boolean(selectedEmailId || isSendRoute);

  if (configError) {
    return (
      <div className="border border-red-200 bg-red-50 p-space-150 text-sm text-red-600">
        {configError}
      </div>
    );
  }

  if (outboxError) {
    return (
      <div className="border border-red-200 bg-red-50 p-space-150 text-sm text-red-600">
        {outboxError}
      </div>
    );
  }

  const listVisibility = isDetailRoute ? "hidden lg:block" : "block";
  const detailVisibility = isDetailRoute ? "block" : "hidden lg:block";

  return (
    <section className="grid min-w-0 gap-space-150 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.35fr)]">
      <div
        className={`${listVisibility} min-w-0 border border-[color:var(--bo-border)] bg-[var(--bo-panel)] p-space-150`}
      >
        <div className="flex items-center justify-between">
          <div>
            <p className="text-[10px] tracking-[0.24em] text-[var(--bo-muted-2)] uppercase">
              Outgoing
            </p>
            <h2 className="mt-space-100 text-xl font-semibold text-[var(--bo-fg)]">
              Outgoing email log
            </h2>
          </div>
          <span className="border border-[color:var(--bo-border)] bg-[var(--bo-panel-2)] px-space-100 py-space-050 text-[10px] tracking-[0.22em] text-[var(--bo-muted)] uppercase">
            {emails.length} shown
          </span>
        </div>

        <div className="mt-space-150 space-y-space-100">
          <Link
            to={`${basePath}/send`}
            aria-current={isSendRoute ? "page" : undefined}
            className={
              isSendRoute
                ? "block w-full border border-[color:var(--bo-selected-border)] bg-[var(--bo-selected-bg)] px-space-100 py-space-100 text-left text-[var(--bo-fg)] shadow-[var(--bo-selected-shadow)]"
                : "block w-full border border-[color:var(--bo-border)] bg-[var(--bo-panel-2)] px-space-100 py-space-100 text-left text-[var(--bo-muted)] hover:border-[color:var(--bo-border-strong)]"
            }
          >
            <div className="flex items-start justify-between gap-space-100">
              <div>
                <p className="text-sm font-semibold text-[var(--bo-fg)]">Send</p>
                <p className="mt-space-050 text-xs text-[var(--bo-muted-2)]">
                  Queue a new outgoing email from this connection.
                </p>
              </div>
              <span className="border border-[color:var(--bo-border)] bg-[var(--bo-panel)] px-space-100 py-space-050 text-[9px] tracking-[0.22em] text-[var(--bo-muted)] uppercase">
                Compose
              </span>
            </div>
          </Link>

          {emails.length > 0 ? (
            emails.map((email) => {
              const subject = email.subject ?? "(No subject)";
              const recipients = email.to.join(", ") || "(None)";
              const isSelected = email.id === selectedEmailId;
              const statusTone = email.status
                ? "border-[color:var(--bo-accent)] bg-[var(--bo-accent-bg)] text-[var(--bo-accent-fg)]"
                : "border-[color:var(--bo-border)] bg-[var(--bo-panel-2)] text-[var(--bo-muted)]";
              const timingLabel = email.sentAt
                ? `Sent ${formatTimestamp(email.sentAt)}`
                : email.scheduledAt
                  ? `Scheduled ${formatTimestamp(email.scheduledAt)}`
                  : "Not sent";
              const eventTimestamp = formatTimestamp(email.lastEventAt);
              const eventLabel = email.lastEventType
                ? eventTimestamp
                  ? `${email.lastEventType} · ${eventTimestamp}`
                  : email.lastEventType
                : null;
              const errorLabel = email.errorCode
                ? `${email.errorCode}: ${email.errorMessage ?? ""}`.trim()
                : null;

              return (
                <Link
                  key={email.id}
                  to={`${basePath}/${email.id}`}
                  aria-current={isSelected ? "page" : undefined}
                  className={
                    isSelected
                      ? "block w-full border border-[color:var(--bo-selected-border)] bg-[var(--bo-selected-bg)] px-space-100 py-space-100 text-left text-[var(--bo-fg)] shadow-[var(--bo-selected-shadow)]"
                      : "block w-full border border-[color:var(--bo-border)] bg-[var(--bo-panel-2)] px-space-100 py-space-100 text-left text-[var(--bo-muted)] hover:border-[color:var(--bo-border-strong)]"
                  }
                >
                  <div className="flex items-start justify-between gap-space-100">
                    <div>
                      <p className="text-sm font-semibold text-[var(--bo-fg)]">{subject}</p>
                      <p className="mt-space-050 text-xs text-[var(--bo-muted-2)]">{recipients}</p>
                      {email.from ? (
                        <p className="mt-space-050 text-xs text-[var(--bo-muted-2)]">
                          From: {email.from}
                        </p>
                      ) : null}
                    </div>
                    <span
                      className={`border px-space-100 py-space-050 text-[9px] tracking-[0.22em] uppercase ${statusTone}`}
                    >
                      {email.status}
                    </span>
                  </div>
                  <div className="mt-space-100 flex flex-wrap items-center gap-space-100 text-[11px] text-[var(--bo-muted-2)]">
                    <span>{timingLabel}</span>
                    {eventLabel ? <span>· {eventLabel}</span> : null}
                  </div>
                  {errorLabel ? (
                    <p className="mt-space-100 text-[11px] text-red-500">{errorLabel}</p>
                  ) : null}
                </Link>
              );
            })
          ) : (
            <div className="border border-[color:var(--bo-border)] bg-[var(--bo-panel-2)] px-space-100 py-space-100 text-sm text-[var(--bo-muted)]">
              No outgoing emails yet. Use Send to queue your first message.
            </div>
          )}
        </div>

        {hasNextPage ? (
          <p className="mt-space-150 text-xs text-[var(--bo-muted-2)]">
            Showing the latest 50 outgoing emails. Use pagination in the fragment API to load more.
          </p>
        ) : null}
      </div>

      <div
        className={`${detailVisibility} min-w-0 border border-[color:var(--bo-border)] bg-[var(--bo-panel)] p-space-150`}
      >
        <Outlet
          context={{
            emails,
            selectedEmailId,
            isSendRoute,
            basePath,
            configState,
          }}
        />
      </div>
    </section>
  );
}

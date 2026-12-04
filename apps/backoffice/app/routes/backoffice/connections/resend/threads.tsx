import {
  Link,
  Outlet,
  useLoaderData,
  useLocation,
  useOutletContext,
  useParams,
} from "react-router";

import type { ResendThreadSummary } from "@fragno-dev/resend-fragment";

import { formatTimestamp } from "../formatting";
import type { Route } from "./+types/threads";
import { resendConnection } from "./connection.server";
import { fetchResendThreads } from "./data";
import type { ResendConfigState, ResendLayoutContext } from "./shared";

type ResendThreadsLoaderData = {
  configError: string | null;
  threadsError: string | null;
  threads: ResendThreadSummary[];
  cursor?: string;
  hasNextPage: boolean;
};

export type ResendThreadsOutletContext = {
  threads: ResendThreadSummary[];
  selectedThreadId: string | null;
  isStartRoute: boolean;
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
      threadsError: null,
      threads: [],
      cursor: undefined,
      hasNextPage: false,
    } satisfies ResendThreadsLoaderData;
  }

  const { threads, cursor, hasNextPage, threadsError } = await fetchResendThreads(
    request,
    context,
    connection.scope,
    { order: "desc", pageSize: 50 },
  );

  return {
    configError: null,
    threadsError,
    threads,
    cursor,
    hasNextPage,
  } satisfies ResendThreadsLoaderData;
}

export default function BackofficeOrganizationResendThreads() {
  const { threads, configError, threadsError, hasNextPage } = useLoaderData<typeof loader>();
  const { basePath: integrationBasePath, configState } = useOutletContext<ResendLayoutContext>();
  const { threadId } = useParams();
  const location = useLocation();
  const selectedThreadId = threadId ?? null;
  const basePath = `${integrationBasePath}/threads`;
  const isStartRoute = location.pathname.replace(/\/+$/, "").endsWith("/start");
  const isDetailRoute = Boolean(selectedThreadId || isStartRoute);

  if (configError) {
    return (
      <div className="border border-red-200 bg-red-50 p-space-150 text-sm text-red-600">
        {configError}
      </div>
    );
  }

  if (threadsError) {
    return (
      <div className="border border-red-200 bg-red-50 p-space-150 text-sm text-red-600">
        {threadsError}
      </div>
    );
  }

  const listVisibility = isDetailRoute ? "hidden lg:block" : "block";
  const detailVisibility = isDetailRoute ? "block" : "hidden lg:block";

  return (
    <section className="grid min-w-0 gap-space-150 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.45fr)]">
      <div
        className={`${listVisibility} min-w-0 border border-[color:var(--bo-border)] bg-[var(--bo-panel)] p-space-150`}
      >
        <div className="flex items-center justify-between">
          <div>
            <p className="text-[10px] tracking-[0.24em] text-[var(--bo-muted-2)] uppercase">
              Threads
            </p>
            <h2 className="mt-space-100 text-xl font-semibold text-[var(--bo-fg)]">
              Conversation threads
            </h2>
          </div>
          <span className="border border-[color:var(--bo-border)] bg-[var(--bo-panel-2)] px-space-100 py-space-050 text-[10px] tracking-[0.22em] text-[var(--bo-muted)] uppercase">
            {threads.length} shown
          </span>
        </div>

        <div className="mt-space-150 space-y-space-100">
          <Link
            to={`${basePath}/start`}
            aria-current={isStartRoute ? "page" : undefined}
            className={
              isStartRoute
                ? "block w-full border border-[color:var(--bo-selected-border)] bg-[var(--bo-selected-bg)] px-space-100 py-space-100 text-left text-[var(--bo-fg)] shadow-[var(--bo-selected-shadow)]"
                : "block w-full border border-[color:var(--bo-border)] bg-[var(--bo-panel-2)] px-space-100 py-space-100 text-left text-[var(--bo-muted)] hover:border-[color:var(--bo-border-strong)]"
            }
          >
            <div className="flex items-start justify-between gap-space-100">
              <div>
                <p className="text-sm font-semibold text-[var(--bo-fg)]">Start thread</p>
                <p className="mt-space-050 text-xs text-[var(--bo-muted-2)]">
                  Compose the first message in a new conversation.
                </p>
              </div>
              <span className="border border-[color:var(--bo-border)] bg-[var(--bo-panel)] px-space-100 py-space-050 text-[9px] tracking-[0.22em] text-[var(--bo-muted)] uppercase">
                New
              </span>
            </div>
          </Link>

          {threads.length > 0 ? (
            threads.map((thread) => {
              const isSelected = thread.id === selectedThreadId;
              const subject = thread.subject || "(No subject)";
              const participants = thread.participants.join(", ") || "No participants recorded";
              const preview = thread.lastMessagePreview || "No preview available.";
              const directionLabel = thread.lastDirection
                ? `Last ${thread.lastDirection}`
                : "Activity";

              return (
                <Link
                  key={thread.id}
                  to={`${basePath}/${thread.id}`}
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
                      <p className="mt-space-050 text-xs text-[var(--bo-muted-2)]">
                        {participants}
                      </p>
                    </div>
                    <span className="border border-[color:var(--bo-border)] bg-[var(--bo-panel)] px-space-100 py-space-050 text-[9px] tracking-[0.22em] text-[var(--bo-muted)] uppercase">
                      {thread.messageCount} msg
                    </span>
                  </div>
                  <p className="mt-space-100 text-xs text-[var(--bo-muted)]">{preview}</p>
                  <div className="mt-space-100 flex flex-wrap items-center gap-space-100 text-[11px] text-[var(--bo-muted-2)]">
                    <span>{directionLabel}</span>
                    <span>·</span>
                    <span>{formatTimestamp(thread.lastMessageAt)}</span>
                  </div>
                </Link>
              );
            })
          ) : (
            <div className="border border-[color:var(--bo-border)] bg-[var(--bo-panel-2)] px-space-100 py-space-100 text-sm text-[var(--bo-muted)]">
              No threads yet. Start a thread to send the first message in a new conversation.
            </div>
          )}
        </div>

        {hasNextPage ? (
          <p className="mt-space-150 text-xs text-[var(--bo-muted-2)]">
            Showing the latest 50 threads. Use pagination in the fragment API to load more.
          </p>
        ) : null}
      </div>

      <div
        className={`${detailVisibility} min-w-0 border border-[color:var(--bo-border)] bg-[var(--bo-panel)] p-space-150`}
      >
        <Outlet
          context={{
            threads,
            selectedThreadId,
            isStartRoute,
            basePath,
            configState,
          }}
        />
      </div>
    </section>
  );
}

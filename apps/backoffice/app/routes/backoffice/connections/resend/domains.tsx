import { Link, Outlet, useLoaderData, useOutletContext, useParams } from "react-router";

import type { ResendDomain } from "@fragno-dev/resend-fragment";

import { formatTimestamp } from "../formatting";
import type { Route } from "./+types/domains";
import { resendConnection } from "./connection.server";
import { fetchResendDomains } from "./data";
import {
  formatResendCapability,
  formatResendDomainStatus,
  getResendDomainStatusTone,
} from "./formatting";
import type { ResendLayoutContext } from "./shared";

type ResendDomainsLoaderData = {
  configError: string | null;
  domainsError: string | null;
  domains: ResendDomain[];
  hasMore: boolean;
};

export type ResendDomainsOutletContext = {
  domains: ResendDomain[];
  selectedDomainId: string | null;
  basePath: string;
};

export const middleware: Route.MiddlewareFunction[] = [resendConnection.requireConfigured];

export async function loader({ request, context }: Route.LoaderArgs) {
  const connection = resendConnection.require({ request, context });
  const { configError } = await connection.configuration();
  if (configError) {
    return {
      configError,
      domainsError: null,
      domains: [],
      hasMore: false,
    } satisfies ResendDomainsLoaderData;
  }

  const { domains, hasMore, domainsError } = await fetchResendDomains(
    request,
    context,
    connection.scope,
  );
  return {
    configError: null,
    domainsError,
    domains,
    hasMore,
  } satisfies ResendDomainsLoaderData;
}

export default function BackofficeOrganizationResendDomains() {
  const { domains, hasMore, configError, domainsError } = useLoaderData<typeof loader>();
  const { basePath: integrationBasePath } = useOutletContext<ResendLayoutContext>();
  const { domainId } = useParams();
  const selectedDomainId = domainId ?? null;
  const basePath = `${integrationBasePath}/domains`;
  const isDetailRoute = Boolean(selectedDomainId);

  if (configError) {
    return (
      <div className="border border-red-200 bg-red-50 p-space-150 text-sm text-red-600">
        {configError}
      </div>
    );
  }

  if (domainsError) {
    return (
      <div className="border border-red-200 bg-red-50 p-space-150 text-sm text-red-600">
        {domainsError}
      </div>
    );
  }

  if (!domains.length) {
    return (
      <div className="border border-[color:var(--bo-border)] bg-[var(--bo-panel)] p-space-150 text-sm text-[var(--bo-muted)]">
        No domains available for this Resend API key yet.
      </div>
    );
  }

  const listVisibility = isDetailRoute ? "hidden lg:block" : "block";
  const detailVisibility = isDetailRoute ? "block" : "hidden lg:block";

  return (
    <section className="grid gap-space-150 lg:grid-cols-[1fr_1.35fr]">
      <div
        className={`${listVisibility} border border-[color:var(--bo-border)] bg-[var(--bo-panel)] p-space-150`}
      >
        <div className="flex items-center justify-between">
          <div>
            <p className="text-[10px] tracking-[0.24em] text-[var(--bo-muted-2)] uppercase">
              Domains
            </p>
            <h2 className="mt-space-100 text-xl font-semibold text-[var(--bo-fg)]">
              Configured domains
            </h2>
          </div>
          <span className="border border-[color:var(--bo-border)] bg-[var(--bo-panel-2)] px-space-100 py-space-050 text-[10px] tracking-[0.22em] text-[var(--bo-muted)] uppercase">
            {domains.length} shown
          </span>
        </div>

        <div className="mt-space-150 space-y-space-100">
          {domains.map((domain) => {
            const isSelected = domain.id === selectedDomainId;
            const statusTone = getResendDomainStatusTone(domain.status);
            return (
              <Link
                key={domain.id}
                to={`${basePath}/${domain.id}`}
                aria-current={isSelected ? "page" : undefined}
                className={
                  isSelected
                    ? "block w-full border border-[color:var(--bo-selected-border)] bg-[var(--bo-selected-bg)] px-space-100 py-space-100 text-left text-[var(--bo-fg)] shadow-[var(--bo-selected-shadow)]"
                    : "block w-full border border-[color:var(--bo-border)] bg-[var(--bo-panel-2)] px-space-100 py-space-100 text-left text-[var(--bo-muted)] hover:border-[color:var(--bo-border-strong)]"
                }
              >
                <div className="flex items-start justify-between gap-space-100">
                  <div>
                    <p className="text-sm font-semibold text-[var(--bo-fg)]">{domain.name}</p>
                    <p className="mt-space-050 text-xs text-[var(--bo-muted-2)]">
                      {domain.region} · Added {formatTimestamp(domain.createdAt)}
                    </p>
                  </div>
                  <span
                    className={`border px-space-100 py-space-050 text-[9px] tracking-[0.22em] uppercase ${statusTone}`}
                  >
                    {formatResendDomainStatus(domain.status)}
                  </span>
                </div>
                <div className="mt-space-100 flex flex-wrap items-center gap-space-100 text-[11px] text-[var(--bo-muted-2)]">
                  <span>Sending {formatResendCapability(domain.capabilities.sending)}</span>
                  <span>·</span>
                  <span>Receiving {formatResendCapability(domain.capabilities.receiving)}</span>
                </div>
              </Link>
            );
          })}
        </div>

        {hasMore ? (
          <p className="mt-space-150 text-xs text-[var(--bo-muted-2)]">
            Showing the first 100 domains returned by Resend.
          </p>
        ) : null}
      </div>

      <div
        className={`${detailVisibility} border border-[color:var(--bo-border)] bg-[var(--bo-panel)] p-space-150`}
      >
        <Outlet
          context={{
            domains,
            selectedDomainId,
            basePath,
          }}
        />
      </div>
    </section>
  );
}

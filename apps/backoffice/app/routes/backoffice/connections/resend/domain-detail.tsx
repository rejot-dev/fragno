import { ButtonLink } from "@fragno-private/design-system/controls/button";
import { useLoaderData, useOutletContext, useParams } from "react-router";

import type { ResendDomainRecord } from "@fragno-dev/resend-fragment";

import { formatTimestamp } from "../formatting";
import type { Route } from "./+types/domain-detail";
import { resendConnection } from "./connection.server";
import { fetchResendDomainDetail } from "./data";
import type { ResendDomainsOutletContext } from "./domains";
import {
  formatResendCapability,
  formatResendDomainStatus,
  getResendDomainStatusTone,
} from "./formatting";

type ResendDomainDetailLoaderData = {
  domain: Awaited<ReturnType<typeof fetchResendDomainDetail>>["domain"];
  error: string | null;
};

const recordLabel = (record: ResendDomainRecord) => {
  if (record.record === "Receiving") {
    return "Receiving MX";
  }
  return `${record.record} ${record.type}`;
};

export async function loader({ request, params, context }: Route.LoaderArgs) {
  if (!params.domainId) {
    throw new Response("Not Found", { status: 404 });
  }
  const { scope } = resendConnection.require({ request, context });

  const result = await fetchResendDomainDetail(request, context, scope, params.domainId);
  return {
    domain: result.domain,
    error: result.error,
  } satisfies ResendDomainDetailLoaderData;
}

export default function BackofficeOrganizationResendDomainDetail() {
  const { domain, error } = useLoaderData<typeof loader>();
  const { basePath } = useOutletContext<ResendDomainsOutletContext>();
  const { domainId } = useParams();

  if (!domainId || error || !domain) {
    return (
      <div className="space-y-space-100 text-sm text-[var(--bo-muted)]">
        <p className="text-[10px] tracking-[0.24em] text-[var(--bo-muted-2)] uppercase">
          Domain detail
        </p>
        <p>{error ?? "We could not load that domain."}</p>
        <ButtonLink variant="secondary" to={basePath}>
          Back to domains
        </ButtonLink>
      </div>
    );
  }

  const statusTone = getResendDomainStatusTone(domain.status);
  const receivingRecords = domain.records.filter((record) => record.record === "Receiving");

  return (
    <div className="space-y-space-150">
      <div className="flex flex-wrap items-start justify-between gap-space-100">
        <div>
          <p className="text-[10px] tracking-[0.24em] text-[var(--bo-muted-2)] uppercase">Domain</p>
          <h3 className="mt-space-100 text-xl font-semibold text-[var(--bo-fg)]">{domain.name}</h3>
          <p className="text-xs text-[var(--bo-muted-2)]">ID: {domain.id}</p>
        </div>
        <ButtonLink variant="secondary" to={basePath} className="lg:hidden">
          Back to domains
        </ButtonLink>
      </div>

      <div className="grid gap-space-100 md:grid-cols-2">
        <section className="border border-[color:var(--bo-border)] bg-[var(--bo-panel-2)] p-space-100 text-sm text-[var(--bo-muted)]">
          <p className="text-[10px] tracking-[0.22em] text-[var(--bo-muted-2)] uppercase">Status</p>
          <div className="mt-space-100 flex items-center gap-space-100">
            <span
              className={`border px-space-100 py-space-050 text-[10px] tracking-[0.22em] uppercase ${statusTone}`}
            >
              {formatResendDomainStatus(domain.status)}
            </span>
            <span className="text-xs text-[var(--bo-muted-2)]">{domain.region}</span>
          </div>
          <p className="mt-space-100 text-xs text-[var(--bo-muted-2)]">
            Added <span className="text-[var(--bo-fg)]">{formatTimestamp(domain.createdAt)}</span>
          </p>
        </section>

        <section className="border border-[color:var(--bo-border)] bg-[var(--bo-panel-2)] p-space-100 text-sm text-[var(--bo-muted)]">
          <p className="text-[10px] tracking-[0.22em] text-[var(--bo-muted-2)] uppercase">
            Capabilities
          </p>
          <div className="mt-space-100 space-y-space-100 text-xs text-[var(--bo-muted-2)]">
            <p>
              Sending:{" "}
              <span className="text-[var(--bo-fg)]">
                {formatResendCapability(domain.capabilities.sending)}
              </span>
            </p>
            <p>
              Receiving:{" "}
              <span className="text-[var(--bo-fg)]">
                {formatResendCapability(domain.capabilities.receiving)}
              </span>
            </p>
            <p>
              DNS records: <span className="text-[var(--bo-fg)]">{domain.records.length}</span>
            </p>
          </div>
        </section>
      </div>

      {receivingRecords.length > 0 ? (
        <section className="border border-[color:var(--bo-border)] bg-[var(--bo-panel-2)] p-space-100 text-sm text-[var(--bo-muted)]">
          <p className="text-[10px] tracking-[0.22em] text-[var(--bo-muted-2)] uppercase">
            Receiving setup
          </p>
          <div className="mt-space-100 space-y-space-100">
            {receivingRecords.map((record, index) => (
              <article
                key={`${record.name}-${record.value}-${index}`}
                className="border border-[color:var(--bo-border)] bg-[var(--bo-panel)] p-space-100"
              >
                <div className="flex flex-wrap items-start justify-between gap-space-100">
                  <div>
                    <p className="text-sm font-semibold text-[var(--bo-fg)]">{record.name}</p>
                    <p className="mt-space-050 text-xs text-[var(--bo-muted-2)]">{record.value}</p>
                  </div>
                  <span
                    className={`border px-space-100 py-space-050 text-[9px] tracking-[0.22em] uppercase ${getResendDomainStatusTone(record.status)}`}
                  >
                    {formatResendDomainStatus(record.status)}
                  </span>
                </div>
                <div className="mt-space-100 flex flex-wrap items-center gap-space-100 text-[11px] text-[var(--bo-muted-2)]">
                  <span>{record.type}</span>
                  {record.priority !== undefined ? <span>· Priority {record.priority}</span> : null}
                  <span>· TTL {record.ttl}</span>
                </div>
              </article>
            ))}
          </div>
        </section>
      ) : null}

      <section className="border border-[color:var(--bo-border)] bg-[var(--bo-panel-2)] p-space-100 text-sm text-[var(--bo-muted)]">
        <div className="flex items-center justify-between gap-space-100">
          <p className="text-[10px] tracking-[0.22em] text-[var(--bo-muted-2)] uppercase">
            DNS records
          </p>
          <span className="border border-[color:var(--bo-border)] bg-[var(--bo-panel)] px-space-100 py-space-050 text-[10px] tracking-[0.22em] text-[var(--bo-muted)] uppercase">
            {domain.records.length} total
          </span>
        </div>

        <div className="mt-space-100 space-y-space-100">
          {domain.records.map((record, index) => (
            <article
              key={`${record.record}-${record.name}-${record.value}-${index}`}
              className="border border-[color:var(--bo-border)] bg-[var(--bo-panel)] p-space-100"
            >
              <div className="flex flex-wrap items-start justify-between gap-space-100">
                <div>
                  <p className="text-sm font-semibold text-[var(--bo-fg)]">{recordLabel(record)}</p>
                  <p className="mt-space-050 text-xs text-[var(--bo-muted-2)]">{record.name}</p>
                </div>
                <span
                  className={`border px-space-100 py-space-050 text-[9px] tracking-[0.22em] uppercase ${getResendDomainStatusTone(record.status)}`}
                >
                  {formatResendDomainStatus(record.status)}
                </span>
              </div>

              <div className="mt-space-100 grid gap-space-100 md:grid-cols-2">
                <div>
                  <p className="text-[10px] tracking-[0.22em] text-[var(--bo-muted-2)] uppercase">
                    Value
                  </p>
                  <p className="mt-space-050 text-xs break-all text-[var(--bo-fg)]">
                    {record.value}
                  </p>
                </div>
                <div>
                  <p className="text-[10px] tracking-[0.22em] text-[var(--bo-muted-2)] uppercase">
                    Metadata
                  </p>
                  <div className="mt-space-050 space-y-space-050 text-xs text-[var(--bo-muted-2)]">
                    <p>
                      Type: <span className="text-[var(--bo-fg)]">{record.type}</span>
                    </p>
                    <p>
                      TTL: <span className="text-[var(--bo-fg)]">{record.ttl}</span>
                    </p>
                    {record.priority !== undefined ? (
                      <p>
                        Priority: <span className="text-[var(--bo-fg)]">{record.priority}</span>
                      </p>
                    ) : null}
                    {record.routingPolicy ? (
                      <p>
                        Routing policy:{" "}
                        <span className="text-[var(--bo-fg)]">{record.routingPolicy}</span>
                      </p>
                    ) : null}
                    {record.proxyStatus ? (
                      <p>
                        Proxy status:{" "}
                        <span className="text-[var(--bo-fg)]">{record.proxyStatus}</span>
                      </p>
                    ) : null}
                  </div>
                </div>
              </div>
            </article>
          ))}
        </div>
      </section>
    </div>
  );
}

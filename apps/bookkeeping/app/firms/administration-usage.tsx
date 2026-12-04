import { PageHeading } from "@fragno-private/design-system/layout/page-heading";
import { env } from "cloudflare:workers";
import { Link } from "react-router";

import { requireOrganization } from "../organizations/access.server";
import { organizationPath } from "../organizations/paths";
import { requestedMonth } from "../usage/month";
import { usagePaths } from "../usage/paths";
import { MonthPicker, UsageLevelView } from "../usage/usage-level";
import { WORK_SHOWN, readUsageLevel } from "../usage/usage.server";
import { workRows } from "../usage/work.server";
import type { Route } from "./+types/administration-usage";
import { requireFirmClient } from "./usage.server";

export function meta({ loaderData }: Route.MetaArgs) {
  return [{ title: `Usage · ${loaderData?.administration.name ?? "Administration"}` }];
}

/** What the firm's bookkeeping agent cost in one administration in a month, by piece of work. */
export async function loader({ request, params }: Route.LoaderArgs) {
  const { organization } = await requireOrganization(request, params.slug, "firm");
  const client = await requireFirmClient(request, organization.id, params.client);
  const administration = await env.DIRECTORY.getByName("directory").findAdministration({
    clientId: client.id,
    slug: params.administration,
  });
  if (!administration) {
    throw new Response("This administration does not exist.", { status: 404 });
  }
  const month = requestedMonth(request);
  const booksPath = `${organizationPath(client.kind, client.slug)}/a/${administration.slug}`;
  const level = await readUsageLevel(
    organization.id,
    month,
    [client.id, administration.id],
    WORK_SHOWN,
  );
  return {
    firmName: organization.name,
    clientName: client.name,
    administration: { name: administration.name, path: booksPath },
    month,
    usage: await workRows(level, administration.id, booksPath),
  };
}

export function headers() {
  return { "Cache-Control": "private, no-store" };
}

export default function FirmAdministrationUsage({ loaderData, params }: Route.ComponentProps) {
  const { firmName, clientName, administration, month, usage } = loaderData;
  return (
    <div className="space-y-space-200">
      <PageHeading
        eyebrow={
          <Link
            to={usagePaths.firmClient(params.slug, params.client, month)}
            className="hover:underline"
          >
            {clientName} · Usage
          </Link>
        }
        title={administration.name}
        meta={`What your bookkeeping agent's AI cost ${firmName} in these books, by the documents and bank transactions it proposed bookings for.`}
        actions={
          <>
            <Link
              to={administration.path}
              className="text-sm text-[var(--bo-accent-fg)] hover:underline"
            >
              Open the books
            </Link>
            <MonthPicker month={month} />
          </>
        }
      />
      <UsageLevelView
        view={usage}
        rowsTitle="By work"
        nameLabel="About"
        month={month}
        monthPath={(other) =>
          usagePaths.firmAdministration(params.slug, params.client, params.administration, other)
        }
      />
    </div>
  );
}

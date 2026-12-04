import { PageHeading } from "@fragno-private/design-system/layout/page-heading";
import { env } from "cloudflare:workers";
import { Link } from "react-router";

import { requireOrganization } from "../organizations/access.server";
import { requestedMonth } from "../usage/month";
import { usagePaths } from "../usage/paths";
import { MonthPicker, UsageLevelView } from "../usage/usage-level";
import { NAMED_SHOWN, readUsageLevel } from "../usage/usage.server";
import { administrationRows } from "../usage/work.server";
import type { Route } from "./+types/client-usage";
import { requireFirmClient } from "./usage.server";

export function meta({ loaderData }: Route.MetaArgs) {
  return [{ title: `Usage · ${loaderData?.clientName ?? "Client"}` }];
}

/** What the firm's bookkeeping agent cost for one client in a month, by administration. */
export async function loader({ request, params }: Route.LoaderArgs) {
  const { organization } = await requireOrganization(request, params.slug, "firm");
  const client = await requireFirmClient(request, organization.id, params.client);
  const month = requestedMonth(request);
  const [administrations, level] = await Promise.all([
    env.DIRECTORY.getByName("directory").listAdministrations(client.id),
    readUsageLevel(organization.id, month, [client.id], NAMED_SHOWN),
  ]);
  return {
    firmName: organization.name,
    clientName: client.name,
    month,
    usage: administrationRows(level, administrations, (administration) =>
      usagePaths.firmAdministration(params.slug, client.slug, administration.slug, month),
    ),
  };
}

export function headers() {
  return { "Cache-Control": "private, no-store" };
}

export default function FirmClientUsage({ loaderData, params }: Route.ComponentProps) {
  const { firmName, clientName, month, usage } = loaderData;
  return (
    <div className="space-y-space-200">
      <PageHeading
        eyebrow={
          <Link to={usagePaths.firm(params.slug, month)} className="hover:underline">
            {firmName} · Usage
          </Link>
        }
        title={clientName}
        meta={`What your bookkeeping agent's AI cost ${firmName} for ${clientName}, by administration.`}
        actions={<MonthPicker month={month} />}
      />
      <UsageLevelView
        view={usage}
        rowsTitle="By administration"
        nameLabel="Administration"
        month={month}
        monthPath={(other) => usagePaths.firmClient(params.slug, params.client, other)}
      />
    </div>
  );
}

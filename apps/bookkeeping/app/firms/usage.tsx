import { PageHeading } from "@fragno-private/design-system/layout/page-heading";
import { env } from "cloudflare:workers";

import { requireOrganization } from "../organizations/access.server";
import { requestedMonth } from "../usage/month";
import { usagePaths } from "../usage/paths";
import { MonthPicker, UsageLevelView } from "../usage/usage-level";
import { NAMED_SHOWN, readUsageLevel } from "../usage/usage.server";
import { clientRows } from "../usage/work.server";
import type { Route } from "./+types/usage";

export function meta({ loaderData }: Route.MetaArgs) {
  return [{ title: `Usage · ${loaderData?.firmName ?? "Firm"}` }];
}

/** What the firm's bookkeeping agent cost in a UTC month, by client, in the firm's own ledger. */
export async function loader({ request, params }: Route.LoaderArgs) {
  const { organization } = await requireOrganization(request, params.slug, "firm");
  const month = requestedMonth(request);
  const [clients, level] = await Promise.all([
    env.DIRECTORY.getByName("directory").listClients(organization.id),
    readUsageLevel(organization.id, month, [], NAMED_SHOWN),
  ]);
  return {
    firmName: organization.name,
    month,
    usage: clientRows(level, clients, (client) =>
      usagePaths.firmClient(params.slug, client.slug, month),
    ),
  };
}

export function headers() {
  return { "Cache-Control": "private, no-store" };
}

export default function FirmUsage({ loaderData, params }: Route.ComponentProps) {
  const { firmName, month, usage } = loaderData;
  return (
    <div className="space-y-space-200">
      <PageHeading
        eyebrow={firmName}
        title="Usage"
        meta={`What your bookkeeping agent's AI cost ${firmName}, for each client. What the assistants in a client's books cost is the client's, in its own workspace.`}
        actions={<MonthPicker month={month} />}
      />
      <UsageLevelView
        view={usage}
        rowsTitle="By client"
        nameLabel="Client"
        month={month}
        monthPath={(other) => usagePaths.firm(params.slug, other)}
      />
    </div>
  );
}

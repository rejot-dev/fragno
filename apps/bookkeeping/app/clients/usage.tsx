import { PageHeading } from "@fragno-private/design-system/layout/page-heading";
import { env } from "cloudflare:workers";

import { requestedMonth } from "../usage/month";
import { usagePaths } from "../usage/paths";
import { MonthPicker, UsageLevelView } from "../usage/usage-level";
import { NAMED_SHOWN, readUsageLevel } from "../usage/usage.server";
import { administrationRows } from "../usage/work.server";
import type { Route } from "./+types/usage";
import { requireClientUsage } from "./usage.server";

export function meta({ loaderData }: Route.MetaArgs) {
  return [{ title: `Usage · ${loaderData?.clientName ?? "Workspace"}` }];
}

/** What the client's own assistants cost in a month, by administration, in its own ledger. */
export async function loader({ request, params }: Route.LoaderArgs) {
  const client = await requireClientUsage(request, params.slug);
  const month = requestedMonth(request);
  const [administrations, level] = await Promise.all([
    env.DIRECTORY.getByName("directory").listAdministrations(client.id),
    readUsageLevel(client.id, month, [client.id], NAMED_SHOWN),
  ]);
  return {
    clientName: client.name,
    month,
    usage: administrationRows(level, administrations, (administration) =>
      usagePaths.clientAdministration(client.slug, administration.slug, month),
    ),
  };
}

export function headers() {
  return { "Cache-Control": "private, no-store" };
}

export default function ClientUsage({ loaderData, params }: Route.ComponentProps) {
  const { clientName, month, usage } = loaderData;
  return (
    <div className="space-y-space-200">
      <PageHeading
        eyebrow={clientName}
        title="Usage"
        meta={`What the assistants in your books' AI cost ${clientName}: answering questions in Ask, and looking up company details.`}
        actions={<MonthPicker month={month} />}
      />
      <UsageLevelView
        view={usage}
        rowsTitle="By administration"
        nameLabel="Administration"
        month={month}
        monthPath={(other) => usagePaths.client(params.slug, other)}
      />
    </div>
  );
}

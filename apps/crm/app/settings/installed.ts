import { env } from "cloudflare:workers";
import { redirect } from "react-router";

import { BackofficeUnavailableError, claimInstallation } from "../../workers/backoffice/client";
import { installationOf } from "../../workers/backoffice/connection";
import { requireAdmin } from "../auth/session.server";
import type { Route } from "./+types/installed";
import type { ConnectOutcome } from "./connect-outcome";

function back(outcome: ConnectOutcome) {
  return redirect(`/settings/leyway?connect=${outcome}`);
}

/**
 * Where Leyway's install page returns the admin. The state proves this admin started it; the code
 * proves the Leyway owner approved it; the CRM's client credentials prove the claim comes from the
 * CRM's own server.
 */
export async function loader({ request }: Route.LoaderArgs) {
  const admin = await requireAdmin(request);
  const params = new URL(request.url).searchParams;
  const crm = env.CRM.getByName("crm");
  if (!(await crm.consumeConnectRequest(params.get("state") ?? "", admin.id))) {
    return back("expired");
  }
  if (params.get("error") === "access_denied") {
    return back("cancelled");
  }
  const code = params.get("code");
  if (!code) {
    return back("retry");
  }
  let claimed;
  try {
    claimed = await claimInstallation(env, code);
  } catch (error) {
    if (error instanceof BackofficeUnavailableError) {
      return back("unavailable");
    }
    throw error;
  }
  // An uninstall or reinstall overtook the approval, or the code expired: approve again.
  if (claimed.status === "refused") {
    return back("retry");
  }
  await crm.saveInstallation(installationOf(claimed.installation, admin.name));
  return back("connected");
}

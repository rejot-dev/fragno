import type {
  AppInstallationResourceScope,
  BackofficeAppInstallationClaimResult,
} from "@fragno-dev/backoffice-api/v0/apps";
import type { BackofficePermissionRequirement } from "@fragno-dev/backoffice-api/v0/shared/permissions";

/** The app's permanent name in Leyway, as `backoffice:connect` registers it. */
export const CRM_APP_SLUG = "crm";

/**
 * The CRM is one company's, so the whole deployment is one tenant: the account every installation
 * the CRM claims links to.
 */
export const CRM_TENANT = { id: "crm", label: "CRM" };

/** Where Leyway's install page returns an admin with the code the CRM claims. */
export const INSTALLED_PATH = "/settings/leyway/installed";

/** What the CRM asks each installation for; an owner may grant less. */
export const REQUESTED_PERMISSIONS: BackofficePermissionRequirement[] = [
  // New contacts and follow-up requests reach the organization's automations as events.
  { namespace: "events", permission: "emit" },
  // The CRM installs its agent's package in the organization, and reads which version is there.
  { namespace: "packages", permission: "install" },
  { namespace: "packages", permission: "read" },
  // What the package's follow-up route uses, which installing it approves: the installation must
  // hold it, and it narrows the work the route does for the person who asked.
  { namespace: "pi", permission: "read" },
  { namespace: "pi", permission: "modify" },
  { namespace: "integrations", permission: "read" },
  { namespace: "integrations", permission: "execute" },
];

/** Fired as the installation when someone adds a contact, in the CRM or through Leyway. */
export const CONTACT_CREATED_EVENT = "crm.contact.created";

/** Fired as the admin who asks Leyway to follow up on a contact, with their own authority. */
export const FOLLOW_UP_REQUESTED_EVENT = "crm.contact.follow_up_requested";

/** The installation the CRM claimed, as its claim returned it. */
export type Installation = {
  installationId: string;
  owner: BackofficeAppInstallationClaimResult["owner"];
  grantedPermissions: BackofficePermissionRequirement[];
  resourceScope: AppInstallationResourceScope;
  activation: number;
  connectedAt: string;
  /** The CRM admin who connected it. */
  connectedBy: string;
};

export type LeywayConnection =
  | { status: "not-connected" }
  | { status: "connected"; installation: Installation }
  /** Leyway refused the installation: someone uninstalled it there, or narrowed what it reaches. */
  | { status: "disconnected"; installation: Installation; disconnectedAt: string };

export function installationOf(
  claimed: BackofficeAppInstallationClaimResult,
  connectedBy: string,
): Installation {
  return {
    installationId: claimed.id,
    owner: claimed.owner,
    grantedPermissions: claimed.grantedPermissions,
    resourceScope: claimed.resourceScope,
    activation: claimed.activation,
    connectedAt: new Date().toISOString(),
    connectedBy,
  };
}

/**
 * Whether the installation can fire the CRM's events: it needs `events.emit`, in its owner's own
 * scope, which an installation approved for some projects only does not reach.
 */
export function firesEvents(installation: Installation): boolean {
  return (
    installation.resourceScope.kind === "owner" &&
    installation.grantedPermissions.some(
      ({ namespace, permission }) => namespace === "events" && permission === "emit",
    )
  );
}

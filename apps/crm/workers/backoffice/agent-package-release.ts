import {
  marketplaceListingMetadataSchema,
  marketplacePackageDeclarationSchema,
  marketplaceVersionSchema,
  type MarketplaceListingMetadata,
} from "@fragno-dev/backoffice-api/v0/marketplace";
import type { BackofficePermissionRequirement } from "@fragno-dev/backoffice-api/v0/shared/permissions";
import { z } from "zod";

import { CRM_APP_SLUG } from "./connection";

/** The package's slug in the CRM's Marketplace, and its folder under `marketplace/`. */
const AGENT_PACKAGE_SLUG = "crm-agent";

/** Where the package is installed in the organization's workspace. */
export const AGENT_PACKAGE_ROOT = "/workspace/crm";

/**
 * Where the release's files name the CRM's event source, `app:<its app ID>`, which each Leyway
 * gives it, so the files are published for the Leyway publishing them.
 */
const EVENT_SOURCE_PLACEHOLDER = "{{eventSource}}";

/** What `marketplace/crm-agent/manifest.json` says: the listing, and the version the CRM ships. */
const manifestSchema = z.strictObject({
  slug: z.literal(AGENT_PACKAGE_SLUG),
  metadata: marketplaceListingMetadataSchema,
  version: marketplaceVersionSchema,
});

/**
 * The package the CRM installs in the organization it is connected to: its agent, which works
 * through the CRM's actions, its events, and the route that asks the agent for follow-ups.
 * Published versions never change, so a changed package needs a new version.
 */
export type AgentPackage = {
  version: string;
  metadata: MarketplaceListingMetadata;
  /** What installing it approves: what its declaration says its routes use. */
  permissions: BackofficePermissionRequirement[];
  /** The release's files by path, naming the event source as `EVENT_SOURCE_PLACEHOLDER`. */
  files: Record<string, string>;
};

/**
 * The package as `marketplace/` keeps it: `crm-agent/manifest.json`, naming the version the CRM
 * ships, and that version's files under `crm-agent/package/`. `files` maps paths under
 * `marketplace/` to their content.
 */
export function readAgentPackage(files: Record<string, string>): AgentPackage {
  const manifest = manifestSchema.parse(
    JSON.parse(files[`${AGENT_PACKAGE_SLUG}/manifest.json`] ?? "null"),
  );
  const prefix = `${AGENT_PACKAGE_SLUG}/package/`;
  const release = Object.fromEntries(
    Object.entries(files).flatMap(([path, content]) =>
      path.startsWith(prefix) ? [[path.slice(prefix.length), content]] : [],
    ),
  );
  const declaration = marketplacePackageDeclarationSchema.parse(
    JSON.parse(release[".marketplace/installation.json"] ?? "null"),
  );
  return {
    version: manifest.version,
    metadata: manifest.metadata,
    permissions: declaration.permissions,
    files: release,
  };
}

/** The CRM owns the packages of its Marketplace, so their listing IDs name it by its slug. */
export const AGENT_PACKAGE_LISTING_ID = `app:${CRM_APP_SLUG}#${AGENT_PACKAGE_SLUG}`;

/** The release as `admin.marketplace.publish-app-package` takes it, where the CRM is `appId`. */
export function agentPackageRelease(agentPackage: AgentPackage, appId: string) {
  return {
    appId,
    slug: AGENT_PACKAGE_SLUG,
    version: agentPackage.version,
    metadata: agentPackage.metadata,
    files: Object.fromEntries(
      Object.entries(agentPackage.files).map(([path, content]) => [
        path,
        content.replaceAll(EVENT_SOURCE_PLACEHOLDER, `app:${appId}`),
      ]),
    ),
  };
}

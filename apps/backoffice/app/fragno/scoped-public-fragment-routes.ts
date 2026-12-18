import { backofficeScopePathSegment } from "@leyway/api/v0/shared/scope";
import type { BackofficeContextScope } from "@leyway/api/v0/shared/scope";

export const API_PUBLIC_PREFIX = "/api/http";
export const API_INTERNAL_PREFIX = "/api/api";
export const API_INTERNAL_OAUTH_CALLBACK_PATH = "/api/api/oauth/callback";

export const MCP_PUBLIC_PREFIX = "/api/mcp";
export const MCP_INTERNAL_PREFIX = "/api/mcp";
export const MCP_INTERNAL_OAUTH_CALLBACK_PATH = "/api/mcp/oauth/callback";

export const PROJECT_CONNECTOR_PUBLIC_PREFIX = "/api/connector";
export const PROJECT_CONNECTOR_INTERNAL_PREFIX = "/api/project-connector";

export type ScopedPublicFragmentAddress = {
  baseUrl: string;
  oauthRedirectUri: string;
};

export const appendBackofficeScopeQuery = (url: URL, scope: BackofficeContextScope) => {
  url.searchParams.set("scope", backofficeScopePathSegment(scope));
};

/**
 * The scope segment of a public fragment path, decoded once as written. React Router's params
 * decode it twice, which corrupts segments naming IDs that hold escaped characters.
 */
export function scopedPublicPathSegment(pathname: string, publicPrefix: string): string | null {
  const encoded = pathname.startsWith(`${publicPrefix}/`)
    ? pathname.slice(publicPrefix.length + 1).split("/")[0]
    : undefined;
  if (!encoded) {
    return null;
  }
  try {
    return decodeURIComponent(encoded);
  } catch {
    return null;
  }
}

/** Decodes only the scope segment, preserving the suffix for exact public ingress matching. */
export function scopedPublicFragmentPathSuffix({
  pathname,
  publicPrefix,
  scopePathSegment,
}: {
  pathname: string;
  publicPrefix: string;
  scopePathSegment: string;
}): string | null {
  const prefix = `${publicPrefix}/`;
  if (!pathname.startsWith(prefix)) {
    return null;
  }

  const scopedPath = pathname.slice(prefix.length);
  const separator = scopedPath.indexOf("/");
  const encodedScopeSegment = separator === -1 ? scopedPath : scopedPath.slice(0, separator);
  try {
    if (decodeURIComponent(encodedScopeSegment) !== scopePathSegment) {
      return null;
    }
  } catch {
    return null;
  }

  return separator === -1 ? "" : scopedPath.slice(separator);
}

export const scopedPublicMountPath = ({
  publicPrefix,
  scope,
}: {
  publicPrefix: string;
  scope: BackofficeContextScope;
}) => `${publicPrefix}/${encodeURIComponent(backofficeScopePathSegment(scope))}`;

export const scopedPublicBaseUrlForPathSegment = ({
  baseUrl,
  publicPrefix,
  scopePathSegment,
}: {
  baseUrl: string;
  publicPrefix: string;
  scopePathSegment: string;
}) => {
  const parsed = new URL(baseUrl);
  const mountPath = `${publicPrefix}/${encodeURIComponent(scopePathSegment)}`;
  const trimmedPath = parsed.pathname.replace(/\/+$/, "");
  if (trimmedPath !== mountPath) {
    parsed.pathname = `${trimmedPath}${mountPath}`.replace(/\/+/g, "/");
  }
  parsed.search = "";
  parsed.hash = "";
  return parsed.toString().replace(/\/+$/, "");
};

function requirePublicFragmentOrigin(
  publicOrigin: string | undefined,
  fragmentName: "API" | "MCP" | "Connector",
): string {
  const normalized = publicOrigin?.trim();
  if (!normalized) {
    throw new Error(`${fragmentName} public origin is not configured.`);
  }

  let parsed: URL;
  try {
    parsed = new URL(normalized);
  } catch {
    throw new Error(`${fragmentName} public origin must be a valid HTTP or HTTPS URL.`);
  }
  if (
    (parsed.protocol !== "https:" && parsed.protocol !== "http:") ||
    parsed.username ||
    parsed.password
  ) {
    throw new Error(`${fragmentName} public origin must be a valid HTTP or HTTPS URL.`);
  }
  return normalized;
}

function scopedPublicFragmentAddress({
  publicOrigin,
  publicPrefix,
  scopePathSegment,
}: {
  publicOrigin: string;
  publicPrefix: string;
  scopePathSegment: string;
}): ScopedPublicFragmentAddress {
  const baseUrl = scopedPublicBaseUrlForPathSegment({
    baseUrl: publicOrigin,
    publicPrefix,
    scopePathSegment,
  });
  return {
    baseUrl,
    oauthRedirectUri: `${baseUrl}/oauth/callback`,
  };
}

/** Builds the slug-backed public API addresses outside the ID-backed API object. */
export function apiPublicAddress(
  publicOrigin: string | undefined,
  scopePathSegment: string,
): ScopedPublicFragmentAddress {
  return scopedPublicFragmentAddress({
    publicOrigin: requirePublicFragmentOrigin(publicOrigin, "API"),
    publicPrefix: API_PUBLIC_PREFIX,
    scopePathSegment,
  });
}

/** Builds the slug-backed public MCP addresses outside the ID-backed MCP object. */
export function mcpPublicAddress(
  publicOrigin: string | undefined,
  scopePathSegment: string,
): ScopedPublicFragmentAddress {
  return scopedPublicFragmentAddress({
    publicOrigin: requirePublicFragmentOrigin(publicOrigin, "MCP"),
    publicPrefix: MCP_PUBLIC_PREFIX,
    scopePathSegment,
  });
}

/** Builds the scope-selected OAuth return destination; tools cannot choose arbitrary return URLs. */
export function projectConnectorPublicAddress(
  publicOrigin: string | undefined,
  scopePathSegment: string,
): ScopedPublicFragmentAddress {
  return scopedPublicFragmentAddress({
    publicOrigin: requirePublicFragmentOrigin(publicOrigin, "Connector"),
    publicPrefix: PROJECT_CONNECTOR_PUBLIC_PREFIX,
    scopePathSegment,
  });
}

/**
 * Allows only one scoped OAuth callback path on the configured Backoffice public origin. A route
 * that names its return passes `returnSegment`, which then requires exactly one more path segment
 * after the callback and accepts only the segments it approves.
 */
export function isScopedPublicOAuthRedirectUriAllowed({
  publicOrigin,
  publicPrefix,
  redirectUri,
  returnSegment,
}: {
  publicOrigin: string | undefined;
  publicPrefix: string;
  redirectUri: URL;
  returnSegment?: (segment: string) => boolean;
}): boolean {
  let configuredPublicUrl: URL;
  try {
    configuredPublicUrl = new URL(publicOrigin ?? "");
  } catch {
    return false;
  }

  if (
    (configuredPublicUrl.protocol !== "http:" && configuredPublicUrl.protocol !== "https:") ||
    configuredPublicUrl.username ||
    configuredPublicUrl.password ||
    redirectUri.origin !== configuredPublicUrl.origin ||
    redirectUri.username ||
    redirectUri.password ||
    redirectUri.search ||
    redirectUri.hash
  ) {
    return false;
  }

  let callbackPath = redirectUri.pathname;
  if (returnSegment) {
    const separator = callbackPath.lastIndexOf("/");
    if (!returnSegment(callbackPath.slice(separator + 1))) {
      return false;
    }
    callbackPath = callbackPath.slice(0, separator);
  }

  const configuredPath = configuredPublicUrl.pathname.replace(/\/+$/, "");
  const callbackPrefix = `${configuredPath}${publicPrefix}/`.replace(/\/+/g, "/");
  const callbackSuffix = "/oauth/callback";
  if (!callbackPath.startsWith(callbackPrefix) || !callbackPath.endsWith(callbackSuffix)) {
    return false;
  }

  const scopePathSegment = callbackPath.slice(callbackPrefix.length, -callbackSuffix.length);
  return scopePathSegment.length > 0 && !scopePathSegment.includes("/");
}

/**
 * Where Backoffice serves the Client ID Metadata Document for an MCP OAuth callback: beside it, so
 * each scope is its own client. Authorization servers fetch the document, which needs HTTPS, so a
 * local origin serves none and servers register a client instead.
 */
export function mcpOAuthClientMetadataUrl(redirectUri: URL): URL | null {
  if (redirectUri.protocol !== "https:") {
    return null;
  }
  const url = new URL(redirectUri);
  url.pathname = url.pathname.replace(/\/oauth\/callback$/, "/oauth/client-metadata.json");
  return url;
}

// A Connector consent started in the Connect wizard returns one segment deeper, under `connect/`.
// The callback confirms it like any other, then resumes the wizard instead of opening the connection.
const CONNECT_RETURN_PATH = /\/oauth\/callback\/connect\/([^/]+)$/;

/** Where a consent for the connection `returnSegment` names returns, given what started it. */
export function projectConnectorReturnUri({
  oauthRedirectUri,
  returnSegment,
  returnTo,
}: {
  oauthRedirectUri: string;
  returnSegment: string;
  returnTo: "integrations" | "connect";
}): string {
  return returnTo === "connect"
    ? `${oauthRedirectUri}/connect/${returnSegment}`
    : `${oauthRedirectUri}/${returnSegment}`;
}

/** The segment naming a return's connection and what started it, or null for another path. */
export function projectConnectorReturn(
  suffix: string,
): { segment: string; returnTo: "integrations" | "connect" } | null {
  const connect = CONNECT_RETURN_PATH.exec(suffix);
  if (connect?.[1] !== undefined) {
    return { segment: connect[1], returnTo: "connect" };
  }
  const plain = /^\/oauth\/callback\/([^/]+)$/.exec(suffix);
  return plain?.[1] === undefined ? null : { segment: plain[1], returnTo: "integrations" };
}

/**
 * Allows the Connector's returns: a connection's callback, either directly or under `connect/`, on
 * any origin the app is served on, as a return goes back to the one its consent started on.
 */
export function isProjectConnectorReturnUriAllowed({
  appOrigins,
  redirectUri,
  returnSegment,
}: {
  appOrigins: readonly string[];
  redirectUri: URL;
  returnSegment: (segment: string) => boolean;
}): boolean {
  const callbackUri = new URL(redirectUri);
  callbackUri.pathname = redirectUri.pathname.replace(CONNECT_RETURN_PATH, "/oauth/callback/$1");
  return appOrigins.some((publicOrigin) =>
    isScopedPublicOAuthRedirectUriAllowed({
      publicOrigin,
      publicPrefix: PROJECT_CONNECTOR_PUBLIC_PREFIX,
      redirectUri: callbackUri,
      returnSegment,
    }),
  );
}

/** Builds the externally reachable URL for one API webhook endpoint. */
export function apiWebhookPublicUrl(publicBaseUrl: string, endpointId: string): string {
  return `${publicBaseUrl}/webhooks/endpoints/${encodeURIComponent(endpointId)}/events`;
}

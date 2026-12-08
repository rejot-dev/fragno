import type {
  OAuthClientProvider,
  OAuthDiscoveryState,
  OAuthClientInformationMixed,
  OAuthClientMetadata,
  OAuthTokens,
} from "@modelcontextprotocol/client";

/**
 * A client as stored, with how it was obtained. Registration may issue a URL-shaped client ID too,
 * so the ID alone does not tell a metadata document's URL from a registered client.
 */
export type StoredOAuthClient = {
  source: "configuration" | "registration" | "metadata-document";
  information: OAuthClientInformationMixed;
};

export interface OAuthProviderSnapshot {
  serverId: string;
  endpointUrl: string;
  redirectUrl?: string;
  scope?: string;
  stateId?: string;
  clientId?: string;
  clientSecret?: string;
  clientName?: string;
  /**
   * Set when starting consent, which chooses the client against freshly discovered metadata:
   * `clientMetadataUrl` is the URL client ID to use where the server accepts one.
   */
  startingConsent?: { clientMetadataUrl: string | null };
  clientInformation?: StoredOAuthClient;
  tokens?: OAuthTokens;
  discoveryState?: OAuthDiscoveryState;
  flow?: "authorization_code" | "client_credentials";
  oauthState?: {
    id: string;
    codeVerifier: string;
    redirectUri: string;
    scope?: string;
    expiresAt: Date;
    consumedAt?: Date | null;
  };
}

export interface OAuthProviderChanges {
  authorizationUrl?: URL;
  clientInformation?: StoredOAuthClient;
  tokens?: OAuthTokens;
  discoveryState?: OAuthDiscoveryState;
  oauthState?: {
    id: string;
    codeVerifier: string;
    redirectUri: string;
    scope?: string;
    expiresAt: Date;
  };
  consumeStateId?: string;
  /** The server rejected the stored tokens, so they must be removed unless new ones were saved. */
  tokensInvalidated?: boolean;
  /** The server rejected the registered client, so it must be removed unless a new one was saved. */
  clientInvalidated?: boolean;
  /** The discovered metadata failed, so it must be removed unless it was discovered again. */
  discoveryInvalidated?: boolean;
}

export class BufferedOAuthClientProvider implements OAuthClientProvider {
  readonly changes: OAuthProviderChanges = {};

  constructor(private readonly snapshot: OAuthProviderSnapshot) {}

  get redirectUrl() {
    return this.snapshot.redirectUrl;
  }

  get clientMetadataUrl() {
    return this.snapshot.startingConsent?.clientMetadataUrl ?? undefined;
  }

  get clientMetadata(): OAuthClientMetadata {
    if (this.snapshot.flow === "client_credentials") {
      return {
        redirect_uris: [],
        token_endpoint_auth_method: "client_secret_basic",
        grant_types: ["client_credentials"],
        client_name: this.snapshot.clientName ?? "Fragno MCP Fragment",
        scope: this.snapshot.scope,
      };
    }
    return {
      redirect_uris: this.snapshot.redirectUrl ? [this.snapshot.redirectUrl] : [],
      token_endpoint_auth_method: this.snapshot.clientSecret ? "client_secret_basic" : "none",
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      client_name: this.snapshot.clientName ?? "Fragno MCP Fragment",
      scope: this.snapshot.scope,
    };
  }

  state() {
    if (!this.snapshot.stateId) {
      throw new Error("OAuth state is required to start authorization");
    }
    return this.snapshot.stateId;
  }

  clientInformation() {
    // Preserve the SDK's issuer stamp instead of rebuilding static credentials after discovery.
    if (this.changes.clientInformation) {
      return this.changes.clientInformation.information;
    }
    if (this.snapshot.clientId) {
      const information = {
        client_id: this.snapshot.clientId,
        client_secret: this.snapshot.clientSecret,
      };
      this.changes.clientInformation = { source: "configuration", information };
      return information;
    }
    const stored = this.storedClient();
    const consent = this.snapshot.startingConsent;
    if (stored && consent && !this.#suitsServer(stored, consent)) {
      // Returning nothing makes the SDK use the URL client ID or register a client.
      return undefined;
    }
    return stored?.information;
  }

  /** The client to store: the one saved since the snapshot, else the snapshot's unless rejected. */
  storedClient() {
    return (
      this.changes.clientInformation ??
      (this.changes.clientInvalidated ? undefined : this.snapshot.clientInformation)
    );
  }

  /**
   * Whether a stored client still suits how the server identifies clients. A server that accepts
   * URL client IDs may drop the clients it registered, as Moneybird did, while the URL keeps
   * working; one that stops accepting them rejects a URL client ID. The SDK discovers the server
   * before it reads the client, so this sees the server's current metadata.
   */
  #suitsServer(stored: StoredOAuthClient, consent: { clientMetadataUrl: string | null }) {
    const acceptsDocuments =
      this.discoveryState()?.authorizationServerMetadata?.client_id_metadata_document_supported ===
      true;
    if (acceptsDocuments && consent.clientMetadataUrl !== null) {
      return (
        stored.source === "metadata-document" &&
        stored.information.client_id === consent.clientMetadataUrl
      );
    }
    return acceptsDocuments || stored.source !== "metadata-document";
  }

  saveClientInformation(information: OAuthClientInformationMixed) {
    this.changes.clientInformation = { source: this.#sourceOf(information), information };
  }

  /** The SDK saves a client it chose, or stamps its issuer onto the one it read, which keeps its source. */
  #sourceOf(information: OAuthClientInformationMixed): StoredOAuthClient["source"] {
    if (information.client_id === this.snapshot.clientId) {
      return "configuration";
    }
    const read = this.storedClient();
    if (read?.information.client_id === information.client_id) {
      return read.source;
    }
    return information.client_id === this.clientMetadataUrl ? "metadata-document" : "registration";
  }

  tokens() {
    return (
      this.changes.tokens ?? (this.changes.tokensInvalidated ? undefined : this.snapshot.tokens)
    );
  }

  saveTokens(tokens: OAuthTokens) {
    this.changes.tokens = tokens;
  }

  redirectToAuthorization(authorizationUrl: URL) {
    this.changes.authorizationUrl = authorizationUrl;
  }

  saveCodeVerifier(codeVerifier: string) {
    if (this.snapshot.flow === "client_credentials") {
      return;
    }
    if (!this.snapshot.stateId || !this.snapshot.redirectUrl) {
      throw new Error("OAuth state and redirect URL are required");
    }
    this.changes.oauthState = {
      id: this.snapshot.stateId,
      codeVerifier,
      redirectUri: this.snapshot.redirectUrl,
      scope: this.snapshot.scope,
      expiresAt: new Date(Date.now() + 10 * 60 * 1000),
    };
  }

  codeVerifier() {
    if (this.snapshot.flow === "client_credentials") {
      throw new Error("codeVerifier is not used for client_credentials flow");
    }
    const state = this.snapshot.oauthState;
    if (!state || state.consumedAt) {
      throw new Error("Invalid OAuth state");
    }
    if (state.expiresAt.getTime() < Date.now()) {
      throw new Error("OAuth state expired");
    }
    return state.codeVerifier;
  }

  saveDiscoveryState(state: OAuthDiscoveryState) {
    this.changes.discoveryState = state;
  }

  discoveryState() {
    return (
      this.changes.discoveryState ??
      (this.changes.discoveryInvalidated ? undefined : this.snapshot.discoveryState)
    );
  }

  /**
   * The SDK retries authorization right after invalidating, so later reads skip what it dropped:
   * retrying a rejected client or token fails the same way. A configured client is configuration,
   * not a registration, so it is kept. The code verifier lives in the pending OAuth state, which
   * the callback consumes either way.
   */
  invalidateCredentials(scope: "all" | "client" | "tokens" | "verifier" | "discovery") {
    if (scope === "all" || scope === "tokens") {
      this.changes.tokens = undefined;
      this.changes.tokensInvalidated = true;
    }
    if (scope === "all" || scope === "client") {
      this.changes.clientInformation = undefined;
      this.changes.clientInvalidated = true;
    }
    if (scope === "all" || scope === "discovery") {
      this.changes.discoveryState = undefined;
      this.changes.discoveryInvalidated = true;
    }
  }

  prepareTokenRequest(scope?: string) {
    if (this.snapshot.flow !== "client_credentials") {
      return undefined;
    }
    const params = new URLSearchParams({ grant_type: "client_credentials" });
    if (scope) {
      params.set("scope", scope);
    }
    return params;
  }

  consumeState() {
    if (this.snapshot.stateId) {
      this.changes.consumeStateId = this.snapshot.stateId;
    }
  }
}

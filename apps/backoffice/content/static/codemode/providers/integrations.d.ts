// External service connections: set up, inspect, run actions, generate typed clients. Read for any third-party service.
type IntegrationsCodemodeProvider = {
  /**
   * Discover available services and unconfigured services in the selected scope. Service availability does not prove live health.
   * Requires `integrations.read`.
   * @remarks Read-only.
   */
  discover(): Promise<IntegrationsDiscoverOutput>;
  /**
   * List existing configured connections in the selected scope, one cursor page at a time. Deterministic IDs reuse source-owned identities; configuration does not imply live access.
   * Requires `integrations.read`.
   * @remarks Read-only.
   */
  list(input: IntegrationsListInput): Promise<IntegrationsListOutput>;
  /**
   * Inspect source-owned connection configuration, its stored non-secret settings, and available evidence without performing a live health check. The connection ID resolves only within the selected scope.
   * Requires `integrations.read`.
   * @remarks Read-only.
   */
  get(input: IntegrationsGetInput): Promise<IntegrationsGetOutput>;
  /**
   * Read current requirements or submit input for a deterministic connection address. Setup is source-owned; this operation retains no attempt state or independent binding. Ready connections keep their configuration and credentials; reconfigure replaces them. Input may move setup to another address the same source derives from it, such as a new connection name; the progress names the address it describes.
   * Requires `integrations.manage`.
   * @remarks Writes without overwriting or deleting; idempotent; reaches outside systems.
   */
  setup(input: IntegrationsSetupInput): Promise<IntegrationsSetupOutput>;
  /**
   * Read replacement requirements or submit replacement configuration or credentials for an existing connection. Build the replacement from integrations.get settings so unchanged values carry over. Submission replaces source-owned state; continue with setup checks until ready. A missing connection needs setup.
   * Requires `integrations.manage`.
   * @remarks Can overwrite, delete, or stop things; reaches outside systems.
   */
  reconfigure(input: IntegrationsReconfigureInput): Promise<IntegrationsReconfigureOutput>;
  /**
   * Remove a connection's source-owned configuration and credentials in the selected scope. The address stays valid for a later setup. Requires confirm to repeat the connection ID.
   * Requires `integrations.manage`.
   * @remarks Can overwrite, delete, or stop things; idempotent; reaches outside systems.
   */
  disconnect(input: IntegrationsDisconnectInput): Promise<IntegrationsDisconnectOutput>;
  /**
   * Record every configured connection's current state in the selected scope as an integrations.connection.ready or connection.unavailable event, for connections that existed before those events were recorded. Routes on those events run for each new event. Events carry each connection's name and auth method. A rerun records a connection again only when its state, name, or auth method differs from every earlier backfill of it, so a rerun adds names to connections recorded before events carried them. A connection whose service presents itself, such as an MCP server with a title or icon, is also recorded as connection.described when that changed. A connection last recorded ready or unavailable at an address no source owns anymore, because its integration was removed, is recorded as connection.disconnected, once.
   * Requires `integrations.manage`.
   * @remarks Writes without overwriting or deleting; idempotent.
   */
  backfillConnectionEvents(): Promise<IntegrationsBackfillConnectionEventsOutput>;
  /**
   * Discover the selected connection's supported actions and authoritative input/output contracts without executing them. Never infer schemas from action IDs.
   * Requires `integrations.read`.
   * @remarks Read-only.
   */
  actions(input: IntegrationsActionsInput): Promise<IntegrationsActionsOutput>;
  /**
   * Execute an explicit connection action with JSON input/output, validated against its live contracts (input only for input-checked actions) and service permissions. Unchecked actions run only with unchecked: true. Binary inputs are schema-declared byte arrays; results retain the action's domain and asynchronous semantics.
   * Requires `integrations.execute`.
   * @remarks Can overwrite, delete, or stop things; reaches outside systems.
   */
  execute(input: IntegrationsExecuteInput): Promise<IntegrationsExecuteOutput>;
  /**
   * Ask the user for a connection's secrets in a form card in your reply, then submit them with input as setup or reconfigure. Secrets reach a connection only this way, never through the conversation. Name only fields from the check's secretFields, and leave them out of input.
   * Requires `integrations.manage`.
   * @remarks Writes without overwriting or deleting.
   */
  requestInput(input: IntegrationsRequestInputInput): Promise<IntegrationsRequestInputOutput>;
  /**
   * Write a JavaScript module with one typed async function per action of the selected connection, for codemode and saved modules to import. Each function calls integrations.execute; its JSDoc types snapshot the action contracts, so regenerate after the connection's actions change.
   * Requires `integrations.read` and `upload.modify`.
   * @remarks Can overwrite, delete, or stop things; idempotent.
   */
  generateClient(input: IntegrationsGenerateClientInput): Promise<IntegrationsGenerateClientOutput>;
  /**
   * Perform explicit supported live checks without authorizing the connection or executing service actions. Return timestamped evidence, not blanket health or retained verification state.
   * Requires `integrations.manage`.
   * @remarks Writes without overwriting or deleting; idempotent; reaches outside systems.
   */
  verify(input: IntegrationsVerifyInput): Promise<IntegrationsVerifyOutput>;
};
declare const integrations: IntegrationsCodemodeProvider;

type IntegrationOverview = {
  id: IntegrationId;
  label: string;
  description: string;
  /** The service's logo; null when it has none and clients draw a generic mark. */
  iconUrl: string | null;
  /** Broad application categories shared across services, most specific first. Clients group a service under its first category. */
  categories: {
    id: string;
    label: string;
  }[];
  /** Singleton means one scoped configuration; multiple means separately selectable connections. Credentials remain in their existing service-owned stores. */
  connectionCardinality: "singleton" | "multiple";
  availability: IntegrationAvailability;
  /** Known named setup targets, including unconfigured fixed slots; never invented account or attempt IDs. */
  setupTargets: IntegrationConnectionSetupTarget[];
  /** Source-specific activity events; declared identities do not prove live event delivery. Connection state changes arrive for every service as source integrations, keyed by subject.connectionId. */
  automationEvents: {
    source: string;
    eventType: string;
  }[];
};
type IntegrationId = string;
type IntegrationAvailability =
  | {
      status: "available";
    }
  | {
      status: "unavailable";
      reason: string;
    };
type IntegrationConnectionSetupTarget = {
  kind: "connection";
  connectionId: IntegrationConnectionId;
};
type IntegrationConnectionId = string;
type ConfiguredIntegrationConnection = {
  configuration: {
    status: "configured";
  };
  authorization: IntegrationAuthorizationStatus;
  /** Supported checks distinguish missing evidence from actual timestamped results; saved configuration alone proves no live health. */
  checks: IntegrationVerificationCheck[];
  nextSteps: string[];
  connectionId: IntegrationConnectionId;
  integrationId: IntegrationId;
  name: string;
  /** Null while nothing stored at the address chooses a method, such as before API setup. */
  authMethod: IntegrationAuthMethod | null;
};
type IntegrationAuthorizationStatus =
  | {
      status: "not-required" | "not-checked" | "missing" | "expired";
    }
  | {
      /** Credentials or confirmed consent exist; this does not prove live service access. */
      status: "available";
    };
type IntegrationVerificationCheck =
  | {
      id: string;
      label: string;
      status: "not-checked";
      reason: string;
    }
  | {
      id: string;
      label: string;
      status: "passed" | "failed";
      /** Time of the actual check, not configuration storage. */
      checkedAt: string;
      message: string;
    };
type IntegrationAuthMethod =
  | "none"
  | "api-key"
  | "bearer"
  | "basic"
  | "client-credentials"
  | "oauth"
  | "signature"
  | "app-installation";
type InspectedIntegrationConnection = {
  configuration: IntegrationConfigurationStatus;
  authorization: IntegrationAuthorizationStatus;
  /** Supported checks distinguish missing evidence from actual timestamped results; saved configuration alone proves no live health. */
  checks: IntegrationVerificationCheck[];
  nextSteps: string[];
  connectionId: IntegrationConnectionId;
  integrationId: IntegrationId;
  name: string;
  /** Null while nothing stored at the address chooses a method, such as before API setup. */
  authMethod: IntegrationAuthMethod | null;
  /** Stored values that are not secret, shaped like this connection's reconfigure input. Start a replacement from them, change what was asked, and supply secrets and omitted fields again. Null when the source takes no replacement or nothing is stored. */
  settings: IntegrationConnectionSettings;
};
type IntegrationConfigurationStatus =
  | {
      status: "missing";
      missingFields: string[];
    }
  | {
      status: "configured";
    };
type IntegrationConnectionSettings = {
  [key: string]: JsonValue;
} | null;
type JsonValue =
  | null
  | boolean
  | number
  | string
  | JsonValue[]
  | {
      [key: string]: JsonValue;
    };
type IntegrationSetupProgress =
  | {
      connectionId: IntegrationConnectionId;
      status: "needs-input";
      instructions: string;
      inputSchema: IntegrationJsonSchema;
      /** Secret property names for input controls, as dot-separated paths when nested; never secret values. */
      secretFields: string[];
    }
  | {
      connectionId: IntegrationConnectionId;
      status: "needs-authorization";
      instructions: string;
      authorizationUrl: string;
    }
  | {
      connectionId: IntegrationConnectionId;
      status: "pending";
      message: string;
    }
  | {
      connectionId: IntegrationConnectionId;
      status: "ready";
    }
  | {
      connectionId: IntegrationConnectionId;
      status: "blocked" | "expired";
      reason: string;
    };
type IntegrationJsonSchema =
  | boolean
  | {
      [key: string]: unknown;
    };
type IntegrationDisconnectResult = {
  connectionId: IntegrationConnectionId;
  /** Not-configured means nothing was stored at this address in the selected scope. */
  status: "disconnected" | "not-configured";
};
type IntegrationConnectionEventsBackfillResult = {
  connections: {
    connectionId: IntegrationConnectionId;
    service: IntegrationId;
    state: "ready" | "unavailable" | "disconnected";
  }[];
};
type IntegrationAction = {
  /** Action identity returned by actions for this connection. */
  id: string;
  label: string;
  description: string;
  hints: ActionHints;
  validation: IntegrationActionValidation;
  inputSchema: IntegrationJsonSchema;
  /** Describes the action's own result, including any asynchronous job handle. */
  outputSchema: IntegrationJsonSchema;
};
type ActionHints = {
  effect:
    | {
        kind: "unstated";
      }
    | {
        /** Changes nothing. */
        kind: "reads";
      }
    | {
        kind: "writes";
        /** Whether it can overwrite, delete, or stop something; null when unstated. */
        destructive: boolean | null;
        /** Whether repeating the same call changes nothing more; null when unstated. */
        idempotent: boolean | null;
      };
  /** Whether it reaches systems outside the service; null when unstated. */
  external: boolean | null;
};
type IntegrationActionValidation =
  | {
      kind: "checked" | "input-checked";
    }
  | {
      kind: "unchecked";
      /** Why the published schemas cannot be validated. */
      reason: string;
    };
type IntegrationInputRequest = {
  /** The form's workflow run, shown as a card in your reply. Its instance.completed event carries the setup progress as output. */
  instanceId: string;
};
type IntegrationClient = {
  path: string;
  exports: {
    /** Exported function name. */
    name: string;
    /** Action the function executes. */
    actionId: string;
  }[];
};
type IntegrationConnection = {
  configuration: IntegrationConfigurationStatus;
  authorization: IntegrationAuthorizationStatus;
  /** Supported checks distinguish missing evidence from actual timestamped results; saved configuration alone proves no live health. */
  checks: IntegrationVerificationCheck[];
  nextSteps: string[];
  connectionId: IntegrationConnectionId;
  integrationId: IntegrationId;
  name: string;
  /** Null while nothing stored at the address chooses a method, such as before API setup. */
  authMethod: IntegrationAuthMethod | null;
};
type IntegrationsDiscoverOutput = IntegrationOverview[];
type IntegrationsListInput = {
  /** Null starts the scoped listing; use the returned next cursor. */
  cursor: string | null;
};
type IntegrationsListOutput = {
  connections: ConfiguredIntegrationConnection[];
  /** Sources that failed to list in this page. Their connections are missing from the listing, not removed; list again later. */
  unavailableSources: {
    /** Addresses the source owns: `namespace#` for a whole namespace, or one exact connection ID. */
    source: string;
    reason: string;
  }[];
  /** Null means all configured integrations in this scope have been listed. */
  cursor: string | null;
};
type IntegrationsGetInput = {
  connectionId: IntegrationConnectionId;
};
type IntegrationsGetOutput = InspectedIntegrationConnection;
type IntegrationsSetupInput =
  | {
      /** Read authoritative setup state; user confirmation is not proof of consent. */
      kind: "check";
      connectionId: IntegrationConnectionId;
    }
  | {
      kind: "input";
      /** Direct JSON setup input validated against the source's current requirements. Null is a submitted value, never a check sentinel. */
      input: JsonValue;
      connectionId: IntegrationConnectionId;
    };
type IntegrationsSetupOutput = IntegrationSetupProgress;
type IntegrationsReconfigureInput =
  | {
      /** Read authoritative setup state; user confirmation is not proof of consent. */
      kind: "check";
      connectionId: IntegrationConnectionId;
    }
  | {
      kind: "input";
      /** Direct JSON setup input validated against the source's current requirements. Null is a submitted value, never a check sentinel. */
      input: JsonValue;
      connectionId: IntegrationConnectionId;
    };
type IntegrationsReconfigureOutput = IntegrationSetupProgress;
type IntegrationsDisconnectInput = {
  connectionId: IntegrationConnectionId;
  /** Repeat connectionId to confirm removing its source-owned configuration and credentials. */
  confirm: IntegrationConnectionId;
};
type IntegrationsDisconnectOutput = IntegrationDisconnectResult;
type IntegrationsBackfillConnectionEventsOutput = IntegrationConnectionEventsBackfillResult;
type IntegrationsActionsInput = {
  connectionId: IntegrationConnectionId;
};
type IntegrationsActionsOutput = IntegrationAction[];
type IntegrationsExecuteInput = {
  connectionId: IntegrationConnectionId;
  actionId: string;
  /** JSON action input, validated against the live action schema before the action runs (by Backoffice, or by the service for input-checked actions). Binary inputs use schema-declared byte arrays of integers 0–255, never ArrayBuffer or typed arrays; implementations convert them privately. */
  input: JsonValue;
  /** Required to run an action whose validation is unchecked: its input and output skip validation and the service alone rejects bad input. Checked and input-checked actions validate regardless. */
  unchecked?: boolean;
};
type IntegrationsExecuteOutput = JsonValue;
type IntegrationsRequestInputInput = {
  connectionId: IntegrationConnectionId;
  /** setup for a connection the check reports needs-input, reconfigure to replace an existing connection's configuration and credentials. */
  operation: "setup" | "reconfigure";
  /** Every input value except the secrets, such as baseUrl, type, location, and parameter. The submitted secrets join them. */
  input: {
    [key: string]: JsonValue;
  };
  /** The form's heading and submit label, such as Connect GIPHY. */
  title: string;
  secrets: {
    /** A field from the check's secretFields. */
    field: string;
    label: string;
    /** Where the user creates the value, with that page's URL from the provider's documentation. */
    description: string;
  }[];
};
type IntegrationsRequestInputOutput = IntegrationInputRequest;
type IntegrationsGenerateClientInput = {
  connectionId: IntegrationConnectionId;
  /** Absolute path of the .js module to write under /workspace. Only a module this operation generated is replaced. */
  out: string;
};
type IntegrationsGenerateClientOutput = IntegrationClient;
type IntegrationsVerifyInput = {
  connectionId: IntegrationConnectionId;
};
type IntegrationsVerifyOutput = IntegrationConnection;

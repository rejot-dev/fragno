// Installed apps: review, install, grants, action approval, uninstall. Read to install or manage an app.
type AppsCodemodeProvider = {
  /**
   * Review a registered app's requested permissions and declared actions before approving an installation.
   * Requires `apps.read`.
   * @remarks Read-only.
   */
  get(input: AppsGetInput): Promise<AppsGetOutput>;
  /**
   * Approve an app installation in the selected organization or personal scope, limited to explicit permissions and resources, and approve the app's declared actions at the reviewed revision. Installer identity comes from the authenticated user.
   * Requires `apps.manage`.
   * @remarks Can overwrite, delete, or stop things; idempotent.
   */
  install(input: AppsInstallInput): Promise<AppsInstallOutput>;
  /**
   * Inspect one app installation in the selected organization or personal scope, including approved grants.
   * Requires `apps.read`.
   * @remarks Read-only.
   */
  getInstallation(input: AppsGetInstallationInput): Promise<AppsGetInstallationOutput>;
  /**
   * List the selected organization's or personal scope's active and uninstalled apps using cursor pagination. Does not expose other owners or OAuth credentials.
   * Requires `apps.read`.
   * @remarks Read-only.
   */
  listInstallations(input: AppsListInstallationsInput): Promise<AppsListInstallationsOutput>;
  /**
   * Replace an active installation's approved permissions and resources. Takes effect immediately, including for issued app credentials. Does not change installer attribution.
   * Requires `apps.manage`.
   * @remarks Can overwrite, delete, or stop things; idempotent.
   */
  updateInstallation(input: AppsUpdateInstallationInput): Promise<AppsUpdateInstallationOutput>;
  /**
   * Approve an app's current action declaration for the selected owner's installation, so its new and changed actions run. Only needed when the app's changeApproval is installation.
   * Requires `apps.manage`.
   * @remarks Writes without overwriting or deleting; idempotent.
   */
  approveInstallationActions(
    input: AppsApproveInstallationActionsInput,
  ): Promise<AppsApproveInstallationActionsOutput>;
  /**
   * Uninstall an app in the selected organization or personal scope, clearing approved grants and its linked account while retaining installation identity. Immediately invalidates app credentials. Does not revoke personal OAuth consent.
   * Requires `apps.manage`.
   * @remarks Can overwrite, delete, or stop things; idempotent.
   */
  uninstall(input: AppsUninstallInput): Promise<AppsUninstallOutput>;
};
declare const apps: AppsCodemodeProvider;

type BackofficeApp = {
  id: string;
  /** Unique, permanent name for the app; its integration connection is app#<slug>, e.g. app#bookkeeping. */
  slug: string;
  oauthClientId: string;
  requestedPermissions: BackofficePermissionRequirement[];
  requestedMemberReach: AppMemberReach;
  actions: AppActionsDeclaration;
  /** Increments whenever the app's action declaration changes. */
  actionsRevision: number;
  trust: AppTrust;
  /** ISO 8601 datetime string. */
  createdAt: string;
};
type BackofficePermissionRequirement =
  | {
      namespace: "account";
      permission: "read" | "manage";
    }
  | {
      namespace: "admin";
      permission:
        | "apps.manage"
        | "apps.read"
        | "oauth-clients.manage"
        | "oauth-clients.read"
        | "access-codes.manage"
        | "organizations.manage"
        | "users.manage";
    }
  | {
      namespace: "apps";
      permission: "read" | "manage";
    }
  | {
      namespace: "billing";
      permission: "read" | "readAllocations" | "readUsage";
    }
  | {
      namespace: "cloudflare";
      permission: "browserRun";
    }
  | {
      namespace: "connections";
      permission: "manage" | "read";
    }
  | {
      namespace: "email";
      permission: "send";
    }
  | {
      namespace: "events";
      permission: "emit" | "manage" | "read" | "route";
    }
  | {
      namespace: "identity";
      permission: "link" | "bind" | "read" | "resolve" | "revoke";
    }
  | {
      namespace: "integrations";
      permission: "read" | "manage" | "execute";
    }
  | {
      namespace: "internal";
      permission: "manage";
    }
  | {
      namespace: "org";
      permission: "read" | "manage";
    }
  | {
      namespace: "models";
      permission: "classify" | "generateImage" | "extract" | "run";
    }
  | {
      namespace: "marketplace";
      permission: "read" | "publish" | "feature";
    }
  | {
      namespace: "packages";
      permission: "read" | "install";
    }
  | {
      namespace: "otp";
      permission: "create";
    }
  | {
      namespace: "pi";
      permission: "manage" | "modify" | "read";
    }
  | {
      namespace: "projects";
      permission: "create" | "read";
    }
  | {
      namespace: "reson8";
      permission: "transcribe";
    }
  | {
      namespace: "router";
      permission: "modify" | "read";
    }
  | {
      namespace: "sandbox";
      permission: "modify" | "read";
    }
  | {
      namespace: "store";
      permission: "modify" | "read";
    }
  | {
      namespace: "upload";
      permission: "modify" | "read";
    }
  | {
      namespace: "web";
      permission: "download" | "search";
    }
  | {
      namespace: "workflow";
      permission: "executeCode" | "modify" | "read";
    };
type AppMemberReach = {
  kind: "none" | "consenting";
};
type AppActionsDeclaration =
  | {
      kind: "none";
    }
  | {
      kind: "endpoint";
      /** Receives each signed action request as a POST; the request token's audience is this URL. */
      endpointUrl: string;
      /** installation: each installation approves a changed declaration before new or changed actions run. automatic: changes apply immediately; only administrators register apps, so reserve it for apps they operate. */
      changeApproval: "installation" | "automatic";
      actions: AppAction[];
    };
type AppTrust =
  | {
      kind: "third-party";
    }
  | {
      kind: "first-party";
      provisioningPermissions: (
        | "organizations.provision"
        | "organizations.provisionForInvitee"
        | "organizations.provisionManaged"
        | "organizations.listManaged"
        | "projects.provision"
        | "invitations.create"
        | "invitations.send"
        | "invitations.accept"
      )[];
      branding: AppBranding;
    };
type AppAction = {
  id: string;
  label: string;
  description: string;
  /** JSON Schema (2020-12 or draft-07) for the action's object input. */
  inputSchema: {
    [key: string]: unknown;
  };
  /** JSON Schema (2020-12 or draft-07) for the action's result. */
  outputSchema: {
    [key: string]: unknown;
  };
};
type AppBranding = {
  displayName: string;
  /** A square image shown above the app's sign-in form. */
  logoUrl: string;
  /** Colors the sign-in page's primary button and links. */
  accentColor: string;
  /** Where people return to when they leave the app's sign-in. */
  homeUrl: string;
  /** Where people ask for help signing in. */
  supportUrl: string;
};
type AppInstallationResourceScope =
  | {
      kind: "owner";
    }
  | {
      kind: "projects";
      projectIds: string[];
    };
type BackofficeAppInstallationMutationResult = {
  installationId: string;
  changed: boolean;
};
type BackofficeAppInstallation = {
  id: string;
  appId: string;
  owner:
    | {
        kind: "org";
        orgId: string;
        jurisdiction: "eu" | "us" | null;
      }
    | {
        kind: "user";
        userId: string;
        jurisdiction: "eu" | "us" | null;
      };
  grantedPermissions: BackofficePermissionRequirement[];
  resourceScope: AppInstallationResourceScope;
  memberReach: AppMemberReach;
  externalAccount: {
    id: string;
    label: string;
  } | null;
  installedByUserId: string;
  status: "active" | "uninstalled";
  activation: number;
  /** The app's actionsRevision this installation approved; 0 when it approved no declaration. */
  approvedActionsRevision: number;
  /** ISO 8601 datetime string. */
  createdAt: string;
  /** ISO 8601 datetime string. */
  updatedAt: string;
};
type BackofficeAppInstallationPage = {
  installations: BackofficeAppInstallation[];
  nextCursor: string | null;
  hasNextPage: boolean;
};
type AppsGetInput = {
  appId: string;
};
type AppsGetOutput = BackofficeApp | null;
type AppsInstallInput = {
  appId: string;
  grantedPermissions: BackofficePermissionRequirement[];
  resourceScope?: AppInstallationResourceScope;
  memberReach?: AppMemberReach;
  /** The actionsRevision reviewed with apps.get; installation fails if the declaration changed since. */
  actionsRevision: number;
};
type AppsInstallOutput = BackofficeAppInstallationMutationResult;
type AppsGetInstallationInput = {
  appId: string;
};
type AppsGetInstallationOutput = BackofficeAppInstallation | null;
type AppsListInstallationsInput = {
  pageSize?: number;
  cursor?: string | null;
};
type AppsListInstallationsOutput = BackofficeAppInstallationPage;
type AppsUpdateInstallationInput = {
  appId: string;
  grantedPermissions: BackofficePermissionRequirement[];
  resourceScope: AppInstallationResourceScope;
  memberReach: AppMemberReach;
};
type AppsUpdateInstallationOutput = BackofficeAppInstallationMutationResult;
type AppsApproveInstallationActionsInput = {
  appId: string;
  /** The actionsRevision reviewed with apps.get; approval fails if the declaration changed since. */
  actionsRevision: number;
};
type AppsApproveInstallationActionsOutput = BackofficeAppInstallationMutationResult;
type AppsUninstallInput = {
  appId: string;
};
type AppsUninstallOutput = BackofficeAppInstallationMutationResult;

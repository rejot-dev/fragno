import { AuthorizationDecision } from "./authorization-decision";
import { OAuthConsentReview, OAuthConsentUnavailable } from "./oauth-consent";

export default { title: "Authorization/OAuth consent", parameters: { frame: "page" } };

const mcpRequest = {
  clientId: "pXc8sQv2LmT9wYk4",
  clientName: "Claude",
  userEmail: "ada@example.com",
  scopes: ["openid", "offline_access", "mcp"],
  redirectUri: "https://claude.ai/api/mcp/auth_callback",
  resources: ["https://leyway.com/mcp"],
  claimsRequest: null,
};

function Consent({
  request,
  grantSummary,
  error,
  pending,
}: {
  request: Parameters<typeof OAuthConsentReview>[0]["request"];
  grantSummary: string;
  error: string | null;
  pending: boolean;
}) {
  return (
    <OAuthConsentReview
      request={request}
      grantSummary={grantSummary}
      error={error}
      decision={
        <form
          onSubmit={(event) => {
            event.preventDefault();
          }}
        >
          <AuthorizationDecision
            approveLabel="Approve"
            pendingLabel="Completing…"
            pending={pending}
          />
        </form>
      }
      authorizedApplicationsHref="/backoffice/settings/authorized-applications"
    />
  );
}

const mcpGrantSummary =
  "Approval allows this MCP client to run Codemode as you, including in the Leyway workspaces you can access.";

export function McpClient() {
  return (
    <Consent request={mcpRequest} grantSummary={mcpGrantSummary} error={null} pending={false} />
  );
}

export function OAuthApplication() {
  return (
    <Consent
      request={{
        clientId: "bk_7Hq2nZr5",
        clientName: "Bookkeeping",
        userEmail: "ada@example.com",
        scopes: ["openid", "profile", "email", "backoffice"],
        redirectUri: "https://bookkeeping.example.com/auth/callback",
        resources: [],
        claimsRequest: '{"userinfo":{"email_verified":{"essential":true}}}',
      }}
      grantSummary="Approval allows this client to use the scopes and any additional requests listed here. It does not install an app or approve organization permissions; an app can act in an organization only after an owner or admin installs it there."
      error={null}
      pending={false}
    />
  );
}

export function Completing() {
  return <Consent request={mcpRequest} grantSummary={mcpGrantSummary} error={null} pending />;
}

export function NotCompleted() {
  return (
    <Consent
      request={mcpRequest}
      grantSummary={mcpGrantSummary}
      error="This authorization request could not be completed. Start the login again."
      pending={false}
    />
  );
}

export function Unavailable() {
  return (
    <OAuthConsentUnavailable message="This authorization request is invalid, expired, or unavailable. Start the login again from the application." />
  );
}

import { DurableObjectDialect } from "@fragno-dev/db/dialects/durable-object";
import { betterAuth } from "better-auth";
import { APIError, createAuthMiddleware, getSessionFromCtx } from "better-auth/api";
import { symmetricDecrypt, symmetricEncrypt } from "better-auth/crypto";
import { genericOAuth } from "better-auth/plugins";
import { DurableObject } from "cloudflare:workers";
import { Kysely } from "kysely";
import { z } from "zod";

import { applyMigrations } from "../migrations";
import betterAuthMigration from "./migrations/0001-better-auth.sql?raw";

const migrations = [betterAuthMigration];

/** Better Auth's provider ID for Leyway accounts; code calls Leyway Backoffice. */
const BACKOFFICE_PROVIDER_ID = "backoffice";
// Refresh slightly early so a token does not expire between this check and its use.
const ACCESS_TOKEN_REFRESH_MARGIN_MS = 5_000;
// OAuth errors meaning the grant itself is gone (revoked, expired, or consent withdrawn).
const REVOKED_GRANT_ERRORS = new Set(["invalid_grant", "access_denied"]);

export type Role = "admin" | "member";

/** A signed-in CRM user. Their account is the CRM's own; a Leyway account is linked separately. */
export type SessionUser = { id: string; name: string; email: string; role: Role };

/** The Leyway account a CRM user linked, as the CRM's server can use it. */
export type BackofficeAccessToken =
  | { status: "not-linked" }
  | { status: "authorized"; backofficeUserId: string; accessToken: string }
  /** The person revoked the CRM in Leyway, or the grant expired: they link again. */
  | { status: "reauthorization-required" }
  | { status: "backoffice-unavailable" };

type StoredBackofficeAccount = {
  id: string;
  accountId: string;
  accessToken?: string | null;
  refreshToken?: string | null;
  accessTokenExpiresAt?: Date | null;
};

/**
 * The CRM's accounts and sessions in one SQLite Durable Object. People sign up and sign in with an
 * email and password; admins may link their Leyway account, which never signs anyone in. Methods
 * other than `fetch` are server-only RPC; browsers reach Better Auth through `fetch`.
 */
export class Auth extends DurableObject<CloudflareEnv> {
  private readonly auth;
  // Leyway may rotate refresh tokens, so concurrent refreshes of one account must share a call.
  private readonly refreshes = new Map<string, Promise<BackofficeAccessToken>>();

  constructor(ctx: DurableObjectState, env: CloudflareEnv) {
    super(ctx, env);
    const database = new Kysely<Record<string, never>>({
      dialect: new DurableObjectDialect({ ctx, queryInstrumentation: null }),
    });
    const backofficeURL = new URL(env.BACKOFFICE_BASE_URL).origin;
    this.auth = betterAuth({
      database: { db: database, type: "sqlite" as const, transaction: true },
      secret: env.BETTER_AUTH_SECRET,
      baseURL: env.CRM_BASE_URL,
      emailAndPassword: { enabled: true, autoSignIn: true },
      user: {
        additionalFields: {
          role: { type: "string", required: true, defaultValue: "member", input: false },
        },
      },
      databaseHooks: {
        user: {
          create: {
            // The CRM is one company's: whoever sets it up, by signing up first, administers it.
            before: async (user) => {
              const [{ users }] = ctx.storage.sql
                .exec<{ users: number }>(`SELECT count(*) AS "users" FROM "user"`)
                .toArray();
              return { data: { ...user, role: users === 0 ? "admin" : "member" } };
            },
          },
        },
        account: {
          create: {
            // One Leyway account per CRM user: linking another fails, back on the settings page,
            // instead of tripping the unique index.
            before: async (account) => {
              if (account.providerId !== BACKOFFICE_PROVIDER_ID) {
                return true;
              }
              const [linked] = ctx.storage.sql
                .exec(
                  `SELECT 1 FROM "account" WHERE "userId" = ? AND "providerId" = ?`,
                  account.userId,
                  BACKOFFICE_PROVIDER_ID,
                )
                .toArray();
              return linked === undefined;
            },
          },
        },
      },
      account: {
        // Provider tokens are used only by the CRM's server; never return them to browsers.
        encryptOAuthTokens: true,
        // A Leyway account is linked to a CRM account, whatever address either uses.
        accountLinking: { enabled: true, allowDifferentEmails: true },
      },
      // Leyway accounts are linked, never signed in with.
      disabledPaths: ["/sign-in/social", "/get-access-token", "/refresh-token"],
      // Cookies ignore ports, so on one host Leyway's Better Auth cookies would replace ours.
      advanced: { cookiePrefix: "crm" },
      hooks: {
        before: createAuthMiddleware(async (context) => {
          if (context.path !== "/link-social") {
            return;
          }
          const session = await getSessionFromCtx(context);
          if (session?.user.role !== "admin") {
            throw new APIError("FORBIDDEN", { message: "Only CRM admins link a Leyway account." });
          }
        }),
      },
      plugins: [
        genericOAuth({
          config: [
            {
              providerId: BACKOFFICE_PROVIDER_ID,
              clientId: env.BACKOFFICE_OAUTH_CLIENT_ID,
              clientSecret: env.BACKOFFICE_OAUTH_CLIENT_SECRET,
              accountIssuer: backofficeURL,
              accountSubject: ({ profile }) => profile.sub ?? "",
              authorizationUrl: `${backofficeURL}/api/auth/oauth2/authorize`,
              tokenUrl: `${backofficeURL}/api/auth/oauth2/token`,
              userInfoUrl: `${backofficeURL}/api/auth/oauth2/userinfo`,
              tokenEndpointAuth: { method: "client_secret_basic" },
              // `backoffice` lets the server exchange the person's token for a credential in the
              // organization the CRM is installed in.
              scopes: ["openid", "profile", "email", "offline_access", "backoffice"],
              // Leyway only accepts access tokens issued for its own resource.
              authorizationUrlParams: { resource: backofficeURL },
              tokenUrlParams: { resource: backofficeURL },
              refreshTokenParams: { resource: backofficeURL },
              pkce: true,
              // Leyway has no discovery document. Use authenticated userinfo, never decoded ID-token claims.
              getUserInfo: async function getBackofficeUserInfo(tokens) {
                const profile = await fetchUserInfo(backofficeURL, tokens.accessToken ?? "");
                return profile.status === "found"
                  ? {
                      sub: profile.sub,
                      name: profile.name,
                      email: profile.email,
                      emailVerified: profile.emailVerified,
                    }
                  : null;
              },
            },
          ],
        }),
      ],
    });
    // This dialect cannot introspect tables; apply versioned SQL migrations instead.
    void ctx.blockConcurrencyWhile(async () => {
      applyMigrations(ctx, migrations);
    });
  }

  fetch(request: Request) {
    return this.auth.handler(request);
  }

  /** The session's user, or null without a valid session. */
  async getSessionUser(cookie: string): Promise<SessionUser | null> {
    const session = await this.auth.api.getSession({ headers: new Headers({ cookie }) });
    if (!session) {
      return null;
    }
    return {
      id: session.user.id,
      name: session.user.name,
      email: session.user.email,
      role: z.enum(["admin", "member"]).parse(session.user.role),
    };
  }

  /** The CRM user who linked this Leyway account, or null when nobody did. */
  linkedUserOf(backofficeUserId: string): { id: string; name: string } | null {
    const [row] = this.ctx.storage.sql
      .exec<{ id: string; name: string }>(
        `SELECT u."id", u."name" FROM "account" a JOIN "user" u ON u."id" = a."userId"
         WHERE a."providerId" = ? AND a."accountId" = ?`,
        BACKOFFICE_PROVIDER_ID,
        backofficeUserId,
      )
      .toArray();
    return row ?? null;
  }

  /** Removes the user's linked Leyway account and the tokens the CRM held for it. */
  unlinkBackofficeAccount(userId: string): void {
    this.ctx.storage.sql.exec(
      `DELETE FROM "account" WHERE "userId" = ? AND "providerId" = ?`,
      userId,
      BACKOFFICE_PROVIDER_ID,
    );
  }

  /**
   * Who the user's linked Leyway account is, as Leyway answers now: a revoked link shows as such
   * here before anything acts with it.
   */
  async backofficeAccount(
    userId: string,
  ): Promise<
    | Exclude<BackofficeAccessToken, { status: "authorized" }>
    | { status: "linked"; name: string; email: string }
  > {
    const token = await this.backofficeAccessToken(userId);
    if (token.status !== "authorized") {
      return token;
    }
    const profile = await fetchUserInfo(
      new URL(this.env.BACKOFFICE_BASE_URL).origin,
      token.accessToken,
    );
    if (profile.status === "found") {
      return { status: "linked", name: profile.name, email: profile.email };
    }
    return profile.status === "unauthorized"
      ? { status: "reauthorization-required" }
      : { status: "backoffice-unavailable" };
  }

  /**
   * A valid Leyway access token for the user's linked account, refreshing it if needed. The CRM
   * refreshes itself because Better Auth reports every refresh failure the same way, which would
   * make a Leyway outage look like revoked authorization.
   */
  async backofficeAccessToken(userId: string): Promise<BackofficeAccessToken> {
    const account = await this.findBackofficeAccount(userId);
    if (!account) {
      return { status: "not-linked" };
    }
    const expiresAt = account.accessTokenExpiresAt
      ? new Date(account.accessTokenExpiresAt).getTime()
      : null;
    if (expiresAt === null || expiresAt - Date.now() > ACCESS_TOKEN_REFRESH_MARGIN_MS) {
      const accessToken = await this.readStoredToken(account.accessToken);
      if (accessToken) {
        return { status: "authorized", backofficeUserId: account.accountId, accessToken };
      }
    }
    let refresh = this.refreshes.get(account.id);
    if (!refresh) {
      refresh = this.refreshBackofficeAccessToken(account).finally(() => {
        this.refreshes.delete(account.id);
      });
      this.refreshes.set(account.id, refresh);
    }
    return await refresh;
  }

  private async findBackofficeAccount(userId: string): Promise<StoredBackofficeAccount | null> {
    const context = await this.auth.$context;
    return (
      (await context.internalAdapter.findAccounts(userId)).find(
        ({ providerId }) => providerId === BACKOFFICE_PROVIDER_ID,
      ) ?? null
    );
  }

  private async refreshBackofficeAccessToken(
    account: StoredBackofficeAccount,
  ): Promise<BackofficeAccessToken> {
    const refreshToken = await this.readStoredToken(account.refreshToken);
    if (!refreshToken) {
      return { status: "reauthorization-required" };
    }
    const backofficeURL = new URL(this.env.BACKOFFICE_BASE_URL).origin;
    let response: Response;
    try {
      response = await fetch(`${backofficeURL}/api/auth/oauth2/token`, {
        method: "POST",
        headers: {
          authorization: `Basic ${btoa(`${this.env.BACKOFFICE_OAUTH_CLIENT_ID}:${this.env.BACKOFFICE_OAUTH_CLIENT_SECRET}`)}`,
          "content-type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams({
          grant_type: "refresh_token",
          refresh_token: refreshToken,
          resource: backofficeURL,
        }),
      });
    } catch {
      return { status: "backoffice-unavailable" };
    }
    if (response.status >= 500) {
      return { status: "backoffice-unavailable" };
    }
    if (!response.ok) {
      const failure = z
        .object({ error: z.string() })
        .safeParse(await response.json().catch(() => null));
      if (failure.success && REVOKED_GRANT_ERRORS.has(failure.data.error)) {
        return { status: "reauthorization-required" };
      }
      throw new Error(
        `Leyway rejected the CRM's token refresh (HTTP ${response.status}${failure.success ? `, ${failure.data.error}` : ""}). Check BACKOFFICE_OAUTH_CLIENT_ID and BACKOFFICE_OAUTH_CLIENT_SECRET.`,
      );
    }
    const tokens = z
      .object({
        access_token: z.string().min(1),
        expires_in: z.number().int().positive(),
        // Present only when Leyway rotates the refresh token.
        refresh_token: z.string().min(1).optional(),
      })
      .parse(await response.json());
    const context = await this.auth.$context;
    const encrypt = async (data: string) =>
      await symmetricEncrypt({ key: context.secretConfig, data });
    await context.internalAdapter.updateAccount(account.id, {
      accessToken: await encrypt(tokens.access_token),
      accessTokenExpiresAt: new Date(Date.now() + tokens.expires_in * 1000),
      ...(tokens.refresh_token ? { refreshToken: await encrypt(tokens.refresh_token) } : {}),
    });
    return {
      status: "authorized",
      backofficeUserId: account.accountId,
      accessToken: tokens.access_token,
    };
  }

  /** Tokens that cannot be decrypted need a new grant. */
  private async readStoredToken(token: string | null | undefined): Promise<string | null> {
    if (!token) {
      return null;
    }
    const context = await this.auth.$context;
    return await symmetricDecrypt({ key: context.secretConfig, data: token }).catch(() => null);
  }
}

/** Who a Leyway access token belongs to, from Leyway's authenticated userinfo. */
async function fetchUserInfo(
  backofficeURL: string,
  accessToken: string,
): Promise<
  | { status: "found"; sub: string; name: string; email: string; emailVerified: boolean }
  | { status: "unauthorized" }
  | { status: "unavailable" }
> {
  let response: Response;
  try {
    response = await fetch(`${backofficeURL}/api/auth/oauth2/userinfo`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
  } catch {
    return { status: "unavailable" };
  }
  if (response.status === 401 || response.status === 403) {
    return { status: "unauthorized" };
  }
  if (!response.ok) {
    return { status: "unavailable" };
  }
  const profile = z
    .object({
      sub: z.string().min(1),
      name: z.string(),
      email: z.string(),
      email_verified: z.boolean(),
    })
    .parse(await response.json());
  return {
    status: "found",
    sub: profile.sub,
    name: profile.name,
    email: profile.email,
    emailVerified: profile.email_verified,
  };
}

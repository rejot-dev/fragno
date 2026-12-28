import "@leyway/design-system/components.css";

import { Field } from "@leyway/design-system/controls/field";
import { Input } from "@leyway/design-system/controls/input";
import { PillArrow, PillButton, PillLabel } from "@leyway/design-system/controls/pill-button";
import { type Locale, LocaleProvider, useLocale } from "@leyway/design-system/i18n/locale";
import { requestLocale } from "@leyway/design-system/i18n/request-locale";
import { useState } from "react";
import {
  Form,
  Link,
  redirect,
  useActionData,
  useLoaderData,
  useNavigation,
  useSearchParams,
} from "react-router";
import { z } from "zod";

import {
  callBetterAuth,
  createBackofficeIdentityChangeHeaders,
  getBackofficeMe,
} from "@/fragno/auth/auth-server";
import { requestEmailVerificationResend } from "@/fragno/auth/email-verification.server";
import {
  readReturnToSignUpSource,
  withSignUpSource,
  type SignUpSource,
} from "@/fragno/auth/sign-up-source";

import type { Route } from "./+types/login";
import { ACCESS_CODE_ERROR_CONTENT } from "./access-code-errors";
import { AppSignIn } from "./app-sign-in";
import {
  appSignInAction,
  findAppSignInPage,
  type AppSignInActionData,
  type AppSignInPage,
} from "./app-sign-in.server";
import { buildBackofficeSignUpPath, readBackofficeReturnTo } from "./auth-navigation";
import { AuthAlert, AuthPage, GitHubButton, INK_LINK_CLASS_NAME, OrDivider } from "./auth-page";
import { startGitHubSignIn } from "./github-sign-in";

type BackofficeLoginAuthError = {
  title: string;
  message: string;
};

type BackofficeLoginLoaderData = {
  kind: "backoffice";
  locale: Locale;
  returnTo: string;
  /** Where the visitor came from, for the account they may make from this page. */
  signUpSource: SignUpSource;
  /** The sign-up page, carrying that source and where to go afterwards. */
  signUpPath: string;
  authError: BackofficeLoginAuthError | null;
  oauthQuery: string | null;
};

type BackofficeLoginActionData =
  | {
      state: "error";
      message: string;
    }
  | {
      state: "verification_required";
      email: string;
      resend: "available" | "accepted";
      message: string;
    };

function requiresBetterAuthBrowserSession(returnTo: string): boolean {
  const pathname = new URL(returnTo, "http://localhost").pathname;
  return (
    pathname === "/backoffice/device" ||
    pathname === "/backoffice/oauth/consent" ||
    pathname === "/backoffice/settings/authorized-applications"
  );
}

function readOAuthLoginQuery(url: URL): string | null {
  return url.searchParams.has("client_id") && url.searchParams.has("sig")
    ? url.search.slice(1)
    : null;
}

const loginActionInputSchema = z.discriminatedUnion("intent", [
  z.object({
    intent: z.literal("sign_in"),
    email: z.string().trim().toLowerCase().pipe(z.email().max(191)),
    password: z.string().min(1),
  }),
  z.object({
    intent: z.literal("resend"),
    email: z.string().trim().toLowerCase().pipe(z.email().max(191)),
  }),
]);

const betterAuthErrorCodeSchema = z.enum([
  "invalid_callback_request",
  "invalid_code",
  "internal_server_error",
  "state_not_found",
  "state_invalid",
  "state_mismatch",
  "no_code",
  "no_callback_url",
  "oauth_provider_not_found",
  "email_not_found",
  "email_doesn't_match",
  "unable_to_get_user_info",
  "unable_to_link_account",
  "unable_to_create_user",
  "unable_to_create_session",
  "account_not_linked",
  "account_already_linked_to_different_user",
  "signup_disabled",
  "access_code_required",
  "access_code_invalid",
  "access_code_expired",
]);

type BetterAuthErrorCode = z.infer<typeof betterAuthErrorCodeSchema>;

const AUTH_ERROR_CONTENT: Record<
  Locale,
  Record<BetterAuthErrorCode | "unknown", BackofficeLoginAuthError>
> = {
  en: {
    invalid_callback_request: {
      title: "The authentication response was invalid",
      message: "Start authentication again and retry.",
    },
    invalid_code: {
      title: "The authentication code is no longer valid",
      message: "Start authentication again and retry.",
    },
    internal_server_error: {
      title: "Authentication is temporarily unavailable",
      message: "Try again in a moment or use your email and password to continue.",
    },
    state_not_found: {
      title: "The authentication request could not be found",
      message: "Start authentication again and retry.",
    },
    state_invalid: {
      title: "The authentication request is invalid",
      message: "Start authentication again and retry.",
    },
    state_mismatch: {
      title: "The authentication request could not be verified",
      message: "Start authentication again and retry.",
    },
    no_code: {
      title: "The provider did not return an authentication code",
      message: "Try again or use your email and password to continue.",
    },
    no_callback_url: {
      title: "The authentication destination is missing",
      message: "Start authentication again and retry.",
    },
    oauth_provider_not_found: {
      title: "The authentication provider is unavailable",
      message: "Use another authentication method or try again later.",
    },
    email_not_found: {
      title: "No email address was provided",
      message: "Make an email address available to Leyway through your provider, then try again.",
    },
    "email_doesn't_match": {
      title: "The account email does not match",
      message: "Use the provider account connected to your Leyway email address.",
    },
    unable_to_get_user_info: {
      title: "Your account details could not be loaded",
      message: "Try again or use your email and password to continue.",
    },
    unable_to_link_account: {
      title: "The provider account could not be linked",
      message: "Sign in with your email and password before connecting this account.",
    },
    unable_to_create_user: {
      title: "Your Leyway account could not be created",
      message: "Try again or open your sign-up link again.",
    },
    unable_to_create_session: {
      title: "A Leyway session could not be created",
      message: "Return to sign in and try again.",
    },
    account_not_linked: {
      title: "This provider account is not linked",
      message: "Sign in with your email and password before connecting this account.",
    },
    account_already_linked_to_different_user: {
      title: "This provider account is already linked",
      message: "Sign in with the Leyway account that is already connected to it.",
    },
    signup_disabled: {
      title: "Account creation is not available",
      message: "Use an existing Leyway account or open your sign-up link.",
    },
    ...ACCESS_CODE_ERROR_CONTENT.en,
    unknown: {
      title: "Authentication could not be completed",
      message: "Try again or use your Leyway email and password to continue.",
    },
  },
  nl: {
    invalid_callback_request: {
      title: "Het antwoord op je inlogpoging was ongeldig",
      message: "Begin opnieuw met inloggen en probeer het nog eens.",
    },
    invalid_code: {
      title: "De inlogcode is niet meer geldig",
      message: "Begin opnieuw met inloggen en probeer het nog eens.",
    },
    internal_server_error: {
      title: "Inloggen is tijdelijk niet mogelijk",
      message: "Probeer het zo opnieuw, of ga verder met je e-mailadres en wachtwoord.",
    },
    state_not_found: {
      title: "Het inlogverzoek is niet gevonden",
      message: "Begin opnieuw met inloggen en probeer het nog eens.",
    },
    state_invalid: {
      title: "Het inlogverzoek is ongeldig",
      message: "Begin opnieuw met inloggen en probeer het nog eens.",
    },
    state_mismatch: {
      title: "Het inlogverzoek kon niet worden gecontroleerd",
      message: "Begin opnieuw met inloggen en probeer het nog eens.",
    },
    no_code: {
      title: "De provider heeft geen inlogcode teruggestuurd",
      message: "Probeer het opnieuw, of ga verder met je e-mailadres en wachtwoord.",
    },
    no_callback_url: {
      title: "De bestemming na het inloggen ontbreekt",
      message: "Begin opnieuw met inloggen en probeer het nog eens.",
    },
    oauth_provider_not_found: {
      title: "Deze inlogprovider is niet beschikbaar",
      message: "Log op een andere manier in, of probeer het later opnieuw.",
    },
    email_not_found: {
      title: "Er is geen e-mailadres doorgegeven",
      message: "Deel via je provider een e-mailadres met Leyway en probeer het opnieuw.",
    },
    "email_doesn't_match": {
      title: "Het e-mailadres van het account komt niet overeen",
      message: "Gebruik het provideraccount dat bij je Leyway-e-mailadres hoort.",
    },
    unable_to_get_user_info: {
      title: "Je accountgegevens konden niet worden geladen",
      message: "Probeer het opnieuw, of ga verder met je e-mailadres en wachtwoord.",
    },
    unable_to_link_account: {
      title: "Het provideraccount kon niet worden gekoppeld",
      message: "Log in met je e-mailadres en wachtwoord voordat je dit account koppelt.",
    },
    unable_to_create_user: {
      title: "Je Leyway-account kon niet worden aangemaakt",
      message: "Probeer het opnieuw, of open je aanmeldlink nog een keer.",
    },
    unable_to_create_session: {
      title: "Er kon geen Leyway-sessie worden gestart",
      message: "Ga terug naar inloggen en probeer het opnieuw.",
    },
    account_not_linked: {
      title: "Dit provideraccount is niet gekoppeld",
      message: "Log in met je e-mailadres en wachtwoord voordat je dit account koppelt.",
    },
    account_already_linked_to_different_user: {
      title: "Dit provideraccount is al gekoppeld",
      message: "Log in met het Leyway-account dat er al aan gekoppeld is.",
    },
    signup_disabled: {
      title: "Een account aanmaken is niet mogelijk",
      message: "Gebruik een bestaand Leyway-account of open je aanmeldlink.",
    },
    ...ACCESS_CODE_ERROR_CONTENT.nl,
    unknown: {
      title: "Inloggen kon niet worden afgerond",
      message: "Probeer het opnieuw, of ga verder met je Leyway-e-mailadres en wachtwoord.",
    },
  },
};

const COPY: Record<
  Locale,
  {
    metaTitle: string;
    metaDescription: string;
    invalidInput: string;
    resendAccepted: string;
    verifyEmail: string;
    invalidCredentials: string;
    signInFailed: string;
    title: string;
    description: string;
    newTitle: string;
    newDescription: string;
    newLabel: string;
    passwordReset: string;
    email: string;
    emailPlaceholder: string;
    password: string;
    forgotPassword: string;
    requesting: string;
    resendVerification: string;
    signingIn: string;
    signIn: string;
    redirecting: string;
    continueWithGitHub: string;
    gitHubStartFailed: string;
    gitHubRetry: string;
  }
> = {
  en: {
    metaTitle: "Leyway Login",
    metaDescription: "Sign in to Leyway.",
    invalidInput: "Enter a valid email address and password to continue.",
    resendAccepted: "If this unverified account exists, a new email will be sent.",
    verifyEmail: "Verify your email before signing in.",
    invalidCredentials: "Invalid email or password.",
    signInFailed: "Unable to sign in.",
    title: "Sign in",
    description: "Use your email and password, or continue with GitHub.",
    newTitle: "New to Leyway?",
    newDescription: "Create an account to start building your workflows.",
    newLabel: "Create an account",
    passwordReset: "Your password has been reset. Sign in with your new password.",
    email: "Email address",
    emailPlaceholder: "you@example.com",
    password: "Password",
    forgotPassword: "Forgot password?",
    requesting: "Requesting…",
    resendVerification: "Resend verification email",
    signingIn: "Signing in…",
    signIn: "Sign in",
    redirecting: "Redirecting…",
    continueWithGitHub: "Continue with GitHub",
    gitHubStartFailed: "GitHub sign-in could not be started",
    gitHubRetry: "Try GitHub again in a moment.",
  },
  nl: {
    metaTitle: "Inloggen bij Leyway",
    metaDescription: "Log in bij Leyway.",
    invalidInput: "Vul een geldig e-mailadres en wachtwoord in om verder te gaan.",
    resendAccepted: "Als dit niet-bevestigde account bestaat, sturen we een nieuwe e-mail.",
    verifyEmail: "Bevestig je e-mailadres voordat je inlogt.",
    invalidCredentials: "Onjuist e-mailadres of wachtwoord.",
    signInFailed: "Inloggen is niet gelukt.",
    title: "Inloggen",
    description: "Gebruik je e-mailadres en wachtwoord, of ga verder met GitHub.",
    newTitle: "Nieuw bij Leyway?",
    newDescription: "Maak een account aan en begin met het bouwen van je workflows.",
    newLabel: "Account aanmaken",
    passwordReset: "Je wachtwoord is opnieuw ingesteld. Log in met je nieuwe wachtwoord.",
    email: "E-mailadres",
    emailPlaceholder: "jij@voorbeeld.nl",
    password: "Wachtwoord",
    forgotPassword: "Wachtwoord vergeten?",
    requesting: "Aanvragen…",
    resendVerification: "Bevestigingsmail opnieuw sturen",
    signingIn: "Inloggen…",
    signIn: "Inloggen",
    redirecting: "Doorsturen…",
    continueWithGitHub: "Doorgaan met GitHub",
    gitHubStartFailed: "Inloggen met GitHub kon niet worden gestart",
    gitHubRetry: "Probeer GitHub zo opnieuw.",
  },
};

function readBackofficeLoginAuthError(url: URL, locale: Locale): BackofficeLoginAuthError | null {
  const error = url.searchParams.get("error");
  if (!error) {
    return null;
  }

  const parsedErrorCode = betterAuthErrorCodeSchema.safeParse(error);
  return AUTH_ERROR_CONTENT[locale][parsedErrorCode.success ? parsedErrorCode.data : "unknown"];
}

export async function loader({
  request,
  context,
  url,
}: Route.LoaderArgs): Promise<BackofficeLoginLoaderData | AppSignInPage | Response> {
  const oauthQuery = readOAuthLoginQuery(url);
  const appPage = oauthQuery === null ? null : await findAppSignInPage(context, oauthQuery);
  if (appPage !== null) {
    return appPage;
  }
  const returnTo =
    oauthQuery === null ? readBackofficeReturnTo(url) : `/backoffice/oauth/consent?${oauthQuery}`;
  if (!requiresBetterAuthBrowserSession(returnTo)) {
    const jwtMe = await getBackofficeMe(request, context);
    if (jwtMe.status === "authenticated") {
      return redirect(returnTo);
    }
  }

  const locale = requestLocale(request);
  const signUpSource = readReturnToSignUpSource(returnTo);
  return {
    kind: "backoffice",
    locale,
    returnTo,
    signUpSource,
    signUpPath: withSignUpSource(buildBackofficeSignUpPath(returnTo), signUpSource),
    authError: readBackofficeLoginAuthError(url, locale),
    oauthQuery,
  } satisfies BackofficeLoginLoaderData;
}

export async function action({ request, context, url }: Route.ActionArgs) {
  const formData = await request.formData();
  const oauthQuery = readOAuthLoginQuery(url);
  const appPage = oauthQuery === null ? null : await findAppSignInPage(context, oauthQuery);
  if (oauthQuery !== null && appPage !== null) {
    return await appSignInAction({ request, context, page: appPage, oauthQuery, formData });
  }
  const returnTo = readBackofficeReturnTo(url);
  const copy = COPY[requestLocale(request)];
  const input = loginActionInputSchema.safeParse(Object.fromEntries(formData));
  if (!input.success) {
    return {
      state: "error",
      message: copy.invalidInput,
    } satisfies BackofficeLoginActionData;
  }

  if (input.data.intent === "resend") {
    const resend = await requestEmailVerificationResend({
      request,
      context,
      email: input.data.email,
    });
    return resend.status === "accepted"
      ? ({
          state: "verification_required",
          email: resend.email,
          resend: "accepted",
          message: copy.resendAccepted,
        } satisfies BackofficeLoginActionData)
      : ({ state: "error", message: resend.message } satisfies BackofficeLoginActionData);
  }

  try {
    const response = await callBetterAuth(request, context, "/sign-in/email", {
      method: "POST",
      body: JSON.stringify({
        email: input.data.email,
        password: input.data.password,
        ...(readOAuthLoginQuery(url) === null ? {} : { oauth_query: readOAuthLoginQuery(url) }),
      }),
    });
    if (!response.ok) {
      const error = (await response.json().catch(() => null)) as {
        code?: string;
        message?: string;
      } | null;
      const verificationRequired =
        error?.code === "EMAIL_NOT_VERIFIED" ||
        error?.message?.toLowerCase().includes("verify your email");
      return verificationRequired
        ? ({
            state: "verification_required",
            email: input.data.email,
            resend: "available",
            message: copy.verifyEmail,
          } satisfies BackofficeLoginActionData)
        : ({
            state: "error",
            // Better Auth's other messages are English only; this is the failure people cause most.
            message:
              error?.code === "INVALID_EMAIL_OR_PASSWORD"
                ? copy.invalidCredentials
                : error?.message || copy.signInFailed,
          } satisfies BackofficeLoginActionData);
    }
    if (readOAuthLoginQuery(url) !== null) {
      const resumed = z.object({ url: z.string().min(1) }).parse(await response.json());
      return redirect(resumed.url, {
        headers: createBackofficeIdentityChangeHeaders(request, response),
      });
    }
    // The destination mints the access token from the new session.
    return redirect(returnTo, {
      headers: createBackofficeIdentityChangeHeaders(request, response),
    });
  } catch (error) {
    return {
      state: "error",
      message: error instanceof Error ? error.message : copy.signInFailed,
    } satisfies BackofficeLoginActionData;
  }
}

export function meta({ loaderData }: Route.MetaArgs) {
  // A first-party app's sign-in is English only.
  const copy = COPY[loaderData?.kind === "backoffice" ? loaderData.locale : "en"];
  return [{ title: copy.metaTitle }, { name: "description", content: copy.metaDescription }];
}

export default function LoginPage() {
  const page = useLoaderData<BackofficeLoginLoaderData | AppSignInPage>();
  const actionData = useActionData<BackofficeLoginActionData | AppSignInActionData>();
  // The page's kind decides which action answers it: the loader and action check the same app.
  return page.kind === "app" ? (
    <AppSignIn page={page} actionData={actionData as AppSignInActionData | undefined} />
  ) : (
    <LocaleProvider locale={page.locale}>
      <BackofficeLogin
        page={page}
        actionData={actionData as BackofficeLoginActionData | undefined}
      />
    </LocaleProvider>
  );
}

function BackofficeLogin({
  page,
  actionData,
}: {
  page: BackofficeLoginLoaderData;
  actionData: BackofficeLoginActionData | undefined;
}) {
  const { returnTo, signUpSource, signUpPath, authError, oauthQuery } = page;
  const copy = COPY[useLocale()];
  const [authErrorNotice, setAuthErrorNotice] = useState<BackofficeLoginAuthError | null>(
    authError,
  );
  const [oauthPending, setOauthPending] = useState(false);
  const navigation = useNavigation();
  const [searchParams] = useSearchParams();
  const passwordError = actionData?.message ?? null;
  const verificationRequired = actionData?.state === "verification_required" ? actionData : null;
  const submittedIntent = navigation.formData?.get("intent");
  const passwordPending = navigation.state === "submitting" && submittedIntent !== "resend";
  const resendPending = navigation.state === "submitting" && submittedIntent === "resend";

  const handleGithubSignIn = async () => {
    setOauthPending(true);
    setAuthErrorNotice(null);

    try {
      // GitHub makes an account for someone who has none, so the source goes along.
      await startGitHubSignIn({ returnTo, oauthQuery, accessCode: null, signUpSource });
    } catch (error) {
      setAuthErrorNotice({
        title: copy.gitHubStartFailed,
        message: error instanceof Error ? error.message : copy.gitHubRetry,
      });
      setOauthPending(false);
    }
  };

  return (
    <AuthPage
      title={copy.title}
      description={copy.description}
      alternative={{
        title: copy.newTitle,
        description: copy.newDescription,
        label: copy.newLabel,
        to: signUpPath,
      }}
    >
      {searchParams.get("passwordReset") === "success" ? (
        <p role="status" className="text-sm leading-6 text-[var(--bo-fg)]">
          {copy.passwordReset}
        </p>
      ) : null}
      <Form method="post" className="space-y-space-150">
        <Field label={copy.email}>
          <Input
            type="email"
            name="email"
            autoComplete="username"
            autoFocus
            defaultValue={verificationRequired?.email ?? ""}
            required
            placeholder={copy.emailPlaceholder}
            className="w-full"
          />
        </Field>
        <Field label={copy.password}>
          <Input
            type="password"
            name="password"
            autoComplete="current-password"
            required
            placeholder="••••••••"
            className="w-full"
          />
        </Field>
        <Link
          to="/backoffice/forgot-password"
          className={`inline-flex min-h-10 items-center text-xs ${INK_LINK_CLASS_NAME}`}
        >
          {copy.forgotPassword}
        </Link>
        {passwordError ? (
          <p
            className={
              verificationRequired ? "text-xs text-[var(--bo-fg)]" : "text-xs text-red-600"
            }
          >
            {passwordError}
          </p>
        ) : null}
        {verificationRequired?.email ? (
          <PillButton
            type="submit"
            name="intent"
            value="resend"
            formNoValidate
            disabled={resendPending}
            variant="outlined"
            size="default"
            ring={false}
            className="w-full"
          >
            <PillLabel>{resendPending ? copy.requesting : copy.resendVerification}</PillLabel>
          </PillButton>
        ) : null}
        <PillButton
          type="submit"
          name="intent"
          value="sign_in"
          disabled={passwordPending}
          variant="outlined"
          size="default"
          ring={true}
          className="w-full"
        >
          <PillLabel>{passwordPending ? copy.signingIn : copy.signIn}</PillLabel>
          <PillArrow />
        </PillButton>
      </Form>
      <OrDivider />
      <GitHubButton
        label={oauthPending ? copy.redirecting : copy.continueWithGitHub}
        disabled={oauthPending}
        onClick={() => void handleGithubSignIn()}
      />
      {authErrorNotice ? (
        <AuthAlert title={authErrorNotice.title} message={authErrorNotice.message} />
      ) : null}
    </AuthPage>
  );
}
